"""
Remove old SAVED and LIKED edges in Neo4j that are not in Postgres.

Postgres is the source of truth. Only the extra edges are removed.
Recipe and User nodes are NEVER deleted. FOLLOWS edges are not touched.

Dry-run by default (read-only). To apply, pass --apply and --expect N,
where N is the total from the dry-run. If the count has changed, it stops.
All deletes run in one transaction; if any count is off, nothing is changed.

Usage (from the backend folder):
  python -m scripts.clean_stale_edges                      # dry-run
  python -m scripts.clean_stale_edges --apply --expect 22  # apply
"""

import os
import sys
import asyncio
import argparse
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from app.db.neo4j import driver
from scripts.compare_neo4j_edges import (
    load_postgres, load_neo4j, compare_recipe_edges, who,
)

DELETE_QUERIES = {
    "SAVED": """
        UNWIND $rows AS row
        MATCH (u:User {id: row.uid})-[e:SAVED]->(r:Recipe {name: row.name})
        DELETE e
        RETURN count(*) AS n
    """,
    "LIKED": """
        UNWIND $rows AS row
        MATCH (u:User {id: row.uid})-[e:LIKED]->(r:Recipe {name: row.name})
        DELETE e
        RETURN count(*) AS n
    """,
}


async def find_stale():
    names, pg_saved, pg_liked, _ = await load_postgres()
    neo_saved, neo_liked, _, neo_names = load_neo4j()
    plan = {}
    for label, pg, neo in (("SAVED", pg_saved, neo_saved),
                           ("LIKED", pg_liked, neo_liked)):
        _, extra, _, _ = compare_recipe_edges(pg, neo)
        plan[label] = sorted(extra, key=lambda e: (str(e[0]), str(e[1])))
    return plan, names, neo_names


def print_plan(plan, names, neo_names):
    for label, rows in plan.items():
        print(f"\n== {label}: {len(rows)} edge(s) to remove ==")
        for uid, name in rows:
            print(f"    - {who(uid, names, neo_names)}  ->  {name!r}")


def apply_plan(plan):
    """Delete all planned edges in one transaction. Roll back on any mismatch."""
    with driver.session() as s:
        tx = s.begin_transaction()
        try:
            for label, rows in plan.items():
                if not rows:
                    continue
                params = [{"uid": u, "name": n} for u, n in rows]
                n = tx.run(DELETE_QUERIES[label], rows=params).single()["n"]
                print(f"{label}: deleted {n} of {len(rows)} planned")
                if n != len(rows):
                    raise RuntimeError(f"{label} count mismatch, rolling back")
            tx.commit()
            print("Committed.")
        except Exception:
            tx.rollback()
            print("Rolled back. Nothing was changed.")
            raise
        finally:
            tx.close()


async def main():
    p = argparse.ArgumentParser(description="Remove stale Neo4j SAVED/LIKED edges.")
    p.add_argument("--apply", action="store_true", help="actually delete (default: dry-run)")
    p.add_argument("--expect", type=int, help="total edges from the dry-run (required with --apply)")
    args = p.parse_args()

    try:
        plan, names, neo_names = await find_stale()
        total = sum(len(r) for r in plan.values())

        print("Stale Neo4j edge cleanup"
              + ("  [APPLY]" if args.apply else "  [DRY-RUN, nothing is written]"))
        print("Only edges are removed. Recipe and User nodes are kept. FOLLOWS not touched.")
        print_plan(plan, names, neo_names)
        print(f"\nTotal edges to remove: {total}")

        if not args.apply:
            print(f"\nDry-run only. To apply: --apply --expect {total}")
            return
        if args.expect is None:
            print("\nStopped: --apply needs --expect N (the total from the dry-run).")
            return
        if args.expect != total:
            print(f"\nStopped: expected {args.expect} but found {total}. Nothing was changed.")
            return
        if total == 0:
            print("\nNothing to remove.")
            return

        print()
        apply_plan(plan)

        # Re-check after the change
        plan2, _, _ = await find_stale()
        left = sum(len(r) for r in plan2.values())
        print(f"Re-check: {left} stale edge(s) left.")
    finally:
        driver.close()


if __name__ == "__main__":
    asyncio.run(main())
