"""
Read-only audit: old dietary filter vs the new one, on every real recipe.
Writes nothing. Shows what changed when the app moved to the new filter.

  old  the filter the app used before (substring match), copied below
  new  app/core/dietary.py passes_dietary_filter (whole words, safe
       phrases, Malay names)

For halal, vegetarian and vegan it lists every recipe that changes:
  NEWLY BLOCKED  allowed before, blocked now (with the word that matched)
  NEWLY ALLOWED  blocked before, allowed now (with the old word that matched)
Recipes with a community post are marked [post], since those show in feeds.

Usage (from the backend folder):
  python -m scripts.audit_dietary_filter
"""

import os
import sys
import asyncio
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.db.session import SessionLocal, engine
from app.models.user import User  # noqa: F401  (Recipe links to User)
from app.models.recipe import Recipe
from app.models.post import Post
from app.core import dietary as new

# ── Old filter (substring match), kept here only for comparison ────────────
OLD_NON_HALAL = [
    "pork", "lard", "bacon", "ham", "prosciutto", "pancetta",
    "wine", "beer", "alcohol", "rum", "brandy", "sake",
    "gelatin", "suet"
]
OLD_NON_VEGETARIAN = [
    "chicken", "beef", "lamb", "pork", "fish", "prawn", "shrimp",
    "crab", "squid", "anchov", "bacon", "ham", "mutton", "duck",
    "turkey", "tuna", "salmon", "sardine", "oyster", "clam",
    "scallop", "lobster", "venison",
    "ikan", "mackerel", "snapper", "sea bass", "stingray", "cockle", "mussel",
    "gelatin", "marshmallow"
]
OLD_NON_VEGAN = OLD_NON_VEGETARIAN + [
    "milk", "cream", "butter", "cheese", "egg", "honey",
    "yogurt", "ghee", "whey"
]
OLD_LISTS = {"halal": OLD_NON_HALAL, "vegetarian": OLD_NON_VEGETARIAN, "vegan": OLD_NON_VEGAN}


def old_passes(ingredients, preferences):
    if not preferences or not ingredients:
        return True
    flat = [str(i).lower() for i in ingredients]
    for p in preferences:
        words = OLD_LISTS.get(str(p).strip().lower(), [])
        if any(w in ing for ing in flat for w in words):
            return False
    return True


def old_reason(ingredients, diet):
    for ing in ingredients or []:
        for word in OLD_LISTS[diet]:
            if word in str(ing).lower():
                return f"{ing!r} matched {word!r}"
    return ""


def new_reason(ingredients, diet):
    v = new.violations(ingredients, diet)
    return ", ".join(f"{ing!r} matched {word!r}" for ing, word in v)


async def main():
    engine.echo = False
    async with SessionLocal() as db:
        recipes = (await db.execute(select(Recipe).order_by(Recipe.id))).scalars().all()
        with_post = set((await db.execute(select(Post.recipe_id))).scalars())
    await engine.dispose()

    print("Dietary filter audit (read-only, nothing is written)")
    print(f"Recipes: {len(recipes)}, with a post: {len(with_post)}")

    summary = []
    for diet in ("halal", "vegetarian", "vegan"):
        blocked, allowed = [], []
        old_ok = new_ok = old_ok_post = new_ok_post = 0
        for r in recipes:
            ings = r.ingredients or []
            o = old_passes(ings, [diet])
            n = new.passes_dietary_filter(ings, [diet])
            old_ok += o
            new_ok += n
            if r.id in with_post:
                old_ok_post += o
                new_ok_post += n
            tag = " [post]" if r.id in with_post else ""
            if o and not n:
                blocked.append(f"    - {r.id} {r.title}{tag}: {new_reason(ings, diet)}")
            elif n and not o:
                allowed.append(f"    - {r.id} {r.title}{tag}: was {old_reason(ings, diet)}")

        print(f"\n== {diet.upper()} ==")
        print(f"Allowed recipes: old {old_ok} -> new {new_ok}   "
              f"(with a post: old {old_ok_post} -> new {new_ok_post})")
        print(f"\n  NEWLY BLOCKED ({len(blocked)}):")
        print("\n".join(blocked) if blocked else "    (none)")
        print(f"\n  NEWLY ALLOWED ({len(allowed)}):")
        print("\n".join(allowed) if allowed else "    (none)")
        summary.append((diet, old_ok, new_ok, old_ok_post, new_ok_post, len(blocked), len(allowed)))

    print("\n== Summary ==")
    for diet, o, n, op, np_, b, a in summary:
        print(f"  {diet:<11} allowed {o} -> {n} (with post {op} -> {np_}), "
              f"newly blocked {b}, newly allowed {a}")
    print("Read only: nothing was written.")


if __name__ == "__main__":
    asyncio.run(main())
