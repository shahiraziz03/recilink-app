"""
Read-only dry-run: the new For You ranking vs the live For You today.
Writes nothing. The live endpoint is NOT changed by this script.

  current  get_personalized_post_feed (what the app shows now)
  new      build_for_you_ranking, first page of 12
           (Adamic-Adar + small follow and cuisine boosts, diet filter,
            then popular posts)

Also shows how many cards the new ranking has in total (for paging later).

The Neo4j session is opened in READ mode, so the server refuses any write.

Usage (from the backend folder):
  python -m scripts.compare_foryou_ranking
  python -m scripts.compare_foryou_ranking --user testuser6 --top 12
"""

import os
import sys
import asyncio
import argparse
import statistics
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.db.session import SessionLocal, engine
from app.db.neo4j import driver
from app.models.user import User, Profile
from app.routers.posts import get_personalized_post_feed, build_for_you_ranking

try:
    from neo4j import READ_ACCESS
except ImportError:  # older driver
    READ_ACCESS = "READ"

PAGE = 12
POPULAR = "Popular right now"


async def main():
    p = argparse.ArgumentParser(description="Dry-run: new For You ranking (read-only).")
    p.add_argument("--user", help="Only this username")
    p.add_argument("--top", type=int, default=6, help="Titles to show per feed (default 6)")
    args = p.parse_args()
    engine.echo = False

    stats = {"current": [], "new": []}
    personal = {"current": [], "new": []}
    totals, overlaps = [], []

    async with SessionLocal() as db:
        stmt = select(User).order_by(User.id)
        if args.user:
            stmt = stmt.where(User.username == args.user)
        users = (await db.execute(stmt)).scalars().all()

        print("New For You ranking dry-run (read-only, nothing is written)")
        print(f"New page size: {PAGE}. The live endpoint is not changed.")
        with driver.session(default_access_mode=READ_ACCESS) as session:
            for user in users:
                prefs = (await db.execute(
                    select(Profile.dietary_preferences).where(Profile.user_id == user.id)
                )).scalar_one_or_none() or []

                cur = await get_personalized_post_feed(db=db, session=session, current_user=user)
                cur_cards = [(c.recipe.title, c.reason or "") for c in cur]
                ranking = await build_for_you_ranking(db, session, user)
                new_cards = [(p.recipe.title, reason, score) for p, reason, score in ranking[:PAGE]]

                cur_p = sum(1 for _, r in cur_cards if r != POPULAR)
                new_p = sum(1 for _, r, _ in new_cards if r != POPULAR)
                all_p = sum(1 for _, r, _ in ranking if r != POPULAR)
                same = len({t for t, _ in cur_cards} & {t for t, _, _ in new_cards})

                print(f"\n{user.username} (id {user.id}) {prefs if prefs else ''}")
                print(f"  current  {len(cur_cards):>2} cards ({cur_p} personalised)")
                for t, r in cur_cards[:args.top]:
                    print(f"      - {t}  [{r}]")
                print(f"  new      {len(new_cards):>2} cards on page 1 ({new_p} personalised) | "
                      f"total in ranking {len(ranking)} ({all_p} personalised) | "
                      f"same titles as current: {same}")
                for t, r, s in new_cards[:args.top]:
                    print(f"      - {t}  [{r}{'' if r == POPULAR else f', {s:.2f}'}]")

                stats["current"].append(len(cur_cards))
                stats["new"].append(len(new_cards))
                personal["current"].append(cur_p)
                personal["new"].append(new_p)
                totals.append(len(ranking))
                overlaps.append(same)

    driver.close()
    await engine.dispose()

    print("\n== Summary ==")
    print(f"Users: {len(users)}")
    for k in stats:
        if stats[k]:
            print(f"  {k:<8} avg cards {statistics.fmean(stats[k]):.1f}, "
                  f"avg personalised {statistics.fmean(personal[k]):.1f}, "
                  f"min personalised {min(personal[k])}, "
                  f"empty feeds {sum(1 for x in stats[k] if x == 0)}")
    if totals:
        print(f"  new ranking total cards per user: min {min(totals)}, "
              f"avg {statistics.fmean(totals):.1f}, max {max(totals)}")
        print(f"  avg titles shared with current page: {statistics.fmean(overlaps):.1f}")
    print("Read only: nothing was written.")


if __name__ == "__main__":
    asyncio.run(main())
