"""
Import a per-table CSV export (e.g. from TablePlus) into PostgreSQL + Neo4j.

Usage (from the backend/ directory, venv active):
    python import_csv.py "C:/path/to/csv-folder"

If no path is given it defaults to CSV_DIR below.

Expects one CSV per table with headers matching the models:
    users, profiles, recipes, posts, saved_recipes, comments, follows, post_likes

- Array columns (ingredients/steps/tags/dietary_preferences/…) must be JSON, e.g.
      ["coconut milk", "rice"]
- Rows are inserted in FK-safe order inside savepoints and skipped on conflict,
  so re-running is safe.
- PostgreSQL sequences are bumped afterward so future auto-inserts don't collide.
- Neo4j is rebuilt with MERGE (idempotent): User/Recipe/Ingredient nodes and
  CONTAINS / SAVED / FOLLOWS edges — the structure the recommendation queries use.
"""
import sys
import csv
import json
import asyncio
from pathlib import Path
from datetime import datetime, date

# Windows consoles default to cp1252 and choke on ✅/🎉/→ in our prints.
try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except Exception:
    pass

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.db.session import SessionLocal
from app.models.user import User, Profile
from app.models.recipe import Recipe
from app.models.post import Post
from app.models.social import SavedRecipe, Comment, Follow, PostLike
from app.db.neo4j import driver

# Default to the Telegram export folder; override by passing a path as argv[1].
CSV_DIR = Path(r"C:/Users/anuar/Downloads/Telegram Desktop/recilink-12-11-data/recilink-12-11-data")

csv.field_size_limit(10_000_000)  # recipes rows can be large


# ── value parsers ─────────────────────────────────────────────────────────────

def _blank(v) -> bool:
    return v is None or v == ""

def s(v):
    """Optional string -> None when blank."""
    return None if _blank(v) else v

def i(v):
    """Optional int -> None when blank."""
    return None if _blank(v) else int(v)

def b(v):
    """Boolean from 'true'/'t'/'1'."""
    return str(v).strip().lower() in ("true", "t", "1", "yes")

def jlist(v):
    """JSON array string -> Python list. Blank -> []."""
    if _blank(v):
        return []
    if isinstance(v, list):
        return v
    return json.loads(v)

def dt(v):
    """Timestamp with optional tz offset -> datetime. Blank -> None."""
    if _blank(v):
        return None
    return datetime.fromisoformat(v.replace("Z", "+00:00"))

def d(v):
    """Date -> date. Blank -> None."""
    if _blank(v):
        return None
    return date.fromisoformat(v)


def read_csv(name: str) -> list[dict]:
    path = CSV_DIR / f"{name}.csv"
    if not path.exists():
        print(f"  (no {name}.csv — skipping)")
        return []
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


# ── savepoint helper ──────────────────────────────────────────────────────────

async def _add(db, obj, label: str) -> bool:
    try:
        async with db.begin_nested():
            db.add(obj)
            await db.flush()
        return True
    except IntegrityError:
        print(f"  Skipped {label} (conflict)")
        return False


# ── PostgreSQL ────────────────────────────────────────────────────────────────

async def _insert_table(db, label: str, objs: list) -> None:
    """Bulk-insert one table in its own transaction (few round-trips).
    On conflict (re-run against populated DB), fall back to row-by-row skip."""
    print(f"Seeding {len(objs)} {label}...")
    if not objs:
        return
    try:
        async with db.begin():
            await db.execute(text("SET LOCAL statement_timeout = '300s'"))
            db.add_all(objs)
    except IntegrityError:
        print(f"  Bulk insert hit a conflict — retrying {label} row-by-row...")
        async with db.begin():
            await db.execute(text("SET LOCAL statement_timeout = '300s'"))
            for o in objs:
                await _add(db, o, label)


