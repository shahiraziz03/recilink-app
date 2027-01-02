"""
Checks the recommendations by hand. Read-only: it reads PostgreSQL and asks the
app's own functions for their answer. It changes nothing.

"By hand" here means: the plain formula on the plain data in PostgreSQL, without
the graph and without the app's own calculation. Then both answers are compared.

Usage (from the backend folder):
  python -m scripts.check_algorithms              the checks, and one user step by step
  python -m scripts.check_algorithms testuser3    choose the user
"""
import asyncio
import math
import os
import random
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from sqlalchemy import select

from app.core.food_match import SIMILAR_MIN, TYPE_NAMES, food_profile
from app.core.ingredient_names import BASICS, basic_name, ingredient_name
from app.db.session import SessionLocal, engine
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import Follow, PostLike, SavedRecipe
from app.models.user import Profile, User
from app.routers.posts import (
    FOOD_MATCH_MIN, FOR_YOU_CUISINE_BONUS, FOR_YOU_FOLLOW_WEIGHT, FOR_YOU_FOOD_WEIGHT, FOR_YOU_TRUST, POPULAR,
    build_for_you_ranking,
)
from app.routers.recipes import IngredientMatchRequest, match_recipes, passes_dietary_filter
from app.routers.recommendations import IngredientsInput, RecommendInput, recommend_recipes, suggest_groceries
from app.services import canonical_ingredients

engine.echo = False


def names_of(recipe):
    """What the dish has in the graph: one clean name per ingredient, also for a
    whole line like "2 cawan santan". A line that cannot be read stays as it is."""
    names = [canonical_ingredients.recipe_ingredient(i) or ingredient_name(i) for i in recipe.ingredients or []]
    return list(dict.fromkeys(n for n in names if n))


def small(title):
    return " ".join(title.lower().split())


def jaccard(a, b):
    return len(a & b) / len(a | b) if a | b else 0


# ---- For You ----------------------------------------------------------------

async def load_social(db, recipes):
    has, ids = defaultdict(set), defaultdict(set)  # user: recipe titles / recipe ids
    saves = (await db.execute(select(SavedRecipe.user_id, SavedRecipe.recipe_id))).all()
    likes = (await db.execute(select(PostLike.user_id, Post.recipe_id).join(Post, Post.id == PostLike.post_id))).all()
    for user_id, recipe_id in list(saves) + list(likes):
        has[user_id].add(recipes[recipe_id].title)
        ids[user_id].add(recipe_id)
    follows = defaultdict(set)
    for a, b in (await db.execute(select(Follow.follower_id, Follow.following_id))).all():
        follows[a].add(b)
    posted_by = defaultdict(set)
    for recipe_id, user_id in (await db.execute(select(Post.recipe_id, Post.posted_by_id))).all():
        posted_by[recipe_id].add(user_id)
    diets = {u: d or [] for u, d in (await db.execute(select(Profile.user_id, Profile.dietary_preferences))).all()}
    food = {r.id: food_profile(r.title, canonical_ingredients.recipe_ingredients(r.ingredients, staples=()), r.tags) for r in recipes.values()}
    return recipes, has, ids, follows, posted_by, diets, food


