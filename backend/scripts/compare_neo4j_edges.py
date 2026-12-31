"""
Read-only check: do the Neo4j social edges match Postgres? Writes nothing.

Compares three edge types:
  SAVED    (User)-[:SAVED]->(Recipe {name})    vs  saved_recipes
  LIKED    (User)-[:LIKED]->(Recipe {name})    vs  post_likes (via post -> recipe)
  FOLLOWS  (User)-[:FOLLOWS]->(User)           vs  follows

For each type it prints:
  - matched edges (in both)
  - extra in Neo4j (old edges, not in Postgres)
  - missing in Neo4j (in Postgres, not in Neo4j)
  - case-only mismatches (same user, recipe name differs only by case or spaces)

The Neo4j session is opened in READ mode, so the server refuses any write.

Usage (from the backend folder):
  python -m scripts.compare_neo4j_edges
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
from app.db.neo4j import driver, normalize_title
from app.models.user import User
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import SavedRecipe, PostLike, Follow

try:
    from neo4j import READ_ACCESS
except ImportError:  # older driver
    READ_ACCESS = "READ"


# ── Load ────────────────────────────────────────────────────────────────────

async def load_postgres():
    async with SessionLocal() as db:
        names = dict((await db.execute(select(User.id, User.username))).all())
        saved = (await db.execute(
            select(SavedRecipe.user_id, Recipe.title)
            .join(Recipe, SavedRecipe.recipe_id == Recipe.id)
        )).all()
        liked = (await db.execute(
            select(PostLike.user_id, Recipe.title)
            .join(Post, PostLike.post_id == Post.id)
            .join(Recipe, Post.recipe_id == Recipe.id)
        )).all()
        follows = (await db.execute(
            select(Follow.follower_id, Follow.following_id))).all()
    await engine.dispose()
    return (names,
            {(u, t) for u, t in saved},
            {(u, t) for u, t in liked},
            {(a, b) for a, b in follows})


def load_neo4j():
    with driver.session(default_access_mode=READ_ACCESS) as s:
        saved = s.run("MATCH (u:User)-[:SAVED]->(r:Recipe) "
                      "RETURN u.id AS uid, r.name AS name").data()
        liked = s.run("MATCH (u:User)-[:LIKED]->(r:Recipe) "
                      "RETURN u.id AS uid, r.name AS name").data()
        follows = s.run("MATCH (a:User)-[:FOLLOWS]->(b:User) "
                        "RETURN a.id AS a, b.id AS b").data()
        users = s.run("MATCH (u:User) RETURN u.id AS uid, u.username AS username").data()
    return ({(r["uid"], r["name"]) for r in saved},
            {(r["uid"], r["name"]) for r in liked},
            {(r["a"], r["b"]) for r in follows},
            {r["uid"]: r["username"] for r in users})


# ── Compare ─────────────────────────────────────────────────────────────────

def compare_recipe_edges(pg: set, neo: set):
    """Returns matched, extra, missing, case_only (list of (neo_edge, pg_edge))."""
    matched = pg & neo
    extra = neo - pg
    missing = pg - neo

    # Pair up edges that differ only by case / spacing in the recipe name
    missing_by_key = {(u, normalize_title(t)): (u, t) for u, t in missing}
    case_only = []
    for u, name in sorted(extra, key=str):
        key = (u, normalize_title(name or ""))
        if key in missing_by_key:
            case_only.append(((u, name), missing_by_key.pop(key)))
    paired_neo = {n for n, _ in case_only}
    paired_pg = {p for _, p in case_only}
    return matched, extra - paired_neo, missing - paired_pg, case_only


def compare_follow_edges(pg: set, neo: set):
    return pg & neo, neo - pg, pg - neo


# ── Print ───────────────────────────────────────────────────────────────────

def who(uid, names, neo_names):
    name = names.get(uid) or neo_names.get(uid)
    tag = "" if uid in names else "  [user not in Postgres]"
    return f"{name or '?'} (id {uid}){tag}"


def print_recipe_section(label, pg, neo, names, neo_names):
    matched, extra, missing, case_only = compare_recipe_edges(pg, neo)
    print(f"\n== {label} ==")
    print(f"Postgres: {len(pg)}   Neo4j: {len(neo)}   matched: {len(matched)}   "
          f"extra in Neo4j: {len(extra)}   missing in Neo4j: {len(missing)}   "
          f"case-only: {len(case_only)}")
    if extra:
        print(f"\n  Extra in Neo4j (not in Postgres):")
        for u, name in sorted(extra, key=lambda e: (str(e[0]), str(e[1]))):
            print(f"    - {who(u, names, neo_names)}  ->  {name!r}")
    if missing:
        print(f"\n  Missing in Neo4j (in Postgres only):")
        for u, name in sorted(missing, key=lambda e: (str(e[0]), str(e[1]))):
            print(f"    - {who(u, names, neo_names)}  ->  {name!r}")
    if case_only:
        print(f"\n  Case-only mismatches (Neo4j name vs Postgres title):")
        for (u, n_name), (_, p_name) in case_only:
            print(f"    - {who(u, names, neo_names)}  ->  {n_name!r}  vs  {p_name!r}")
    return len(extra), len(missing), len(case_only)


def print_follow_section(pg, neo, names, neo_names):
    matched, extra, missing = compare_follow_edges(pg, neo)
    print(f"\n== FOLLOWS ==")
    print(f"Postgres: {len(pg)}   Neo4j: {len(neo)}   matched: {len(matched)}   "
          f"extra in Neo4j: {len(extra)}   missing in Neo4j: {len(missing)}")
    for title, rows in (("Extra in Neo4j (not in Postgres)", extra),
                        ("Missing in Neo4j (in Postgres only)", missing)):
        if rows:
            print(f"\n  {title}:")
            for a, b in sorted(rows, key=str):
                print(f"    - {who(a, names, neo_names)}  ->  {who(b, names, neo_names)}")
    return len(extra), len(missing)


async def main():
    names, pg_saved, pg_liked, pg_follows = await load_postgres()
    try:
        neo_saved, neo_liked, neo_follows, neo_names = load_neo4j()
    finally:
        driver.close()

    print("Neo4j vs Postgres edge check (read-only, nothing is written)")
    print(f"Users: Postgres {len(names)}, Neo4j {len(neo_names)}")
    ghost = sorted(set(neo_names) - set(names), key=str)
    if ghost:
        print(f"Neo4j User nodes with no Postgres user: "
              + ", ".join(f"{neo_names[g] or '?'} (id {g})" for g in ghost))

    s = print_recipe_section("SAVED", pg_saved, neo_saved, names, neo_names)
    l = print_recipe_section("LIKED", pg_liked, neo_liked, names, neo_names)
    f = print_follow_section(pg_follows, neo_follows, names, neo_names)

    print("\n== Summary ==")
    print(f"SAVED    extra {s[0]}, missing {s[1]}, case-only {s[2]}")
    print(f"LIKED    extra {l[0]}, missing {l[1]}, case-only {l[2]}")
    print(f"FOLLOWS  extra {f[0]}, missing {f[1]}")
    print("Nothing was written.")


if __name__ == "__main__":
    asyncio.run(main())