async def seed_postgres() -> dict:
    """Insert all tables; returns data needed later for Neo4j."""
    users         = read_csv("users")
    profiles      = read_csv("profiles")
    recipes       = read_csv("recipes")
    posts         = read_csv("posts")
    saved_recipes = read_csv("saved_recipes")
    comments      = read_csv("comments")
    follows       = read_csv("follows")
    post_likes    = read_csv("post_likes")

    async with SessionLocal() as db:
        await _insert_table(db, "users", [User(
            id=int(u["id"]), username=u["username"], email=u["email"],
            hashed_password=u["hashed_password"],  # already bcrypt-hashed
            is_active=b(u["is_active"]), created_at=dt(u["created_at"]),
        ) for u in users])

        await _insert_table(db, "profiles", [Profile(
            id=int(p["id"]), user_id=int(p["user_id"]),
            bio=s(p.get("bio")), avatar_url=s(p.get("avatar_url")),
            dietary_preferences=jlist(p.get("dietary_preferences")),
            frequently_used_ingredients=jlist(p.get("frequently_used_ingredients")),
            cooking_streak=i(p.get("cooking_streak")) or 0,
            last_checkin_date=d(p.get("last_checkin_date")),
        ) for p in profiles])

        await _insert_table(db, "recipes", [Recipe(
            id=int(r["id"]), title=r["title"], description=s(r.get("description")),
            cuisine=s(r.get("cuisine")), difficulty=s(r.get("difficulty")),
            prep_time=i(r.get("prep_time")), cook_time=i(r.get("cook_time")),
            servings=i(r.get("servings")) or 4,
            ingredients=jlist(r.get("ingredients")), steps=jlist(r.get("steps")),
            tags=jlist(r.get("tags")), image_url=s(r.get("image_url")),
            source=s(r.get("source")) or "dataset",
            contributor_id=i(r.get("contributor_id")),
            created_at=dt(r.get("created_at")),
        ) for r in recipes])

        await _insert_table(db, "posts", [Post(
            id=int(p["id"]), recipe_id=int(p["recipe_id"]),
            caption=s(p.get("caption")), cover_photo_url=s(p.get("cover_photo_url")),
            posted_by_id=int(p["posted_by_id"]), created_at=dt(p.get("created_at")),
        ) for p in posts])

        await _insert_table(db, "saved_recipes", [SavedRecipe(
            id=int(sv["id"]), user_id=int(sv["user_id"]),
            recipe_id=int(sv["recipe_id"]), created_at=dt(sv.get("created_at")),
        ) for sv in saved_recipes])

        await _insert_table(db, "comments", [Comment(
            id=int(c["id"]), recipe_id=int(c["recipe_id"]), user_id=int(c["user_id"]),
            content=c["content"], created_at=dt(c.get("created_at")),
        ) for c in comments])

        await _insert_table(db, "follows", [Follow(
            id=int(f["id"]), follower_id=int(f["follower_id"]),
            following_id=int(f["following_id"]), created_at=dt(f.get("created_at")),
        ) for f in follows])

        await _insert_table(db, "post_likes", [PostLike(
            id=int(pl["id"]), user_id=int(pl["user_id"]),
            post_id=int(pl["post_id"]), created_at=dt(pl.get("created_at")),
        ) for pl in post_likes])

        print("\nBumping PostgreSQL sequences...")
        async with db.begin():
            for table in ("users", "profiles", "recipes", "posts",
                          "saved_recipes", "comments", "follows", "post_likes"):
                await db.execute(text(
                    f"SELECT setval("
                    f"  pg_get_serial_sequence('{table}', 'id'),"
                    f"  COALESCE((SELECT MAX(id) FROM {table}), 1)"
                    f")"
                ))

    print("✅ PostgreSQL import complete.")
    return {"users": users, "recipes": recipes,
            "saved_recipes": saved_recipes, "follows": follows}


# ── Neo4j ─────────────────────────────────────────────────────────────────────

def seed_neo4j(data: dict) -> None:
    users   = data["users"]
    recipes = data["recipes"]
    saved   = data["saved_recipes"]
    follows = data["follows"]

    id_to_title = {int(r["id"]): r["title"] for r in recipes}

    # Build batched payloads (one network round-trip each via UNWIND).
    user_rows = [{"id": int(u["id"]), "username": u["username"]} for u in users]
    recipe_rows = [{"name": r["title"], "cuisine": s(r.get("cuisine")),
                    "difficulty": s(r.get("difficulty"))} for r in recipes]
    contains_rows = [{"recipe": r["title"], "ing": ing}
                     for r in recipes for ing in jlist(r.get("ingredients")) if ing]
    saved_rows = [{"uid": int(sv["user_id"]), "title": id_to_title[int(sv["recipe_id"])]}
                  for sv in saved if int(sv["recipe_id"]) in id_to_title]
    follow_rows = [{"frid": int(f["follower_id"]), "fgid": int(f["following_id"])}
                   for f in follows]

    with driver.session() as session:
        print(f"\nNeo4j: {len(user_rows)} User nodes...")
        session.run("UNWIND $rows AS x MERGE (u:User {id: x.id}) SET u.username = x.username",
                    rows=user_rows)

        print(f"Neo4j: {len(recipe_rows)} Recipe nodes...")
        session.run("UNWIND $rows AS x MERGE (r:Recipe {name: x.name}) "
                    "SET r.cuisine = x.cuisine, r.difficulty = x.difficulty",
                    rows=recipe_rows)

        print(f"Neo4j: {len(contains_rows)} CONTAINS edges...")
        session.run("""
            UNWIND $rows AS x
            MERGE (i:Ingredient {name: x.ing})
            WITH i, x
            MATCH (r:Recipe {name: x.recipe})
            MERGE (r)-[:CONTAINS]->(i)
        """, rows=contains_rows)

        print(f"Neo4j: {len(saved_rows)} SAVED edges...")
        session.run("""
            UNWIND $rows AS x
            MERGE (u:User {id: x.uid})
            MERGE (r:Recipe {name: x.title})
            MERGE (u)-[:SAVED]->(r)
        """, rows=saved_rows)

        print(f"Neo4j: {len(follow_rows)} FOLLOWS edges...")
        session.run("""
            UNWIND $rows AS x
            MERGE (a:User {id: x.frid})
            MERGE (b:User {id: x.fgid})
            MERGE (a)-[:FOLLOWS]->(b)
        """, rows=follow_rows)

    print("✅ Neo4j import complete.")


# ── entry point ───────────────────────────────────────────────────────────────

async def main() -> None:
    global CSV_DIR
    if len(sys.argv) > 1:
        CSV_DIR = Path(sys.argv[1])
    print(f"Importing CSVs from: {CSV_DIR}")
    if not CSV_DIR.exists():
        print(f"[ERROR] Folder not found: {CSV_DIR}")
        sys.exit(1)

    data = await seed_postgres()
    seed_neo4j(data)
    print("\n🎉 All done — CSV data imported into PostgreSQL + Neo4j.")


if __name__ == "__main__":
    asyncio.run(main())