def for_you_by_hand(me, recipes, has, ids, follows, posted_by, diets, food):
    mine = has[me]
    degree = Counter(t for titles in has.values() for t in titles)
    similar = {}  # other user: (shared recipes, Adamic-Adar)
    for other, titles in has.items():
        shared = mine & titles
        if other != me and shared:
            similar[other] = (sorted(shared), sum(1 / math.log(degree[t]) for t in shared))

    aa, followed = defaultdict(float), Counter()
    for other, (_, weight) in similar.items():
        for t in has[other] - mine:
            aa[t.lower()] += weight
    for other in follows[me] - {me}:
        followed.update({t.lower() for t in has[other] - mine})

    allowed = [r for r in recipes.values() if r.id not in ids[me] and posted_by[r.id] - {me}
               and passes_dietary_filter(r.ingredients or [], diets.get(me, []))]
    top_aa = max((aa.get(r.title.lower(), 0) for r in allowed), default=0) or 1
    top_n = max((followed.get(r.title.lower(), 0) for r in allowed), default=0) or 1

    cuisine = {small(r.title): (r.cuisine or "").strip().lower() for r in sorted(recipes.values(), key=lambda r: r.id)}
    count = Counter(cuisine.get(small(t)) for t in mine if cuisine.get(small(t)))
    best = [c for c, _ in sorted(count.items(), key=lambda x: (-x[1], x[0]))[:3]]
    bonus = dict(zip(best, FOR_YOU_CUISINE_BONUS))

    saves = len(ids[me])
    trust = saves / (saves + FOR_YOU_TRUST) if saves else 0  # few saves: too early to know who is alike
    scores = {}
    for r in allowed:
        t, (names, types) = r.title.lower(), food[r.id]
        alike = {recipes[i].title: (jaccard(names, food[i][0]) + jaccard(types, food[i][1])) / 2 for i in ids[me]}
        match = max(alike.values(), default=0)
        nearest = [i for i in ids[me] if alike[recipes[i].title] == match]
        if not (aa.get(t, 0) or followed.get(t, 0) or match >= FOOD_MATCH_MIN):
            continue
        people = FOR_YOU_FOLLOW_WEIGHT * followed.get(t, 0) / top_n
        taste = aa.get(t, 0) / top_aa
        extra = bonus.get((r.cuisine or "").strip().lower(), 0)
        scores[r.id] = dict(total=trust * taste + FOR_YOU_FOOD_WEIGHT * match + people + extra, taste=taste, trust=trust, people=people,
                            extra=extra, aa=aa.get(t, 0), top_aa=top_aa, n=followed.get(t, 0), top_n=top_n, match=match,
                            closest={n for n, m in alike.items() if m == match},
                            similar={recipes[i].title for i in nearest if jaccard(names, food[i][0]) >= SIMILAR_MIN},
                            same_type={TYPE_NAMES[t] for i in nearest for t in types & food[i][1]},
                            cooks=sum(r.title in has[o] for o in similar))
    return scores, similar, degree, bonus


def label_is_true(label, h):
    """Does the reason on the card fit the data?"""
    if label.startswith("Similar to "):  # really the same ingredients
        return label[len("Similar to "):] in h["similar"] and h["match"] >= FOOD_MATCH_MIN
    if label.startswith("Because you like "):  # one of the user's recipes is the same type of dish
        return label[len("Because you like "):] in h["same_type"] and h["match"] >= FOOD_MATCH_MIN
    number = int((re.search(r"\d+", label) or ["1"])[0])
    return number == (h["n"] if label.endswith("you follow") else h["cooks"])


async def check_for_you(db, users, social):
    print("\n4. FOR YOU, every user")
    recipes, has = social[0], social[1]
    wrong, results, labels = 0, {}, Counter()
    for u in users:
        hand = for_you_by_hand(u.id, *social)[0]
        live = [(p.recipe_id, s, why) for p, why, s in await build_for_you_ranking(db, None, u) if why != POPULAR]
        results[u.id] = live
        problems = [recipes[i].title for i in set(hand) ^ {i for i, _, _ in live}]
        problems += [recipes[i].title for i, s, _ in live if i in hand and abs(hand[i]["total"] - s) > 0.001]
        in_order = [s for _, s, _ in live] == sorted((s for _, s, _ in live), reverse=True)
        labels.update(label_is_true(why, hand[i]) for i, _, why in live if i in hand)
        wrong += bool(problems) or not in_order
        print(f"   {u.username:16} saved or liked {len(has[u.id]):3}   personal cards {len(live):3}   "
              + ("same" if in_order and not problems else f"DIFFERENT, for example {problems[:3]}"))
    print(f"   RESULT: {len(users)} users, {wrong} different")
    print(f"   RESULT: {sum(labels.values())} card labels, {labels[False]} not true")
    return results


