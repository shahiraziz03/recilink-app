"""
Offline comparison of recommendation methods. Read-only: Postgres SELECTs only.

Data: each user's saved recipes plus the recipes of posts they liked.
Test: hide 20% of every user's recipes, rank the rest of the catalogue from what
is left, then check how well the hidden ones come back. Repeated many times
with a fixed seed and averaged.

Methods
  Random              baseline
  Popular             most saved/liked recipes
  Common Neighbours   similar users = number of shared recipes
  Jaccard             shared recipes / all recipes of both users
  Adamic-Adar         shared recipes, rare ones weigh more
  Ingredient Jaccard  recipes with ingredients like the user's recipes

For the three link prediction methods, a recipe's score is the sum of the
similarity of every other user who has it.

Usage (from the backend folder):
  python -m scripts.evaluate_recommenders
"""

import os
import sys
import math
import random
import asyncio
import argparse
import statistics
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.db.session import SessionLocal, engine
from app.core.config import settings
from app.db.neo4j import normalize_title
from app.models.user import User
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import SavedRecipe, PostLike


# ── Metrics ─────────────────────────────────────────────────────────────────

def precision_at_k(ranked, relevant, k):
    return sum(1 for item in ranked[:k] if item in relevant) / k


def recall_at_k(ranked, relevant, k):
    return sum(1 for item in ranked[:k] if item in relevant) / len(relevant)


def ndcg_at_k(ranked, relevant, k):
    dcg = sum(1 / math.log2(pos + 2) for pos, item in enumerate(ranked[:k]) if item in relevant)
    ideal = sum(1 / math.log2(pos + 2) for pos in range(min(len(relevant), k)))
    return dcg / ideal


# ── Methods ─────────────────────────────────────────────────────────────────

def common_neighbours(a, b, degree):
    return len(a & b)


def jaccard(a, b, degree):
    union = a | b
    return len(a & b) / len(union) if union else 0.0


def adamic_adar(a, b, degree):
    # A shared recipe has at least these two users, so log(degree) is above 0
    return sum(1 / math.log(degree[item]) for item in a & b)


def user_based(similarity):
    def score(user, train, degree, items, ingredients):
        scores = dict.fromkeys(items, 0.0)
        for other, theirs in train.items():
            if other == user:
                continue
            weight = similarity(train[user], theirs, degree)
            if weight:
                for item in theirs:
                    scores[item] += weight
        return scores
    return score


def popular(user, train, degree, items, ingredients):
    return {item: degree.get(item, 0) for item in items}


def ingredient_jaccard(user, train, degree, items, ingredients):
    mine = [ingredients[j] for j in train[user]]
    scores = {}
    for item in items:
        a = ingredients[item]
        sims = [len(a & b) / len(a | b) for b in mine if a | b]
        scores[item] = sum(sims) / len(sims) if sims else 0.0
    return scores


def random_scores(user, train, degree, items, ingredients):
    return dict.fromkeys(items, 0.0)  # all tied, so the shuffle decides


METHODS = [
    ("Random", random_scores),
    ("Popular", popular),
    ("Common Neighbours", user_based(common_neighbours)),
    ("Jaccard", user_based(jaccard)),
    ("Adamic-Adar", user_based(adamic_adar)),
    ("Ingredient Jaccard", ingredient_jaccard),
]


# ── Experiment ──────────────────────────────────────────────────────────────

