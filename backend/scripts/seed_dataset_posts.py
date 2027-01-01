"""
Gives the recipes of the first dataset a post, so the feed and For You can show
them. Makes testuser11 to testuser20 and spreads the recipes over them, sorted
by cuisine, so each user looks like a cook with their own taste.

Posts only. It adds no saves, likes or follows, because those would change what
link prediction learns and the evaluation results.

Recipes with pork or alcohol get no post, because everyone sees the feed. They
stay in search and on Discover. Use --all to post them too.

Dry run by default: it shows what it would do and writes nothing.
A second run adds nothing twice.

Usage (from the backend folder):
  python -m scripts.seed_dataset_posts                      dry run
  python -m scripts.seed_dataset_posts --with-ka            dry run, also the Khairul Aming
                                                            recipes without a post, for the
                                                            test users that already post them
  python -m scripts.seed_dataset_posts --all                dry run, also recipes that are not halal
  python -m scripts.seed_dataset_posts --apply              write it (add --with-ka if you want)
  python -m scripts.seed_dataset_posts --undo               dry run of the undo
  python -m scripts.seed_dataset_posts --undo --apply       remove these posts and users
"""

import argparse
import asyncio
import os
import random
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import delete, func, select, text

from app.core.security import hash_password
from app.db.graph_sync import add_job
from app.db.session import SessionLocal, engine
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import Comment, Follow, PostLike, SavedRecipe
from app.models.user import Profile, User
from app.routers.recipes import passes_dietary_filter

NEW_USERS = [f"testuser{n}" for n in range(11, 21)]
KA_USERS = [f"testuser{n}" for n in range(1, 11)]
SEED = 2027

# The undo finds these posts by their caption
CAPTIONS = [
    "First time making this.", "Made this for lunch today.", "An easy one for a busy day.",
    "Cooked this for my family.", "This one is on repeat at home.", "Weekend cooking.",
    "Tried it last night. I will make it again.", "Good for sharing with friends.",
]


def show(value) -> str:
    """Text that every Windows terminal can print."""
    return str(value).encode("ascii", "replace").decode()


