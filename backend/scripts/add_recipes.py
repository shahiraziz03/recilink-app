"""
More cuisines: gives the recipes labelled "Asian" their real cuisine, and adds
the recipes of new_recipes.json, each with a photo and a post.

20 recipes are adapted from TheMealDB (https://www.themealdb.com), 5 are our own.
The steps are written in our own words. Photo credits: PHOTO_CREDITS.md.

Run from the backend folder:
  python -m scripts.add_recipes                    dry run: shows everything, writes nothing
                                                   in the database. Saves a preview page in Downloads
  python -m scripts.add_recipes --apply CODE       do what the dry run with this code showed
  python -m scripts.add_recipes --undo FILE        dry run of taking it all out again
  python -m scripts.add_recipes --undo FILE --apply CODE

How it stays safe:
  - The dry run uses a READ ONLY transaction.
  - CODE belongs to one exact list. If something changed after the dry run,
    the code no longer fits and nothing is written.
  - A recipe with a title that is already there is skipped, so a second run
    adds nothing twice.
  - All photos must be there before anything is written.
  - PostgreSQL changes and the Neo4j jobs are one transaction: all or nothing.
"""

import argparse
import asyncio
import hashlib
import html
import json
import os
import random
import sys
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)  # .env is read from here
sys.path.insert(0, str(BACKEND_DIR))

import cloudinary  # noqa: E402
import cloudinary.uploader  # noqa: E402
from sqlalchemy import delete, func, select, text  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.core.dietary import violations  # noqa: E402
from app.core.ingredient_names import ingredient_names  # noqa: E402
from app.db.graph_sync import add_job  # noqa: E402
from app.db.neo4j import close_driver, normalize_title  # noqa: E402
from app.db.session import SessionLocal, engine  # noqa: E402
from app.models.post import Post  # noqa: E402
from app.models.recipe import Recipe  # noqa: E402
from app.models.social import Comment, PostLike, SavedRecipe  # noqa: E402
from app.models.user import Profile, User  # noqa: E402
from app.routers.recipes import IngredientDetail, details_from_form  # noqa: E402
from scripts.clean_data import update_graph  # noqa: E402

DATA = Path(__file__).with_name("new_recipes.json")
BACKUP_DIR = Path.home() / "recilink-backups"  # outside the repo
PREVIEW = Path.home() / "Downloads" / "new-recipes-preview.html"
MAX_PHOTO = 10 * 1024 * 1024

# Recipe title: the cuisine it really is. Only changed while it says "Asian".
CUISINES = {
    "Thai": ["pad thai", "tom yum goong", "green curry chicken", "tom kha gai"],
    "Chinese": ["hainanese chicken rice", "dim sum har gow", "vegetable stir fry"],
    "Korean": ["beef bulgogi", "bibimbap"],
    "Japanese": ["miso ramen", "sushi rolls"],
    "Vietnamese": ["beef pho"],
    "Indonesian": ["gado gado"],
}


def code_of(plan) -> str:
    return hashlib.sha256(json.dumps(plan, sort_keys=True, default=str).encode()).hexdigest()[:8]


def description(r: dict) -> str:
    # These licences ask for the credit next to the photo. CC0 does not.
    credit = r.get("credit")
    return r["description"] + (f" Photo: {credit}." if credit and "CC0" not in credit else "")


def get_photo(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "ReciLink student project (Universiti Malaya)"})
    with urllib.request.urlopen(request, timeout=40) as answer:
        data = answer.read(MAX_PHOTO + 1)
    if not data.startswith((b"\xff\xd8", b"\x89PNG", b"RIFF")) or len(data) > MAX_PHOTO:
        raise ValueError("this is not a photo of less than 10 MB")
    return data


