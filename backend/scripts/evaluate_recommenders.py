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
  AA + popular        Adamic-Adar first, then popular recipes
  AA + follows        same, plus the follow boost
  AA + cuisine        same, plus the cuisine boost
  AA + food           same, plus the food match (core/food_match.py)
  AA + both boosts    follows and cuisine, the live mix before the food match
  Without trust       everything, but link prediction always counts fully
  For You (live mix)  everything, as in posts.build_for_you_ranking

For the three link prediction methods, a recipe's score is the sum of the
similarity of every other user who has it.

The For You rows use the live weights. They leave out the diet filter and the
"not my own post" rule, so every method picks from the same recipes. Popular
means saves plus likes here (the live top-up counts post likes only).

The second part is about people instead of accuracy. A new user saves 3 recipes
of one type (drinks, noodles, ...). How many of the first 12 cards are of that
type, and how many cards do two users with a different type have in common?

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
from itertools import combinations
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.db.session import SessionLocal, engine
from app.core.config import settings
from app.core.food_match import FOOD_TYPES, food_match, food_profile
from app.services import canonical_ingredients
from app.db.neo4j import normalize_title
from app.models.user import User
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import SavedRecipe, PostLike, Follow
from app.routers.posts import (
    FOOD_MATCH_MIN, FOR_YOU_CUISINE_BONUS, FOR_YOU_FOLLOW_WEIGHT, FOR_YOU_FOOD_WEIGHT, FOR_YOU_TRUST,
)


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


def for_you(follows, cuisines, foods, use_follows=True, use_cuisine=True, use_food=True,
            use_trust=True):
    """
    The live For You mix. follows: {user: set(users)}, cuisines: {item: str},
    foods: {item: food_profile}.
    Same steps as build_for_you_ranking in app/routers/posts.py.
    """
    aa_scores = user_based(adamic_adar)
    cn_scores = user_based(common_neighbours)

    def score(user, train, degree, items, ingredients):
        mine = train[user]
        candidates = [i for i in items if i not in mine]
        aa = aa_scores(user, train, degree, items, ingredients)
        cn = cn_scores(user, train, degree, items, ingredients)

        followed = dict.fromkeys(items, 0)
        if use_follows:
            for other in follows.get(user, ()):
                for item in train.get(other, ()):
                    followed[item] += 1

        bonus = {}
        if use_cuisine:
            counts = {}
            for item in mine:
                if cuisines.get(item):
                    counts[cuisines[item]] = counts.get(cuisines[item], 0) + 1
            top = sorted(counts, key=lambda c: (-counts[c], c))[:3]
            bonus = dict(zip(top, FOR_YOU_CUISINE_BONUS))

        max_aa = max((aa[i] for i in candidates), default=0) or 1.0
        max_f = max((followed[i] for i in candidates), default=0) or 1

        trust = len(mine) / (len(mine) + FOR_YOU_TRUST) if use_trust and mine else 1.0

        # Personalised recipes (1, ...) always come before popular ones (0, ...)
        keys = {}
        for item in candidates:
            base = trust * aa[item] / max_aa + FOR_YOU_FOLLOW_WEIGHT * followed[item] / max_f
            match = max((food_match(foods[item], foods[j]) for j in mine), default=0.0) if use_food else 0.0
            if base > 0 or match >= FOOD_MATCH_MIN:
                base += FOR_YOU_FOOD_WEIGHT * match + bonus.get(cuisines.get(item), 0.0)
                keys[item] = (1, round(base, 4), cn[item])
            else:
                keys[item] = (0, degree.get(item, 0), 0)
        place = {key: n for n, key in enumerate(sorted(set(keys.values())))}
        return {item: place[key] for item, key in keys.items()}
    return score


LIVE = "For You (live mix)"

METHODS = [
    ("Random", random_scores),
    ("Popular", popular),
    ("Common Neighbours", user_based(common_neighbours)),
    ("Jaccard", user_based(jaccard)),
    ("Adamic-Adar", user_based(adamic_adar)),
    ("Ingredient Jaccard", ingredient_jaccard),
]


