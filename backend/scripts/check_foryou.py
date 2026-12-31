"""
Read-only check of the For You feed for every user. Writes nothing.

For each user it shows the Postgres and Neo4j activity, how many suggestions
survive each step, and how many cards the real feed function returns.

Usage (from the backend folder):
  python -m scripts.check_foryou
  python -m scripts.check_foryou --user shahir03
"""

import os
import sys
import asyncio
import argparse
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select, func

from app.db.session import SessionLocal, engine
from app.core.config import settings
from app.db.neo4j import driver, get_personalized_recipe_scores
from app.models.user import User, Profile
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import SavedRecipe, PostLike, Follow
from app.routers.recipes import passes_dietary_filter
from app.routers.posts import get_personalized_post_feed


class Rows:
    def __init__(self, rows):
        self.rows = rows

    def data(self):
        return self.rows


class Tap:
    """Neo4j session that remembers errors the app would hide."""

    def __init__(self, session):
        self.session = session
        self.errors = []

    def run(self, query, **params):
        try:
            return Rows(self.session.run(query, **params).data())
        except Exception as e:
            self.errors.append(f"{type(e).__name__}: {e}")
            raise


async def postgres_activity(db, uid):
    saved = set((await db.execute(
        select(Recipe.title).join(SavedRecipe, SavedRecipe.recipe_id == Recipe.id)
        .where(SavedRecipe.user_id == uid)
    )).scalars())
    liked = set((await db.execute(
        select(Recipe.title)
        .join(Post, Post.recipe_id == Recipe.id)
        .join(PostLike, PostLike.post_id == Post.id)
        .where(PostLike.user_id == uid)
    )).scalars())
    follows = set((await db.execute(
        select(Follow.following_id).where(Follow.follower_id == uid)
    )).scalars())
    return saved, liked, follows


def neo4j_activity(session, uid):
    edges = session.run(
        "MATCH (:User {id: $uid})-[e:SAVED|LIKED]->(r:Recipe) RETURN type(e) AS t, r.name AS name",
        uid=uid,
    ).data()
    follows = session.run(
        "MATCH (:User {id: $uid})-[:FOLLOWS]->(f:User) RETURN f.id AS id", uid=uid
    ).data()
    return (
        {e["name"] for e in edges if e["t"] == "SAVED"},
        {e["name"] for e in edges if e["t"] == "LIKED"},
        {f["id"] for f in follows},
    )


async def check_user(db, user):
    uid = user.id
    prefs = (await db.execute(
        select(Profile.dietary_preferences).where(Profile.user_id == uid)
    )).scalar_one_or_none() or []
    pg = await postgres_activity(db, uid)

    with driver.session() as session:
        neo = neo4j_activity(session, uid)
        tap = Tap(session)
        scores = get_personalized_recipe_scores(uid, tap)
        cards = len(await get_personalized_post_feed(db=db, session=tap, current_user=user))

    recipes = []
    if scores:
        lower = [n.lower() for n in scores]
        recipes = (await db.execute(
            select(Recipe).where(func.lower(Recipe.title).in_(lower))
        )).scalars().all()
    allowed = [r for r in recipes if passes_dietary_filter(r.ingredients or [], prefs)]
    with_post = set()
    if allowed:
        with_post = set((await db.execute(
            select(Post.recipe_id).where(
                Post.recipe_id.in_([r.id for r in allowed]), Post.posted_by_id != uid
            )
        )).scalars())

    fallback = any(v["reason"] == "Popular right now" for v in scores.values())

    print(f"\n{user.username} (id {uid}) {prefs if prefs else ''}")
    print(f"  Postgres: saved {len(pg[0])}, liked {len(pg[1])}, follows {len(pg[2])}")
    print(f"  Neo4j:    saved {len(neo[0])}, liked {len(neo[1])}, follows {len(neo[2])}")
    for label, a, b in zip(("saved", "liked", "follows"), pg, neo):
        if a - b:
            print(f"  Missing in Neo4j ({label}): {len(a - b)}")
        if b - a:
            print(f"  Extra in Neo4j ({label}): {len(b - a)}")
    print(f"  Suggested {len(scores)}{' (popular fallback)' if fallback else ''}"
          f" -> in Postgres {len(recipes)} -> after diet filter {len(allowed)}"
          f" -> with a post by others {len(with_post)} -> cards {cards}")

    if cards == 0:
        if tap.errors:
            why = f"Neo4j query failed: {tap.errors[0][:300]}"
        elif not scores:
            why = "Neo4j gave no suggestions"
        elif not recipes:
            why = "suggested names match no recipe title"
        elif not allowed:
            why = "dietary filter removed everything"
        else:
            why = "no suggested recipe has a post by someone else"
        print(f"  EMPTY: {why}")
        if scores:
            print(f"  Suggested names: {', '.join(list(scores)[:10])}")
    return cards


async def main():
    p = argparse.ArgumentParser(description="Check the For You feed (read-only).")
    p.add_argument("--user", help="Check only this username")
    args = p.parse_args()
    engine.echo = False

    print(f"Database: {settings.POSTGRES_DB} on {settings.POSTGRES_SERVER}:{settings.POSTGRES_PORT}")
    try:
        driver.verify_connectivity()
        print("Neo4j:    connected")
    except Exception as e:
        print(f"Neo4j:    NOT connected ({type(e).__name__}: {e})")
        return

    async with SessionLocal() as db:
        stmt = select(User).order_by(User.id)
        if args.user:
            stmt = stmt.where(User.username == args.user)
        users = (await db.execute(stmt)).scalars().all()
        empty = []
        for user in users:
            if await check_user(db, user) == 0:
                empty.append(user.username)

    print(f"\nChecked {len(users)} users. Empty For You: {len(empty)} {', '.join(empty)}")
    print("Read only: nothing was written.")
    await engine.dispose()
    driver.close()


if __name__ == "__main__":
    asyncio.run(main())
