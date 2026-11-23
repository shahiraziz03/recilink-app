"""
Apply the cleaned recipes for chesayang_kitchen and hamdanmubarak_.

Reads recipe_cleanup/che_*.json (chesayang_kitchen, contributor 13) and
recipe_cleanup/ham_*.json (hamdanmubarak_, contributor 14). Each file holds
    {"updates": {"<id>": {"title": ..., "ingredients": [...], "steps": [...]}},
     "deletes": [<id>, ...]}
"steps" may be left out, in which case the existing steps are kept
(hamdanmubarak_'s steps were already cleaned on 2026-11-16).

Safety:
  - dry run by default; nothing is written without --apply
  - every id must belong to the contributor its file is for, or the run stops
  - the current title/ingredients/steps of every touched recipe are saved to
    recipe_cleanup/backup_<timestamp>.json before anything is written
  - all writes happen in one transaction: a failure part-way writes nothing

    python apply_recipe_cleanup.py          # dry run, prints the plan
    python apply_recipe_cleanup.py --apply  # writes to the database
"""
import sys
import ssl
import json
import glob
import asyncio
from datetime import datetime
from pathlib import Path

import asyncpg

from app.core.config import settings

HERE = Path(__file__).parent / "recipe_cleanup"
SOURCES = {"che": 13, "ham": 14}  # file prefix -> contributor_id


def load() -> tuple[dict[int, tuple[int, dict]], dict[int, int]]:
    updates: dict[int, tuple[int, dict]] = {}
    deletes: dict[int, int] = {}
    for prefix, owner in SOURCES.items():
        files = sorted(glob.glob(str(HERE / f"{prefix}_*.json")))
        if not files:
            raise SystemExit(f"No {prefix}_*.json files in {HERE}")
        for f in files:
            data = json.loads(Path(f).read_text(encoding="utf-8"))
            for k, v in data.get("updates", {}).items():
                rid = int(k)
                if rid in updates or rid in deletes:
                    raise SystemExit(f"Recipe {rid} appears twice ({f})")
                if not v.get("title") or not v.get("ingredients"):
                    raise SystemExit(f"Recipe {rid} has no title or ingredients ({f})")
                updates[rid] = (owner, v)
            for rid in data.get("deletes", []):
                rid = int(rid)
                if rid in updates or rid in deletes:
                    raise SystemExit(f"Recipe {rid} appears twice ({f})")
                deletes[rid] = owner
    return updates, deletes


async def connect() -> asyncpg.Connection:
    kwargs = dict(
        host=settings.POSTGRES_SERVER,
        port=int(settings.POSTGRES_PORT),
        user=settings.POSTGRES_USER,
        password=settings.POSTGRES_PASSWORD,
        database=settings.POSTGRES_DB,
        timeout=60,
        command_timeout=300,
    )
    if settings.POSTGRES_SSL:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        kwargs["ssl"] = ctx
    return await asyncpg.connect(**kwargs)


async def main(apply: bool) -> None:
    updates, deletes = load()
    print(f"Updates: {len(updates)}   Deletes: {len(deletes)}")
    print(f"Delete ids: {sorted(deletes)}")

    conn = await connect()
    try:
        touched = sorted(set(updates) | set(deletes))
        rows = await conn.fetch(
            "SELECT id, contributor_id, title, ingredients, steps "
            "FROM recipes WHERE id = ANY($1::int[])",
            touched,
        )
        current = {r["id"]: r for r in rows}

        missing = [i for i in touched if i not in current]
        if missing:
            raise SystemExit(f"Not in the database (already deleted?): {missing}")
        wrong_owner = [
            i for i in touched
            if current[i]["contributor_id"] != (updates[i][0] if i in updates else deletes[i])
        ]
        if wrong_owner:
            raise SystemExit(f"Refusing: wrong contributor for {wrong_owner}")

        for owner in SOURCES.values():
            total = await conn.fetchval(
                "SELECT count(*) FROM recipes WHERE contributor_id = $1", owner
            )
            covered = sum(1 for i in touched if current[i]["contributor_id"] == owner)
            print(f"contributor {owner}: {total} recipes in DB, {covered} covered")

        posts = await conn.fetchval(
            "SELECT count(*) FROM posts WHERE recipe_id = ANY($1::int[])", list(deletes)
        )
        print(f"Community posts that will be removed with deleted recipes: {posts}")

        if not apply:
            print("\n[dry run] Nothing written. Re-run with --apply to commit.")
            return

        backup = HERE / f"backup_{datetime.now():%Y%m%d_%H%M%S}.json"
        backup.write_text(json.dumps([
            {
                "id": r["id"],
                "contributor_id": r["contributor_id"],
                "title": r["title"],
                "ingredients": json.loads(r["ingredients"]) if isinstance(r["ingredients"], str) else r["ingredients"],
                "steps": json.loads(r["steps"]) if isinstance(r["steps"], str) else r["steps"],
            }
            for r in rows
        ], ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"Backup written: {backup}")

        async with conn.transaction():
            n_upd = 0
            for rid, (owner, v) in updates.items():
                steps = v.get("steps")
                if steps:
                    res = await conn.execute(
                        "UPDATE recipes SET title = $1, ingredients = $2::json, steps = $3::json "
                        "WHERE id = $4 AND contributor_id = $5",
                        v["title"], json.dumps(v["ingredients"]), json.dumps(steps), rid, owner,
                    )
                else:
                    res = await conn.execute(
                        "UPDATE recipes SET title = $1, ingredients = $2::json "
                        "WHERE id = $3 AND contributor_id = $4",
                        v["title"], json.dumps(v["ingredients"]), rid, owner,
                    )
                n_upd += res.endswith(" 1")

            n_del = 0
            for owner in SOURCES.values():
                ids = [i for i, o in deletes.items() if o == owner]
                if not ids:
                    continue
                # posts reference recipes, so they go first (post_likes cascade);
                # saved_recipes and comments cascade on recipe delete
                await conn.execute("DELETE FROM posts WHERE recipe_id = ANY($1::int[])", ids)
                res = await conn.execute(
                    "DELETE FROM recipes WHERE id = ANY($1::int[]) AND contributor_id = $2",
                    ids, owner,
                )
                n_del += int(res.split()[-1])

            if n_upd != len(updates) or n_del != len(deletes):
                raise SystemExit(
                    f"Expected {len(updates)} updates / {len(deletes)} deletes, "
                    f"got {n_upd} / {n_del}; rolling back"
                )
        print(f"\nApplied: {n_upd} recipes rewritten, {n_del} deleted.")
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(main("--apply" in sys.argv))