async def get_photos(recipes: list) -> dict:
    photos, failed = {}, []
    for r in recipes:
        for attempt in range(3):
            try:
                photos[r["title"]] = await asyncio.to_thread(get_photo, r["photo"])
                break
            except Exception as error:
                problem = f"{type(error).__name__}: {error}"
                await asyncio.sleep(4 * (attempt + 1))  # the site may ask to slow down
        else:
            failed.append(f"{r['title']}: {problem}")
        await asyncio.sleep(0.5)
    print(f"\nPhotos found: {len(photos)} of {len(recipes)}")
    for line in failed:
        print(f"  MISSING {line}")
    return photos


def save_preview(recipes: list) -> None:
    def card(r):
        rows = "".join(f"<li>{html.escape(n.capitalize())} <span>{q:g} {u}</span></li>" for n, q, u in r["ingredients"])
        steps = "".join(f"<li>{html.escape(s)}</li>" for s in r["steps"])
        return (f'<article><img src="{html.escape(r["photo"])}" alt=""><h2>{html.escape(r["title"])}</h2>'
                f'<p class=m>{r["cuisine"]} · {r["difficulty"]} · {r["prep_time"]} + {r["cook_time"]} min · '
                f'for {r["servings"]} · {", ".join(r["tags"])} · by {r["posted_by"]}</p>'
                f'<p>{html.escape(description(r))}</p><p class=m>Caption: {html.escape(r["caption"])}</p>'
                f"<ul>{rows}</ul><ol>{steps}</ol></article>")
    PREVIEW.parent.mkdir(parents=True, exist_ok=True)
    PREVIEW.write_text(
        "<!doctype html><meta charset=utf-8><title>New recipes</title><style>"
        "body{font:15px/1.5 system-ui;margin:24px;color:#261814;background:#fff8f6}"
        "main{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:20px}"
        "article{background:#fff;border:1px solid #f7ddd5;border-radius:16px;padding:16px}"
        "img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:12px}h2{margin:12px 0 4px;font-size:19px}"
        ".m{color:#8d7168;font-size:13px;margin:4px 0}ul{list-style:none;padding:0}ul li{display:flex;"
        "justify-content:space-between;border-bottom:1px solid #f7ddd5;padding:3px 0}ul span{color:#8d7168}"
        f"ol{{padding-left:20px}}</style><h1>{len(recipes)} new recipes</h1><main>"
        + "".join(map(card, recipes)) + "</main>", encoding="utf-8")
    print(f"Preview page: {PREVIEW}")


async def make_plan(db):
    recipes = (await db.execute(select(Recipe).order_by(Recipe.id))).scalars().all()
    titles = {normalize_title(r.title) for r in recipes}
    users = {u.username: u.id for u in (await db.execute(select(User))).scalars()}
    diets = {p.user_id: p.dietary_preferences or [] for p in (await db.execute(select(Profile))).scalars()}

    wanted = {title: cuisine for cuisine, names in CUISINES.items() for title in names}
    relabel = [(r.id, r.title, wanted[r.title]) for r in recipes if r.cuisine == "Asian" and r.title in wanted]
    left = [(r.id, r.title) for r in recipes if r.cuisine == "Asian" and r.title not in wanted]

    new, skipped = [], []
    for r in json.loads(DATA.read_text(encoding="utf-8")):
        names = [n for n, _, _ in r["ingredients"]]
        owner = users.get(r["posted_by"])
        broken = [d for d in diets.get(owner, []) if violations(names, d)]
        if normalize_title(r["title"]) in titles:
            skipped.append(f"{r['title']}: a recipe with this title is already there")
        elif owner is None:
            skipped.append(f"{r['title']}: there is no user {r['posted_by']}")
        elif ingredient_names(names) != names:
            skipped.append(f"{r['title']}: the ingredient names are not clean")
        elif violations(names, "halal") or broken:
            skipped.append(f"{r['title']}: does not fit {', '.join(broken) or 'halal'}")
        else:
            new.append(r)
    now = Counter(r.cuisine for r in recipes)
    return relabel, left, new, skipped, users, now