def share_out(recipes: list, users: list) -> list:
    """[(username, recipe)]: nearly equal shares, recipes of one cuisine stay together."""
    ordered = sorted(recipes, key=lambda r: ((r.cuisine or "").lower(), r.title.lower(), r.id))
    return [(users[i * len(users) // len(ordered)], r) for i, r in enumerate(ordered)]


async def plan(db, with_ka: bool, everything: bool):
    posted = select(Post.recipe_id)
    free = (await db.execute(select(Recipe).where(Recipe.id.not_in(posted)))).scalars().all()
    users = {u.username: u for u in (await db.execute(
        select(User).where(User.username.in_(NEW_USERS + KA_USERS)))).scalars()}

    rows = share_out([r for r in free if r.source == "dataset"], NEW_USERS)
    ka = [r for r in free if r.source == "khairulaming_tiktok"]
    ka_users = [u for u in KA_USERS if u in users]
    if with_ka and ka and ka_users:
        rows += share_out(ka, ka_users)

    skipped = [] if everything else [r for _, r in rows if not passes_dietary_filter(r.ingredients or [], ["halal"])]
    rows = [(name, r) for name, r in rows if r not in skipped]
    left = len(free) - len(rows)
    return rows, users, skipped, left, 0 if with_ka else len(ka)


async def post_times(db, n: int) -> list:
    """Spread over the time of the posts that are there, so old and new ones mix."""
    first, last = (await db.execute(select(func.min(Post.created_at), func.max(Post.created_at)))).one()
    now = datetime.now(timezone.utc)
    first = first or now - timedelta(days=14)
    last = last or now
    rng = random.Random(SEED)
    return [first + (last - first) * rng.random() for _ in range(n)]


async def seed(db, args):
    rows, users, skipped, left, ka_left = await plan(db, args.with_ka, args.all)
    counts = Counter(name for name, _ in rows)
    missing = [u for u in NEW_USERS if u not in users and counts[u]]

    print(f"Recipes: {await db.scalar(select(func.count(Recipe.id)))}, "
          f"with a post now: {await db.scalar(select(func.count(func.distinct(Post.recipe_id))))}")
    print(f"New users: {len(missing)}, new posts: {len(rows)}\n")
    for name in dict.fromkeys(name for name, _ in rows):
        mine = [r for n, r in rows if n == name]
        cuisines = ", ".join(f"{c} {n}" for c, n in Counter(r.cuisine or "None" for r in mine).most_common())
        print(f"{name}{' (new)' if name in missing else ''}: {len(mine)} posts ({show(cuisines)})")
        for r in mine:
            print(f"    {r.id:>4}  {show(r.title)}{'' if r.image_url else '   NO PHOTO'}")
    if skipped:
        print(f"\nNo post, because of pork or alcohol: {len(skipped)} (use --all to post them too)")
        for r in skipped:
            print(f"    {r.id:>4}  {show(r.title)}")
    print(f"\nRecipes that still have no post after this: {left}"
          + (f" ({ka_left} Khairul Aming, use --with-ka for them)" if ka_left else ""))

    if not args.apply:
        print("\nDRY RUN. Nothing was written. Add --apply to write it.")
        return

    for name in missing:
        cuisine = Counter(r.cuisine for n, r in rows if n == name and r.cuisine).most_common(1)
        bio = f"Home cook. I like {cuisine[0][0]} food." if cuisine else "Home cook."
        user = User(username=name, email=f"{name}@example.com", hashed_password=hash_password(name))
        db.add(user)
        await db.flush()
        db.add(Profile(user_id=user.id, bio=bio))
        add_job(db, "user", user.id)
        users[name] = user
    rng = random.Random(SEED)
    for (name, recipe), when in zip(rows, await post_times(db, len(rows))):
        db.add(Post(recipe_id=recipe.id, posted_by_id=users[name].id,
                    caption=rng.choice(CAPTIONS), created_at=when))
    await db.commit()  # all or nothing
    print(f"\nDONE. Made {len(missing)} users and {len(rows)} posts. Recipes with a post now: "
          f"{await db.scalar(select(func.count(func.distinct(Post.recipe_id))))}")
    print("The new users reach Neo4j when the backend is running or starts again.")


async def undo(db, args):
    posts = (await db.execute(
        select(Post.id, Post.recipe_id).join(User, User.id == Post.posted_by_id)
        .where(User.username.in_(NEW_USERS + KA_USERS), Post.caption.in_(CAPTIONS)))).all()
    ids = [p.id for p in posts]
    users = (await db.execute(select(User).where(User.username.in_(NEW_USERS)))).scalars().all()
    user_ids = [u.id for u in users]
    own = await db.scalar(select(func.count(Post.id)).where(
        Post.posted_by_id.in_(user_ids), Post.id.not_in(ids)))
    likes = (await db.execute(select(PostLike.user_id, Post.recipe_id)
                              .join(Post, Post.id == PostLike.post_id)
                              .where(PostLike.post_id.in_(ids)))).all()
    print(f"Would remove: {len(ids)} posts with {len(likes)} likes on them, "
          f"{len(users)} users (testuser11 to testuser20)" if not args.apply else
          f"Removing {len(ids)} posts, {len(likes)} likes on them, {len(users)} users")
    if own:
        print(f"STOP. These users also made {own} posts of their own. Nothing was changed.")
        return
    if not args.apply:
        print("\nDRY RUN. Nothing was written. Add --apply to do it.")
        return

    for user_id, recipe_id in likes:  # the graph has these likes too
        if user_id not in user_ids:
            add_job(db, "like", user_id, recipe_id)
    await db.execute(delete(PostLike).where(PostLike.post_id.in_(ids) | PostLike.user_id.in_(user_ids)))
    await db.execute(delete(Post).where(Post.id.in_(ids)))
    for table, column in ((SavedRecipe, SavedRecipe.user_id), (Comment, Comment.user_id),
                          (Follow, Follow.follower_id), (Follow, Follow.following_id),
                          (Profile, Profile.user_id), (User, User.id)):
        await db.execute(delete(table).where(column.in_(user_ids)))
    await db.commit()
    print("DONE. Recipes with a post now: "
          f"{await db.scalar(select(func.count(func.distinct(Post.recipe_id))))}")

    from app.db.neo4j import driver
    try:
        with driver.session() as session:
            session.run("MATCH (u:User) WHERE u.id IN $ids DETACH DELETE u", ids=user_ids).consume()
        print("Removed the users from Neo4j.")
    except Exception as e:
        print(f"Neo4j is not available ({type(e).__name__}). User ids that stay there: {user_ids}")


async def main():
    p = argparse.ArgumentParser(description="Posts for the first dataset. Dry run by default.")
    p.add_argument("--apply", action="store_true", help="Write it")
    p.add_argument("--with-ka", action="store_true", help="Also Khairul Aming recipes without a post")
    p.add_argument("--all", action="store_true", help="Also recipes with pork or alcohol")
    p.add_argument("--undo", action="store_true", help="Remove what this script made")
    args = p.parse_args()
    engine.echo = False
    async with SessionLocal() as db:
        await db.execute(text("SELECT 1"))
        await (undo if args.undo else seed)(db, args)
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
