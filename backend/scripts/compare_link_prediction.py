"""
Read-only dry-run: live link prediction (Cypher) vs the offline script, and
what For You would show with each method. Writes nothing.

Part 1, check: for every user, Common Neighbours and Adamic-Adar scores from
the new Cypher query (app/db/neo4j.py get_link_prediction_scores) are compared
with the same scores computed in Python by scripts/evaluate_recommenders.py
on Postgres data. They should match.

Part 2, feed: for every user, the cards For You would show with
  current  the live feed today (get_personalized_post_feed)
  CN       recipes ranked by Common Neighbours
  AA       recipes ranked by Adamic-Adar
CN and AA go through the same steps as the live feed: match to Postgres
recipes, diet filter, posts by other users, max 12, then popular top-up to 6.

The Neo4j session is opened in READ mode, so the server refuses any write.

Usage (from the backend folder):
  python -m scripts.compare_link_prediction
  python -m scripts.compare_link_prediction --user testuser6
  python -m scripts.compare_link_prediction --top 8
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

from sqlalchemy import select, func
from sqlalchemy.orm import selectinload

from app.db.session import SessionLocal, engine
from app.db.neo4j import driver, normalize_title, get_link_prediction_scores
from app.models.user import User, Profile
from app.models.post import Post
from app.models.recipe import Recipe
from app.routers.recipes import passes_dietary_filter
from app.routers.posts import (
    POPULAR, get_personalized_post_feed, _popular_posts, MIN_FOR_YOU_CARDS,
)
from scripts.evaluate_recommenders import (
    load_data, user_based, common_neighbours, adamic_adar,
)

try:
    from neo4j import READ_ACCESS
except ImportError:  # older driver
    READ_ACCESS = "READ"

MAX_CARDS = 12
TOL = 1e-6


# ── Part 1: Cypher vs Python ────────────────────────────────────────────────

def python_scores(uid, history, ingredients):
    """Same scores as the offline script, using all data (no hidden split)."""
    degree = {}
    for mine in history.values():
        for item in mine:
            degree[item] = degree.get(item, 0) + 1
    items = sorted(ingredients)
    out = {}
    for label, sim in (("cn", common_neighbours), ("aa", adamic_adar)):
        scores = user_based(sim)(uid, history, degree, items, ingredients)
        for item, s in scores.items():
            if s > 0 and item not in history[uid]:
                out.setdefault(item, {"cn": 0.0, "aa": 0.0})[label] = s
    return out


def check_match(cypher, python):
    """Compare by normalised title. Returns list of problem strings."""
    cy = {}
    for name, v in cypher.items():
        cy.setdefault(normalize_title(name), {"cn": 0.0, "aa": 0.0})
        cy[normalize_title(name)]["cn"] += v["cn"]
        cy[normalize_title(name)]["aa"] += v["aa"]
    problems = []
    for key in sorted(set(cy) | set(python)):
        a, b = cy.get(key), python.get(key)
        if a is None:
            problems.append(f"only in Python: {key!r} {b}")
        elif b is None:
            problems.append(f"only in Cypher: {key!r} {a}")
        elif abs(a["cn"] - b["cn"]) > TOL or abs(a["aa"] - b["aa"]) > TOL:
            problems.append(f"different: {key!r} cypher {a} python {b}")
    return problems


# ── Part 2: feed cards ──────────────────────────────────────────────────────

async def lp_feed(db, user, prefs, scores, key):
    """Cards from link prediction scores, same steps as _matched_posts."""
    ranked = {n: v[key] for n, v in scores.items() if v[key] > 0}
    if ranked:
        lower = {n.lower(): s for n, s in ranked.items()}
        recipes = (await db.execute(
            select(Recipe).where(func.lower(Recipe.title).in_(list(lower)))
        )).scalars().all()
        allowed = [r for r in recipes if passes_dietary_filter(r.ingredients or [], prefs)]
        score_of = {r.id: lower[r.title.lower()] for r in allowed}
        posts = []
        if allowed:
            posts = (await db.execute(
                select(Post)
                .where(Post.recipe_id.in_(list(score_of)), Post.posted_by_id != user.id)
                .options(selectinload(Post.recipe))
            )).scalars().all()
        posts = sorted(posts, key=lambda p: (-score_of[p.recipe_id], p.recipe.title))[:MAX_CARDS]
        cards = [(p.recipe.title, f"{score_of[p.recipe_id]:.2f}") for p in posts]
    else:
        recipes, allowed, posts, cards = [], [], [], []

    funnel = (len(ranked), len(recipes), len(allowed), len(cards))
    matched = len(cards)
    if len(cards) < MIN_FOR_YOU_CARDS:
        skip = {p.recipe_id for p in posts}
        extra = await _popular_posts(db, user, skip, MIN_FOR_YOU_CARDS - len(cards))
        cards += [(p.recipe.title, "popular") for p in extra]
    return cards, matched, funnel


async def current_feed(db, session, user):
    posts = await get_personalized_post_feed(db=db, session=session, current_user=user)
    cards = [(p.recipe.title, p.reason or "") for p in posts]
    matched = sum(1 for p in posts if p.reason != POPULAR)
    return cards, matched


def show(label, cards, matched, top):
    print(f"  {label:<8} {len(cards):>2} cards ({matched} personalised, "
          f"{len(cards) - matched} popular top-up)")
    for title, tag in cards[:top]:
        print(f"      - {title}  [{tag}]")


# ── Main ────────────────────────────────────────────────────────────────────

async def main():
    p = argparse.ArgumentParser(description="Dry-run: link prediction in For You (read-only).")
    p.add_argument("--user", help="Only this username")
    p.add_argument("--top", type=int, default=5, help="Titles to show per method (default 5)")
    args = p.parse_args()
    engine.echo = False

    history, ingredients, _, _, _, names, _, _ = await load_data()
    for uid in names:
        history.setdefault(uid, set())

    totals = {"current": [], "CN": [], "AA": []}
    personal = {"current": [], "CN": [], "AA": []}
    mismatched_users = []

    async with SessionLocal() as db:
        stmt = select(User).order_by(User.id)
        if args.user:
            stmt = stmt.where(User.username == args.user)
        users = (await db.execute(stmt)).scalars().all()

        print("Link prediction dry-run (read-only, nothing is written)")
        with driver.session(default_access_mode=READ_ACCESS) as session:
            for user in users:
                prefs = (await db.execute(
                    select(Profile.dietary_preferences).where(Profile.user_id == user.id)
                )).scalar_one_or_none() or []

                cy = get_link_prediction_scores(user.id, session)
                problems = check_match(cy, python_scores(user.id, history, ingredients))

                cur, cur_m = await current_feed(db, session, user)
                cn, cn_m, cn_f = await lp_feed(db, user, prefs, cy, "cn")
                aa, aa_m, aa_f = await lp_feed(db, user, prefs, cy, "aa")

                print(f"\n{user.username} (id {user.id}) {prefs if prefs else ''}")
                print(f"  history {len(history[user.id])} recipes | Cypher scored {len(cy)} | "
                      f"check vs offline: {'MATCH' if not problems else f'{len(problems)} PROBLEM(S)'}")
                for pr in problems[:5]:
                    print(f"      ! {pr}")
                print(f"  CN funnel: scored {cn_f[0]} -> in Postgres {cn_f[1]} -> "
                      f"after diet {cn_f[2]} -> cards {cn_f[3]}")
                show("current", cur, cur_m, args.top)
                show("CN", cn, cn_m, args.top)
                show("AA", aa, aa_m, args.top)

                if problems:
                    mismatched_users.append(user.username)
                for k, (c, m) in {"current": (cur, cur_m), "CN": (cn, cn_m), "AA": (aa, aa_m)}.items():
                    totals[k].append(len(c))
                    personal[k].append(m)

    driver.close()
    await engine.dispose()

    print("\n== Summary ==")
    print(f"Users: {len(users)}")
    print(f"Cypher vs offline check: "
          f"{'all MATCH' if not mismatched_users else 'PROBLEMS for ' + ', '.join(mismatched_users)}")
    for k in totals:
        if totals[k]:
            print(f"  {k:<8} avg cards {statistics.fmean(totals[k]):.1f}, "
                  f"avg personalised {statistics.fmean(personal[k]):.1f}, "
                  f"min personalised {min(personal[k])}, "
                  f"users with under {MIN_FOR_YOU_CARDS} personalised: "
                  f"{sum(1 for x in personal[k] if x < MIN_FOR_YOU_CARDS)}")
    print("Read only: nothing was written.")


if __name__ == "__main__":
    asyncio.run(main())