def for_you_methods(follows, cuisines, foods):
    return [
        ("AA + popular", for_you(follows, cuisines, foods, False, False, False, False)),
        ("AA + follows", for_you(follows, cuisines, foods, True, False, False, False)),
        ("AA + cuisine", for_you(follows, cuisines, foods, False, True, False, False)),
        ("AA + food", for_you(follows, cuisines, foods, False, False, True, False)),
        ("AA + both boosts", for_you(follows, cuisines, foods, True, True, False, False)),
        ("Without trust", for_you(follows, cuisines, foods, True, True, True, False)),
        (LIVE, for_you(follows, cuisines, foods)),
    ]


# ── Experiment ──────────────────────────────────────────────────────────────

def evaluate(methods, history, ingredients, ks, splits, seed, min_items):
    """history: {user: set(items)}, ingredients: {item: set(names)}."""
    items = sorted(ingredients)
    eligible = sorted(u for u, h in history.items() if len(h) >= min_items)
    results = {name: {k: [] for k in ks} for name, _ in methods}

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

        for name, method in methods:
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


def different_people(methods, history, ingredients, foods, seed, rounds=10, saves=3, cards=12):
    """
    {method: (cards of the user's own type in the first 5, in all cards, cards
    that two users have in common)}.
    Each round makes one new user per type of dish, who saves a few of them.
    """
    items = sorted(ingredients)
    by_type = {t: [i for i in items if t in foods[i][1]] for t in sorted(FOOD_TYPES)}
    by_type = {t: found for t, found in by_type.items() if len(found) >= saves + 5}
    rng = random.Random(seed)
    top, own, common = ({name: [] for name, _ in methods} for _ in range(3))
    for _ in range(rounds):
        shown = {name: {} for name, _ in methods}
        for kind, found in by_type.items():
            new = -1
            train = {**history, new: set(rng.sample(found, saves))}
            degree = {}
            for mine in train.values():
                for item in mine:
                    degree[item] = degree.get(item, 0) + 1
            tie = {item: rng.random() for item in items}
            for name, method in methods:
                scores = method(new, train, degree, items, ingredients)
                first = sorted((i for i in items if i not in train[new]),
                               key=lambda i: (-scores[i], tie[i]))[:cards]
                shown[name][kind] = set(first)
                top[name].append(sum(kind in foods[i][1] for i in first[:5]))
                own[name].append(sum(kind in foods[i][1] for i in first))
        for name in shown:
            common[name] += [len(a & b) for a, b in combinations(shown[name].values(), 2)]
    return list(by_type), {name: [statistics.fmean(x[name]) for x in (top, own, common)]
                           for name, _ in methods}


async def load_data():
    await canonical_ingredients.load_names()
    async with SessionLocal() as db:
        recipes = (await db.execute(select(
            Recipe.id, Recipe.title, Recipe.ingredients, Recipe.cuisine, Recipe.tags
        ).order_by(Recipe.id))).all()
        saved = (await db.execute(select(SavedRecipe.user_id, SavedRecipe.recipe_id))).all()
        liked = (await db.execute(
            select(PostLike.user_id, Post.recipe_id).join(Post, PostLike.post_id == Post.id)
        )).all()
        follow_rows = (await db.execute(select(Follow.follower_id, Follow.following_id))).all()
        names = dict((await db.execute(select(User.id, User.username))).all())
    await engine.dispose()

    # Recipes with the same title count as one dish, as in the graph
    key = {rid: normalize_title(title) for rid, title, *_ in recipes}
    ingredients, cuisines, foods = {}, {}, {}
    for rid, title, ings, cuisine, tags in recipes:
        foods.setdefault(key[rid], food_profile(title, canonical_ingredients.recipe_ingredients(ings, staples=()), tags))
        if cuisine and cuisine.strip():
            cuisines.setdefault(key[rid], cuisine.strip().lower())
        ingredients.setdefault(key[rid], set()).update(canonical_ingredients.recipe_ingredients(ings, staples=()))
    history = {}
    for uid, rid in list(saved) + list(liked):
        history.setdefault(uid, set()).add(key[rid])
    follows = {}
    for me, other in follow_rows:
        if me != other:
            follows.setdefault(me, set()).add(other)
    return history, ingredients, cuisines, foods, follows, names, len(saved), len(liked)


