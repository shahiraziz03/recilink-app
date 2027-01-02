"""
Offline evaluation of ingredient recommendation (FYP Objective 3).

Hold-out test on the real recipe data: for every recipe with at least 4
canonical ingredients, hide ~30% of them (at least 1), give the rest to a
recommender, and check whether the hidden ones come back in the top K.
Co-occurrence counts are rebuilt without the test recipe each time, so a
recipe never "sees" its own answer (leave-one-recipe-out).

Methods compared:
  popularity   - most common ingredients overall (baseline)
  cooccurrence - sum of CO_OCCURS counts with the given ingredients
                 (what /recommendations/grocery does)
  jaccard      - co-occurrence normalised by Jaccard: |A∩B| / |A∪B|

Metrics: Precision@K, Recall@K, NDCG@K, HitRate@K for K = 5 and 10.

Read-only: reads recipes from Postgres and the ingredient mapping from Neo4j.
Usage (from backend/):  python -m scripts.evaluate_ingredient_recs
"""
import asyncio
import math
import random
from collections import Counter, defaultdict
from itertools import combinations

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import user as _user, social as _social, post as _post  # noqa: F401  (register mappers)
from app.models.recipe import Recipe
from app.services import canonical_ingredients

SEED = 42
HIDE_SHARE = 0.3
MIN_INGREDIENTS = 4
KS = (5, 10)


async def load_recipes() -> list[list[str]]:
    await canonical_ingredients.load_names()
    async with SessionLocal() as s:
        rows = (await s.execute(select(Recipe.id, Recipe.ingredients))).all()
    out = []
    for _, ings in rows:
        canon = canonical_ingredients.recipe_ingredients(ings or [])
        if len(canon) >= MIN_INGREDIENTS:
            out.append(canon)
    return out


def metrics(ranked: list[str], hidden: set[str], k: int) -> tuple[float, float, float, float]:
    top = ranked[:k]
    hits = [1 if x in hidden else 0 for x in top]
    n_hit = sum(hits)
    precision = n_hit / k
    recall = n_hit / len(hidden)
    dcg = sum(h / math.log2(i + 2) for i, h in enumerate(hits))
    idcg = sum(1 / math.log2(i + 2) for i in range(min(len(hidden), k)))
    return precision, recall, dcg / idcg, 1.0 if n_hit else 0.0


def main():
    recipes = asyncio.run(load_recipes())
    rng = random.Random(SEED)

    # Global counts; each test subtracts its own recipe.
    df = Counter()
    co = defaultdict(Counter)
    for r in recipes:
        df.update(r)
        for a, b in combinations(r, 2):
            co[a][b] += 1
            co[b][a] += 1

    totals = {m: {k: [0.0, 0.0, 0.0, 0.0] for k in KS} for m in ("popularity", "cooccurrence", "jaccard")}
    n = 0
    for r in recipes:
        items = list(r)
        rng.shuffle(items)
        n_hide = max(1, round(len(items) * HIDE_SHARE))
        hidden, given = set(items[:n_hide]), items[n_hide:]

        # leave this recipe out of the statistics
        rset = set(r)
        def df_(x): return df[x] - (1 if x in rset else 0)
        def co_(a, b): return co[a][b] - (1 if a in rset and b in rset else 0)

        candidates = {x for g in given for x in co[g] if co_(g, x) > 0} - set(given)
        pop_rank = sorted((x for x in df if x not in given and df_(x) > 0), key=lambda x: -df_(x))
        co_score = {x: sum(co_(g, x) for g in given) for x in candidates}
        jac_score = {
            x: sum(co_(g, x) / (df_(g) + df_(x) - co_(g, x)) for g in given if df_(g) + df_(x) - co_(g, x) > 0)
            for x in candidates
        }
        ranked = {
            "popularity": pop_rank,
            "cooccurrence": sorted(candidates, key=lambda x: -co_score[x]),
            "jaccard": sorted(candidates, key=lambda x: -jac_score[x]),
        }
        for m, lst in ranked.items():
            for k in KS:
                for i, v in enumerate(metrics(lst, hidden, k)):
                    totals[m][k][i] += v
        n += 1

    print(f"Recipes evaluated: {n} (>= {MIN_INGREDIENTS} canonical ingredients, {int(HIDE_SHARE*100)}% hidden, seed {SEED})")
    print(f"{'method':<14}{'K':>3}{'P@K':>8}{'R@K':>8}{'NDCG@K':>9}{'Hit@K':>8}")
    for m, per_k in totals.items():
        for k, (p, r, nd, h) in per_k.items():
            print(f"{m:<14}{k:>3}{p/n:>8.3f}{r/n:>8.3f}{nd/n:>9.3f}{h/n:>8.3f}")


if __name__ == "__main__":
    main()