def show_for_you(user, users, social, live):
    recipes, has = social[0], social[1]
    names = {u.id: u.username for u in users}
    hand, similar, degree, bonus = for_you_by_hand(user.id, *social)
    print(f"\n6. FOR YOU STEP BY STEP, user {user.username}")
    print(f"   Saved or liked: {', '.join(sorted(has[user.id], key=str.lower)) or 'nothing yet'}")
    print(f"   Favourite cuisines: {', '.join(f'{c} +{b}' for c, b in bonus.items()) or 'none yet'}")
    order = sorted(similar.items(), key=lambda x: -x[1][1])
    for k, (other, (shared, weight)) in enumerate(order):
        print(f"   Same recipes as {names.get(other, other)}: {len(shared)}, similarity {weight:.4f}")
        for t in shared if k == 0 else []:  # the first one in full, to add up by hand
            print(f"      {t}: {degree[t]} users have it, 1/ln({degree[t]}) = {1 / math.log(degree[t]):.4f}")
    for i, app_score, label in live[:5]:
        h, title = hand.get(i), recipes[i].title
        if not h:
            print(f"   {title}: app {app_score}, by hand nothing")
            continue
        who = [f"{names.get(o, o)} {w:.4f}" for o, (_, w) in order if title in has[o]]
        print(f"   {title}: by hand {h['total']:.4f}, app {app_score:.4f}   card says: {label}")
        print(f"      similar users who have it: {', '.join(who) or 'none'}")
        print(f"      {h['aa']:.4f} / {h['top_aa']:.4f} = {h['taste']:.4f} x trust {h['trust']:.4f}   + food {FOR_YOU_FOOD_WEIGHT:g} x {h['match']:.4f} ({min(h['closest'], default='nothing')})   + follows 0.3 x {h['n']}/{h['top_n']} = {h['people']:.4f}   + cuisine {h['extra']}")


# ---- Ingredients ------------------------------------------------------------

async def check_recommendations(db, dishes, names):
    print("\n1. RECOMMENDATIONS PAGE, random ingredients")
    wrong = 0
    for _ in range(40):
        picked = random.sample(names, random.randint(1, 8))
        mine = {ingredient_name(i) for i in picked}
        app = await recommend_recipes(RecommendInput(ingredients=picked), db)
        found = {t: d for t, d in dishes.items() if d & mine}
        best = sorted(found, key=lambda t: (-jaccard(found[t], mine), t))[:5]
        most = sorted(found, key=lambda t: (-len(found[t] & mine), t))[:10]
        got_best = [(r["recipe"], r["jaccard_score"]) for r in app["jaccard_scores"]]
        got_most = [(r["recipe"], r["matched_ingredients"]) for r in app["ingredient_matches"]]
        ok = ([round(jaccard(found[t], mine), 4) for t in best] == [round(jaccard(dishes.get(t, set()) or {0}, mine), 4) for t, _ in got_best]
              and all(abs(jaccard(dishes[t], mine) - s) <= 0.0051 for t, s in got_best)
              and [(t, len(found[t] & mine)) for t in most] == got_most)
        if not ok:
            wrong += 1
            print(f"   DIFFERENT for {picked}\n      by hand {best}\n      app     {[t for t, _ in got_best]}")
    print(f"   RESULT: 40 searches, {wrong} different")


async def check_pantry(db, recipes, names):
    print("\n2. GROCERY PAGE, recipes with what you have, random pantries")
    need = {r.id: {basic_name(i) for i in canonical_ingredients.recipe_ingredients(r.ingredients, staples=BASICS)} for r in recipes.values()}
    wrong = 0
    for _ in range(100):
        picked = random.sample(names, random.randint(1, 15))
        home = {basic_name(i) for i in picked if ingredient_name(i) not in BASICS}
        app = await match_recipes(IngredientMatchRequest(ingredients=picked, all_matches=True), db, user=None)
        hand = sorted((bool(n - home), -jaccard(n, home)) for n in need.values() if n & home)[:12]
        wrong += hand != [(bool(need[m.id] - home), -jaccard(need[m.id], home)) for m in app]
    print(f"   RESULT: 100 pantries, {wrong} different")