def show_plan(relabel, left, new, skipped, now):
    print(f'\n1. New cuisine for the "Asian" recipes: {len(relabel)}')
    for rid, title, cuisine in relabel:
        print(f"  {rid:>4}  {title:26} Asian -> {cuisine}")
    for rid, title in left:
        print(f"  {rid:>4}  {title:26} stays Asian, not in the list")
    print(f"\n2. New recipes, each with one post: {len(new)}")
    for r in new:
        print(f"  {r['cuisine']:15} {r['title']:27} {len(r['ingredients']):>2} ingredients, {len(r['steps'])} steps, "
              f"by {r['posted_by']}, {' '.join(r['tags'])}")
    if skipped:
        print(f"\nSKIPPED: {len(skipped)}")
        for line in skipped:
            print(f"  {line}")
    after = Counter(now)
    after["Asian"] -= len(relabel)
    after.update(c for _, _, c in relabel)
    after.update(r["cuisine"] for r in new)
    print("\n3. Recipes per cuisine, now -> after")
    for cuisine, n in after.most_common():
        print(f"  {cuisine or 'none':15} {now[cuisine]:>3} -> {n}{'' if n == now[cuisine] else '   *'}")


def upload(title: str, photo: bytes) -> str:
    public_id = "new_" + normalize_title(title).replace(" ", "_")  # the same name again: no second copy
    return cloudinary.uploader.upload(photo, folder="recilink", public_id=public_id,
                                      overwrite=True, resource_type="image")["secure_url"]


async def add(args):
    print("APPLY" if args.apply else "DRY RUN: nothing is written")
    async with SessionLocal() as db:
        if not args.apply:
            await db.execute(text("SET TRANSACTION READ ONLY"))
        relabel, left, new, skipped, users, now = await make_plan(db)
        show_plan(relabel, left, new, skipped, now)
        if not relabel and not new:
            print("\nNothing to do.")
            return
        code = code_of([relabel, new])
        if args.apply and args.apply != code:
            sys.exit(f"\nSTOPPED, nothing was written. This list has the code {code}, not {args.apply}.\n"
                     "Something changed after the dry run. Look at the new list first.")
        photos = await get_photos(new)
        if len(photos) != len(new):
            sys.exit("\nSTOPPED, nothing was written. Every recipe needs its photo. Try again in a few minutes.")
        if not args.apply:
            save_preview(new)
            print(f"\nDRY RUN finished. Nothing was written.\nCode for this exact list: {code}")
            return

        cloudinary.config(cloud_name=settings.CLOUDINARY_CLOUD_NAME, api_key=settings.CLOUDINARY_API_KEY,
                          api_secret=settings.CLOUDINARY_API_SECRET, secure=True)
        links = {}
        for r in new:
            links[r["title"]] = await asyncio.to_thread(upload, r["title"], photos[r["title"]])
        print(f"Photos uploaded: {len(links)}")

        for rid, _, cuisine in relabel:
            (await db.get(Recipe, rid)).cuisine = cuisine
            add_job(db, "recipe", rid)
        # Spread over the time of the posts that are there, so old and new ones mix
        first, last = (await db.execute(select(func.min(Post.created_at), func.max(Post.created_at)))).one()
        last = last or datetime.now(timezone.utc)
        first = first or last - timedelta(days=14)
        rng = random.Random(25)
        made = []
        for r in new:
            when = first + (last - first) * rng.random()
            recipe = Recipe(
                title=normalize_title(r["title"]), description=description(r), cuisine=r["cuisine"],
                difficulty=r["difficulty"], prep_time=r["prep_time"], cook_time=r["cook_time"], servings=r["servings"],
                ingredients=[n for n, _, _ in r["ingredients"]],
                ingredient_details=details_from_form([IngredientDetail(name=n, quantity=q, unit=u)
                                                      for n, q, u in r["ingredients"]]),
                steps=r["steps"], tags=r["tags"], image_url=links[r["title"]], source="dataset", created_at=when,
                source_url=f"https://www.themealdb.com/meal/{r['themealdb']}" if r["themealdb"] else None)
            db.add(recipe)
            await db.flush()
            db.add(Post(recipe_id=recipe.id, posted_by_id=users[r["posted_by"]], caption=r["caption"],
                        cover_photo_url=links[r["title"]], created_at=when))
            add_job(db, "recipe", recipe.id)
            made.append([recipe.id, recipe.title])

        BACKUP_DIR.mkdir(parents=True, exist_ok=True)
        backup = BACKUP_DIR / f"add_recipes_{datetime.now():%Y%m%d_%H%M%S}.json"
        backup.write_text(json.dumps({"relabel": relabel, "made": made}, ensure_ascii=False, indent=1), encoding="utf-8")
        await db.commit()
    print(f"PostgreSQL is updated: {len(relabel)} new cuisines, {len(made)} recipes and {len(made)} posts.")
    print(f"For an undo, keep this file: {backup}")
    await update_graph()
    print("\nRESULT: done. Restart the backend now, so it reads the new recipes.")