def evaluate(history, ingredients, ks, splits, seed, min_items):
    """history: {user: set(items)}, ingredients: {item: set(names)}."""
    items = sorted(ingredients)
    eligible = sorted(u for u, h in history.items() if len(h) >= min_items)
    results = {name: {k: [] for k in ks} for name, _ in METHODS}

    for split in range(splits):
        rng = random.Random(seed + split)
        train = {u: set(h) for u, h in history.items()}
        hidden = {}
        for user in eligible:
            mine = sorted(history[user])
            held = set(rng.sample(mine, max(1, round(len(mine) * 0.2))))
            hidden[user] = held
            train[user] -= held

        degree = {}
        for mine in train.values():
            for item in mine:
                degree[item] = degree.get(item, 0) + 1

        # One tie-break order per user, shared by all methods
        tie = {u: {item: rng.random() for item in items} for u in eligible}

        for name, method in METHODS:
            per_k = {k: [] for k in ks}
            for user in eligible:
                scores = method(user, train, degree, items, ingredients)
                ranked = sorted(
                    (i for i in items if i not in train[user]),
                    key=lambda i: (-scores[i], tie[user][i]),
                )
                for k in ks:
                    per_k[k].append((
                        precision_at_k(ranked, hidden[user], k),
                        recall_at_k(ranked, hidden[user], k),
                        ndcg_at_k(ranked, hidden[user], k),
                    ))
            for k in ks:
                results[name][k].append(tuple(statistics.fmean(c) for c in zip(*per_k[k])))
    return eligible, results


async def load_data():
    async with SessionLocal() as db:
        recipes = (await db.execute(select(Recipe.id, Recipe.title, Recipe.ingredients))).all()
        saved = (await db.execute(select(SavedRecipe.user_id, SavedRecipe.recipe_id))).all()
        liked = (await db.execute(
            select(PostLike.user_id, Post.recipe_id).join(Post, PostLike.post_id == Post.id)
        )).all()
        names = dict((await db.execute(select(User.id, User.username))).all())
    await engine.dispose()

    # Recipes with the same title count as one dish, as in the graph
    key = {rid: normalize_title(title) for rid, title, _ in recipes}
    ingredients = {}
    for rid, _, ings in recipes:
        ingredients.setdefault(key[rid], set()).update(
            str(i).strip().lower() for i in (ings or []) if str(i).strip()
        )
    history = {}
    for uid, rid in list(saved) + list(liked):
        history.setdefault(uid, set()).add(key[rid])
    return history, ingredients, names, len(saved), len(liked)


async def main():
    p = argparse.ArgumentParser(description="Compare recommendation methods (read-only).")
    p.add_argument("--splits", type=int, default=50, help="Number of random hide/test rounds")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--min-items", type=int, default=5, help="Skip users with fewer recipes")
    p.add_argument("--k", type=int, nargs="+", default=[5, 10])
    args = p.parse_args()
    engine.echo = False

    print(f"Database: {settings.POSTGRES_DB} on {settings.POSTGRES_SERVER}:{settings.POSTGRES_PORT}")
    history, ingredients, names, n_saved, n_liked = await load_data()
    eligible, results = evaluate(
        history, ingredients, args.k, args.splits, args.seed, args.min_items)
    if not eligible:
        print(f"No user has {args.min_items} or more recipes. Nothing to test.")
        return

    pairs = sum(len(h) for h in history.values())
    print(f"Dishes: {len(ingredients)}")
    print(f"Saves: {n_saved}, post likes: {n_liked}, unique user-dish links: {pairs}")
    print(f"Users tested ({len(eligible)}): {', '.join(names.get(u, str(u)) for u in eligible)}")
    print(f"Rounds: {args.splits}, seed: {args.seed}, hidden per user: 20%")

    for k in args.k:
        print(f"\nK = {k}")
        print(f"  {'Method':<20}{'Precision':>10}{'Recall':>10}{'NDCG':>10}{'NDCG sd':>10}")
        for name, _ in METHODS:
            rows = results[name][k]
            precision, recall, ndcg = (statistics.fmean(c) for c in zip(*rows))
            spread = statistics.pstdev(r[2] for r in rows)
            print(f"  {name:<20}{precision:>10.3f}{recall:>10.3f}{ndcg:>10.3f}{spread:>10.3f}")

    print("\nHigher is better. NDCG sd shows how much NDCG changes between rounds.")
    print("Preliminary: measured offline on the data above, not with real users.")
    print("Read only: nothing was written.")


if __name__ == "__main__":
    asyncio.run(main())
