"""
Apply the cleaned hamdanmubarak_ recipe steps.

Reads hamdan_clean_batch*.json (produced by the cleanup pass), then:
  - UPDATEs steps for real recipes (rewritten into clean English)
  - DELETEs non-recipe / no-method entries (removing dependent posts first)

Every write is guarded on contributor_id = 14 so only hamdanmubarak_'s rows
can be touched. Originals are backed up in hamdan_steps_backup_*.json.

    python apply_hamdan_cleanup.py          # dry run (prints plan only)
    python apply_hamdan_cleanup.py --apply  # actually writes to the DB
"""
import sys
import ssl
import json
import glob
import asyncio
from pathlib import Path

import asyncpg
from app.core.config import settings

HAMDAN_ID = 14
# Connection details come from backend/.env (never hard-code them here)
PG = dict(
    host=settings.POSTGRES_SERVER,
    port=int(settings.POSTGRES_PORT),
    user=settings.POSTGRES_USER,
    password=settings.POSTGRES_PASSWORD,
    database=settings.POSTGRES_DB,
    timeout=30,
)


def load_batches() -> tuple[dict[int, list], list[int]]:
    updates: dict[int, list] = {}
    deletes: list[int] = []
    files = sorted(glob.glob(str(Path(__file__).parent / "hamdan_clean_batch*.json")))
    if not files:
        raise SystemExit("No hamdan_clean_batch*.json files found.")
    for f in files:
        data = json.loads(Path(f).read_text(encoding="utf-8"))
        for k, v in data.get("updates", {}).items():
            rid = int(k)
            if rid in updates:
                raise SystemExit(f"Duplicate update id {rid} in {f}")
            updates[rid] = v
        for rid in data.get("deletes", []):
            deletes.append(int(rid))
    print(f"Loaded {len(files)} batch files")
    return updates, deletes


async def main(apply: bool) -> None:
    updates, deletes = load_batches()

    overlap = set(updates) & set(deletes)
    if overlap:
        raise SystemExit(f"Ids both updated and deleted: {sorted(overlap)}")
    dupe_del = {x for x in deletes if deletes.count(x) > 1}
    if dupe_del:
        raise SystemExit(f"Duplicate delete ids: {sorted(dupe_del)}")

    total = len(updates) + len(deletes)
    print(f"Updates: {len(updates)}   Deletes: {len(deletes)}   Total: {total}")
    print(f"Delete ids: {sorted(deletes)}")

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    conn = await asyncpg.connect(ssl=ctx, **PG)
    try:
        rows = await conn.fetch(
            "SELECT id FROM recipes WHERE contributor_id = $1", HAMDAN_ID
        )
        db_ids = {r["id"] for r in rows}
        print(f"\nhamdanmubarak_ recipes currently in DB: {len(db_ids)}")

        touched = set(updates) | set(deletes)
        not_his = touched - db_ids
        if not_his:
            raise SystemExit(f"Refusing: ids not owned by hamdan (14): {sorted(not_his)}")
        missing = db_ids - touched
        if missing:
            print(f"WARNING: {len(missing)} of his recipes were not covered: {sorted(missing)}")

        if not apply:
            print("\n[dry run] No changes written. Re-run with --apply to commit.")
            return

        async with conn.transaction():
            # Updates
            n_upd = 0
            for rid, steps in updates.items():
                res = await conn.execute(
                    "UPDATE recipes SET steps = $1::json WHERE id = $2 AND contributor_id = $3",
                    json.dumps(steps), rid, HAMDAN_ID,
                )
                if res.endswith("1"):
                    n_upd += 1

            # Deletes: drop dependent posts first (post_likes cascade), then recipes
            # (saved_recipes + comments cascade on recipe delete).
            n_del = 0
            if deletes:
                await conn.execute(
                    "DELETE FROM posts WHERE recipe_id = ANY($1::int[])", deletes
                )
                res = await conn.execute(
                    "DELETE FROM recipes WHERE id = ANY($1::int[]) AND contributor_id = $2",
                    deletes, HAMDAN_ID,
                )
                n_del = int(res.split()[-1])

            print(f"\nApplied: {n_upd} steps rewritten, {n_del} recipes deleted.")

        remaining = await conn.fetchval(
            "SELECT count(*) FROM recipes WHERE contributor_id = $1", HAMDAN_ID
        )
        print(f"hamdanmubarak_ recipes now in DB: {remaining}")
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(main("--apply" in sys.argv))