async def main():
    p = argparse.ArgumentParser(description="Compare recommendation methods (read-only).")
    p.add_argument("--splits", type=int, default=50, help="Number of random hide/test rounds")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--min-items", type=int, default=5, help="Skip users with fewer recipes")
    p.add_argument("--k", type=int, nargs="+", default=[5, 10])
    args = p.parse_args()
    engine.echo = False

    print(f"Database: {settings.POSTGRES_DB} on {settings.POSTGRES_SERVER}:{settings.POSTGRES_PORT}")
    history, ingredients, cuisines, foods, follows, names, n_saved, n_liked = await load_data()
    methods = METHODS + for_you_methods(follows, cuisines, foods)
    eligible, results = evaluate(
        methods, history, ingredients, args.k, args.splits, args.seed, args.min_items)
    if not eligible:
        print(f"No user has {args.min_items} or more recipes. Nothing to test.")
        return

    pairs = sum(len(h) for h in history.values())
    print(f"Dishes: {len(ingredients)}")
    print(f"Saves: {n_saved}, post likes: {n_liked}, unique user-dish links: {pairs}")
    print(f"Follows: {sum(len(f) for f in follows.values())}, dishes with a cuisine: {len(cuisines)}")
    print(f"Users tested ({len(eligible)}): {', '.join(names.get(u, str(u)) for u in eligible)}")
    print(f"Rounds: {args.splits}, seed: {args.seed}, hidden per user: 20%")

    for k in args.k:
        print(f"\nK = {k}")
        print(f"  {'Method':<20}{'Precision':>10}{'Recall':>10}{'NDCG':>10}{'NDCG sd':>10}")
        for name, _ in methods:
            rows = results[name][k]
            precision, recall, ndcg = (statistics.fmean(c) for c in zip(*rows))
            spread = statistics.pstdev(r[2] for r in rows)
            print(f"  {name:<20}{precision:>10.3f}{recall:>10.3f}{ndcg:>10.3f}{spread:>10.3f}")

        # Same hidden recipes in each round, so compare round by round
        print(f"\n  {LIVE} against, by NDCG:")
        live = [r[2] for r in results[LIVE][k]]
        for name in ("Popular", "Adamic-Adar", "AA + popular", "AA + both boosts", "Without trust"):
            diff = [a - b[2] for a, b in zip(live, results[name][k])]
            better, worse = sum(d > 1e-9 for d in diff), sum(d < -1e-9 for d in diff)
            print(f"  {name:<20}{statistics.fmean(diff):>+10.3f}   better in {better}, "
                  f"worse in {worse}, same in {len(diff) - better - worse} of {len(diff)} rounds")

    kinds, people = different_people(methods, history, ingredients, foods, args.seed)
    print(f"\nNew users who save 3 recipes of one type ({', '.join(kinds)}), first 12 cards")
    print(f"  {'Method':<20}{'Own type':>10}{'In the first 5':>16}{'In common':>11}")
    for name, _ in methods:
        print(f"  {name:<20}{people[name][1]:>10.1f}{people[name][0]:>16.1f}{people[name][2]:>11.1f}")
    print("Own type: higher is better. In common with another type of user: lower is more personal.")

    print("\nPrecision, recall and NDCG: higher is better. NDCG sd shows how much NDCG changes between rounds.")
    print("Preliminary: measured offline on the data above, not with real users.")
    print("Read only: nothing was written.")


if __name__ == "__main__":
    asyncio.run(main())