async def check_suggestions(dishes, names):
    print("\n3. GROCERY PAGE, suggested ingredients, random lists")
    wrong = 0
    for _ in range(30):
        picked = random.sample(names, random.randint(1, 6))
        mine = {ingredient_name(i) for i in picked}
        together = Counter()
        for d in dishes.values():
            for i in d - mine - BASICS:
                together[i] += len(d & mine)
        hand = [n for _, n in together.most_common(5) if n]
        app = (await suggest_groceries(IngredientsInput(ingredients=picked)))["suggestions"]
        ok = [s["total_frequency"] for s in app] == hand and all(together[s["suggested_ingredient"]] == s["total_frequency"] for s in app)
        if not ok:
            wrong += 1
            print(f"   DIFFERENT for {picked}\n      by hand {together.most_common(5)}\n      app     {[(s['suggested_ingredient'], s['total_frequency']) for s in app]}")
    print(f"   RESULT: 30 lists, {wrong} different")


async def show_examples(db, dishes, recipes):
    print("\n5. NUMBERS FOR THE SHEET")
    for picked in (["egg", "rice"], ["chicken", "garlic", "ginger"]):
        mine = {ingredient_name(i) for i in picked}
        print(f"   Recommendations, {' + '.join(picked)}")
        for r in (await recommend_recipes(RecommendInput(ingredients=picked), db))["jaccard_scores"]:
            d = dishes[r["recipe"]]
            print(f"      {r['recipe']}: {len(d)} ingredients, {len(d & mine)} shared, "
                  f"{len(d & mine)}/({len(mine)}+{len(d)}-{len(d & mine)}) = {jaccard(d, mine):.4f}, app {r['jaccard_score']}")
    for picked in (["egg", "rice"], ["egg", "potato", "minced beef", "cheddar cheese"]):
        print(f"   Grocery page, {' + '.join(picked)} at home")
        for m in (await match_recipes(IngredientMatchRequest(ingredients=picked, all_matches=True), db, user=None))[:5]:
            total = m.have_count + m.missing_count
            print(f"      {m.title}: {total} ingredients without basics, {m.have_count} at home, "
                  f"{m.have_count}/({len(picked)}+{total}-{m.have_count}) = {m.have_count / (len(picked) + total - m.have_count):.4f}")
    lemak = dishes.get("nasi lemak")
    print(f"   Nasi lemak ingredients: {', '.join(sorted(lemak)) if lemak else 'not found'}")
    print("   Suggested with egg + rice: " + ", ".join(
        f"{s['suggested_ingredient']} {s['total_frequency']}" for s in (await suggest_groceries(IngredientsInput(ingredients=["egg", "rice"])))["suggestions"]))


async def main():
    random.seed(2027)
    who = sys.argv[1] if len(sys.argv) > 1 else "shahir03"
    await canonical_ingredients.load_names()
    async with SessionLocal() as db:
        recipes = {r.id: r for r in (await db.execute(select(Recipe))).scalars()}
        dishes = defaultdict(set)  # recipe title: its ingredients
        for r in recipes.values():
            dishes[small(r.title)] |= set(names_of(r))
        names = sorted(set().union(*dishes.values()))
        users = (await db.execute(select(User).order_by(User.id))).scalars().all()
        social = await load_social(db, recipes)
        print(f"{len(recipes)} recipes, {len(names)} ingredients, {len(users)} users")
        lines = [(i, canonical_ingredients.recipe_ingredient(i)) for r in recipes.values() for i in r.ingredients or []]
        print(f"{len(lines)} ingredient lines, {sum(ingredient_name(i) != n for i, n in lines)} shortened to a clean name")

        await check_recommendations(db, dishes, names)
        await check_pantry(db, recipes, names)
        await check_suggestions(dishes, names)
        live = await check_for_you(db, users, social)
        await show_examples(db, dishes, recipes)
        user = next((u for u in users if u.username == who), None)
        if user is None or not live[user.id]:
            print(f"\n{who} has no personal cards, so here is another user")
            user = next((u for u in users if live[u.id] and social[1][u.id]), None)
        if user:
            show_for_you(user, users, social, live[user.id])
    await engine.dispose()
    print("\nDone. Nothing was changed.")


if __name__ == "__main__":
    asyncio.run(main())