async def undo(args):
    print("UNDO" if args.apply else "DRY RUN of the undo: nothing is written")
    data = json.loads(Path(args.undo).read_text(encoding="utf-8"))
    async with SessionLocal() as db:
        if not args.apply:
            await db.execute(text("SET TRANSACTION READ ONLY"))
        remove, back, kept = [], [], []
        for rid, title in data["made"]:
            recipe = await db.get(Recipe, rid)
            if recipe is None or recipe.title != title:
                kept.append(f"{rid} {title}: not there, or it has another title now")
                continue
            posts = (await db.execute(select(Post.id).where(Post.recipe_id == rid))).scalars().all()
            used = (await db.scalar(select(func.count(SavedRecipe.id)).where(SavedRecipe.recipe_id == rid))
                    + await db.scalar(select(func.count(Comment.id)).where(Comment.recipe_id == rid))
                    + await db.scalar(select(func.count(PostLike.id)).where(PostLike.post_id.in_(posts)))
                    + await db.scalar(text("SELECT count(*) FROM recipe_ratings WHERE recipe_id = :id"), {"id": rid}))
            (kept if used else remove).append(f"{rid} {title}: it has {used} saves, likes, comments or ratings"
                                              if used else (rid, title))
        for rid, title, cuisine in data["relabel"]:
            recipe = await db.get(Recipe, rid)
            if recipe is not None and recipe.title == title and recipe.cuisine == cuisine:
                back.append((rid, title))
        print(f"\nRecipes and posts to remove: {len(remove)}")
        for rid, title in remove:
            print(f"  {rid:>4}  {title}")
        print(f'Recipes that go back to "Asian": {len(back)}')
        print(f"Stays as it is: {len(kept)}")
        for line in kept:
            print(f"  {line}")
        code = code_of([remove, back])
        if not args.apply:
            print(f"\nDRY RUN finished. Nothing was written.\nCode for this exact list: {code}")
            return
        if args.apply != code:
            sys.exit(f"\nSTOPPED, nothing was written. This list has the code {code}, not {args.apply}.")
        for rid, title in remove:
            await db.execute(delete(Post).where(Post.recipe_id == rid))
            await db.execute(delete(Recipe).where(Recipe.id == rid))
            add_job(db, "recipe_deleted", rid, title=title)
        for rid, _ in back:
            (await db.get(Recipe, rid)).cuisine = "Asian"
            add_job(db, "recipe", rid)
        await db.commit()
    print("PostgreSQL is updated.")
    await update_graph()
    print("\nRESULT: undone. Restart the backend now.")


async def main():
    parser = argparse.ArgumentParser(description="Add more cuisines. Dry run unless --apply CODE is given.")
    parser.add_argument("--apply", metavar="CODE", help="the code printed by the dry run")
    parser.add_argument("--undo", metavar="FILE", help="the file written by --apply")
    args = parser.parse_args()
    engine.echo = False
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    try:
        await (undo if args.undo else add)(args)
    finally:
        await engine.dispose()
        close_driver()


if __name__ == "__main__":
    asyncio.run(main())
