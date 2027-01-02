from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from app.db.neo4j import normalize_title, get_personalized_recipe_scores
from app.core.ingredient_names import BASICS
from app.db.graph import read_graph, run_graph
from app.db.session import get_db
from app.models.recipe import Recipe
from app.models.social import SavedRecipe, Comment
from app.models.user import User
from app.core.security import get_current_user, get_optional_user_dep
from app.models.user import Profile
from app.core.ingredient_search import check_names, recipe_names, suggest_names
from app.routers.recipes import passes_dietary_filter, _match_candidates
from app.services.canonical_ingredients import exact_name, suggest_names as search_names
from app.services.similarity import rank_similar
from pydantic import BaseModel
from typing import List, Optional

router = APIRouter(prefix="/recommendations", tags=["Recommendations"])

# Request schema
class IngredientsInput(BaseModel):
    ingredients: List[str]


class RecommendInput(IngredientsInput):
    preferences: List[str] = []  # diets: halal, vegetarian, vegan


# The ingredients of every dish as clean names. A recipe from the web already has
# them; a whole line ("2 cawan santan") is linked to its clean name by
# scripts/normalize_ingredients.py. Every query below starts with this.
DISH_INGREDIENTS = """
        MATCH (c:DishConcept)-[:CONTAINS]->(i:Ingredient)
        OPTIONAL MATCH (i)-[:NORMALIZES_TO]->(clean:CanonicalIngredient)
        WITH c, collect(DISTINCT coalesce(clean.name, i.name)) AS names
"""


def _names(ingredients: List[str]) -> List[str]:
    return [n for n in dict.fromkeys(exact_name(i) for i in ingredients) if n]


async def _titles_within_diet(db: AsyncSession, prefs: List[str]) -> set:
    """Titles (normalised) whose recipes in PostgreSQL all fit the diets."""
    fits = {}
    for title, ingredients in (await db.execute(select(Recipe.title, Recipe.ingredients))).all():
        key = normalize_title(title)
        fits[key] = fits.get(key, True) and passes_dietary_filter(ingredients or [], prefs)
    return {title for title, ok in fits.items() if ok}


async def _cards(db: AsyncSession, titles: set) -> dict:
    """
    What a recipe card shows, by normalised title, so the app does not have to
    ask for every recipe. The newest recipe counts when a title is used twice.
    """
    def count(table):
        return (select(func.count(table.id)).where(table.recipe_id == Recipe.id)
                .correlate(Recipe).scalar_subquery())

    rows = await db.execute(
        select(Recipe.id, Recipe.title, Recipe.image_url, Recipe.cuisine, Recipe.difficulty,
               Recipe.prep_time, Recipe.cook_time,
               count(SavedRecipe).label("saves_count"), count(Comment).label("comments_count"))
        .order_by(Recipe.created_at.desc(), Recipe.id.desc())
    )
    cards = {}
    for row in rows.mappings():
        title = normalize_title(row["title"])
        if title in titles:
            cards.setdefault(title, dict(row))
    return cards


@router.get("/popular-ingredients")
async def get_popular_ingredients():
    """
    Returns the top 10 most common ingredients across the entire Neo4j graph,
    ranked by total co-occurrence frequency.
    Dynamically generated — gets smarter as more recipes are added.
    """
    query = DISH_INGREDIENTS + """
        UNWIND names AS ingredient
        WITH ingredient, sum(size(names) - 1) AS total_frequency
        RETURN ingredient, total_frequency
        ORDER BY total_frequency DESC, ingredient
        LIMIT 10
    """
    results = await read_graph(query)
    return {"popular_ingredients": [r["ingredient"] for r in results]}


@router.get("/ingredients/search")
async def search_ingredients(q: str = ""):
    """
    Names for the ingredient search box, the most used first. "shrimp" also
    finds "prawns", the name the recipes use, and "santan" finds "coconut milk".
    """
    return {"ingredients": search_names(q)}


@router.get("/ingredients/suggest")
async def suggest_ingredients(
    q: str = Query("", max_length=80),
    in_recipes: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user_dep),
):
    """
    Names for the ingredient boxes while the user types, with the number of
    recipes. Without a match: the names that were probably meant ("chiken").
    in_recipes: only names that recipes use, for boxes that search recipes.
    """
    return suggest_names(q, await recipe_names(db), current_user and current_user.id, in_recipes)


@router.post("/ingredients/check")
async def check_ingredients(
    data: IngredientsInput,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user_dep),
):
    """The same spelling check for a list of names, before a recipe is posted."""
    return {"checks": check_names(data.ingredients[:100], await recipe_names(db), current_user and current_user.id)}


@router.post("/recipes")
async def recommend_recipes(
    data: RecommendInput,
    db: AsyncSession = Depends(get_db),
):
    """
    Recommend recipes based on user's ingredients.
    Uses ingredient matching + Jaccard Similarity from Neo4j graph.
    Queries the central DishConcept instead of specific Recipe version nodes,
    allowing multiple versions of the same recipe title to share concepts.
    With preferences, recipes that break a diet are removed before the top 10
    and top 5 are picked, so the lists stay full (FR40).
    """
    prefs = [p.strip().lower() for p in data.preferences if p.strip()]
    # Normalize inputs
    normalized_inputs = _names(data.ingredients)

    # Step 1 — ingredient matching via central DishConcept
    match_query = DISH_INGREDIENTS + """
        WITH c, size([n IN names WHERE n IN $ingredients]) AS matched_ingredients,
             size(names) AS total_ingredients
        WHERE matched_ingredients > 0
        RETURN c.name AS recipe,
               c.difficulty AS difficulty,
               c.cuisine AS cuisine,
               matched_ingredients,
               total_ingredients
        ORDER BY matched_ingredients DESC, recipe
        LIMIT $limit
    """

    # Step 2 — Jaccard similarity via central DishConcept
    jaccard_query = DISH_INGREDIENTS + """
        WITH c, size(names) AS recipe_total,
             size([n IN names WHERE n IN $ingredients]) AS intersection
        WHERE intersection > 0
        WITH c, intersection, recipe_total,
             toFloat(intersection) / toFloat(recipe_total + $user_count - intersection) AS jaccard
        RETURN c.name AS recipe,
               c.difficulty AS difficulty,
               round(jaccard * 100) / 100 AS jaccard_score,
               intersection AS matched_ingredients,
               recipe_total AS total_ingredients
        ORDER BY jaccard DESC, recipe
        LIMIT $limit
    """

    # With a diet on, take every candidate first and cut after the filter
    match_results = await read_graph(
        match_query,
        ingredients=normalized_inputs,
        limit=1000 if prefs else 10,
    )

    jaccard_results = await read_graph(
        jaccard_query,
        ingredients=normalized_inputs,
        user_count=len(normalized_inputs),
        limit=1000 if prefs else 5,
    )

    if prefs:
        allowed = await _titles_within_diet(db, prefs)
        match_results = [r for r in match_results if normalize_title(r["recipe"]) in allowed][:10]
        jaccard_results = [r for r in jaccard_results if normalize_title(r["recipe"]) in allowed][:5]

    cards = await _cards(db, {normalize_title(r["recipe"]) for r in match_results + jaccard_results})
    known = await recipe_names(db)
    return {
        "ingredient_matches": [{**r, **cards.get(normalize_title(r["recipe"]), {})} for r in match_results],
        "jaccard_scores": [{**r, **cards.get(normalize_title(r["recipe"]), {})} for r in jaccard_results],
        # So the app can say why nothing was found
        "not_in_recipes": [n for n in normalized_inputs if n not in known],
    }


@router.post("/grocery")
async def suggest_groceries(data: IngredientsInput):
    """
    Suggest groceries based on ingredient co-occurrence in the graph. Basics
    (salt, oil, water...) go with almost everything, so they are left out.
    """
    normalized_inputs = _names(data.ingredients)

    grocery_query = DISH_INGREDIENTS + """
        WITH names, size([n IN names WHERE n IN $ingredients]) AS together
        WHERE together > 0
        UNWIND names AS suggested_ingredient
        WITH suggested_ingredient, together
        WHERE NOT suggested_ingredient IN $ingredients AND NOT suggested_ingredient IN $basics
        WITH suggested_ingredient, sum(together) AS total_frequency
        RETURN suggested_ingredient, total_frequency
        ORDER BY total_frequency DESC, suggested_ingredient
        LIMIT 5
    """

    results = await read_graph(grocery_query, ingredients=normalized_inputs, basics=sorted(BASICS))

    return {"suggestions": results}


@router.get("/ingredients/{name}/cooccurrences")
async def get_cooccurrences(name: str):
    """
    Get top co-occurring ingredients for a given ingredient.
    """
    query = DISH_INGREDIENTS + """
        WITH names WHERE $name IN names
        UNWIND names AS ingredient
        WITH ingredient WHERE ingredient <> $name
        RETURN ingredient, count(*) AS frequency
        ORDER BY frequency DESC, ingredient
        LIMIT 5
    """

    results = await read_graph(query, name=exact_name(name))
    return {"ingredient": name, "cooccurrences": results}


@router.get("/recipes/{recipe_id}/similar")
async def get_similar_recipes(
    recipe_id: int,
    limit: int = Query(10, ge=1, le=20),
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user_dep),
):
    """
    Find recipes similar to a given recipe: Jaccard on canonical ingredients
    (staples removed) plus dish-name overlap.
    See app/services/similarity.py.

    Algorithm:
    1. Fetch the recipe from PostgreSQL.
    2. Score every other recipe on shared ingredients and dish name.
    3. Drop what does not fit the user's diet and return the top N with
       saves/comments counts.
    """
    # ── 1. Get target recipe ───────────────────────────────────────────────────
    result = await db.execute(select(Recipe).where(Recipe.id == recipe_id))
    recipe = result.scalar_one_or_none()
    if not recipe:
        raise HTTPException(status_code=404, detail="Recipe not found")

    # ── 2. Similarity on canonical ingredients + dish words (services/similarity.py)
    # Candidates come from the in-memory recipe cache shared with Pantry matching,
    # so this needs no extra round trip to the slow cloud database.
    rows = await _match_candidates(db)
    candidates = [{"id": r.id, "title": r.title, "ingredients": r.ingredients or []} for r in rows]
    ranked = rank_similar({"id": recipe.id, "title": recipe.title, "ingredients": recipe.ingredients or []},
                          candidates)[: limit * 5]
    # limit * 5: extra candidates, because the dietary filter below can remove
    # many of them (e.g. a vegetarian user on a meat dish). Cut to limit later.
    if not ranked:
        return []

    # ── 3. Load the matched recipes from PostgreSQL ────────────────────────────
    by_id = {x["id"]: x for x in ranked}
    pg_result = await db.execute(select(Recipe).where(Recipe.id.in_(list(by_id))))
    similar = pg_result.scalars().all()
    if not similar:
        return []

    # Dietary preference filtering
    prefs = []
    if current_user:
        profile_result = await db.execute(
            select(Profile).where(Profile.user_id == current_user.id))
        profile = profile_result.scalar_one_or_none()
        prefs = (profile.dietary_preferences or []) if profile else []
    similar = [r for r in similar if passes_dietary_filter(r.ingredients or [], prefs)]

    if not similar:
        return []

    # Best match first (the order rank_similar produced)
    order = {x["id"]: i for i, x in enumerate(ranked)}
    similar.sort(key=lambda r: order[r.id])

    # Return only the requested number (and only enrich those)
    similar = similar[:limit]

    # ── 4. Enrich with saves / comments counts ─────────────────────────────────
    ids = [r.id for r in similar]

    saves_rows = await db.execute(
        select(SavedRecipe.recipe_id, func.count(SavedRecipe.id).label("cnt"))
        .where(SavedRecipe.recipe_id.in_(ids))
        .group_by(SavedRecipe.recipe_id)
    )
    saves_map = {row.recipe_id: row.cnt for row in saves_rows}

    comments_rows = await db.execute(
        select(Comment.recipe_id, func.count(Comment.id).label("cnt"))
        .where(Comment.recipe_id.in_(ids))
        .group_by(Comment.recipe_id)
    )
    comments_map = {row.recipe_id: row.cnt for row in comments_rows}

    return [
        {
            "id": r.id,
            "title": r.title,
            "cuisine": r.cuisine,
            "difficulty": r.difficulty,
            "prep_time": r.prep_time,
            "cook_time": r.cook_time,
            "image_url": r.image_url,
            "saves_count": saves_map.get(r.id, 0),
            "comments_count": comments_map.get(r.id, 0),
            # Field names kept for both apps: jaccard_score is the combined score
            "jaccard_score": round(by_id[r.id]["score"], 3),
            "shared_ingredients": by_id[r.id]["shared"],
            "ingredient_jaccard": round(by_id[r.id]["ingredient_jaccard"], 3),
            "title_similarity": round(by_id[r.id]["title_similarity"], 3),
        }
        for r in similar
    ]


@router.get("/personalized")
async def get_personalized_feed(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Personalized recipe feed using the Neo4j social graph:
    1. Collaborative filtering (similar users' saves)
    2. Social graph boost (people you follow)
    3. Cuisine affinity bonus (top 3 cuisines from saves/likes)
    4. Popularity fallback
    """
    scores = await run_graph(lambda s: get_personalized_recipe_scores(current_user.id, s))
    if not scores:
        return {"recipes": [], "message": "Save some recipes to get personalised recommendations."}

    # After scoring, run one PostgreSQL query to look up all recipe names:
    recipe_names = list(scores.keys())
    lower_names = [n.lower() for n in recipe_names]
    pg_result = await db.execute(
        select(Recipe).where(
            (Recipe.title.in_(recipe_names)) | (func.lower(Recipe.title).in_(lower_names))
        )
    )
    recipes = pg_result.scalars().all()

    if not recipes:
        return {"recipes": [], "message": "Save some recipes to get personalised recommendations."}

    # Dietary preference filtering
    profile_result = await db.execute(
        select(Profile).where(Profile.user_id == current_user.id))
    profile = profile_result.scalar_one_or_none()
    prefs = (profile.dietary_preferences or []) if profile else []
    recipes = [r for r in recipes if passes_dietary_filter(r.ingredients or [], prefs)]

    if not recipes:
        return {"recipes": [], "message": "Save some recipes to get personalised recommendations."}

    def get_score_and_reason(title):
        if title in scores:
            return scores[title]["combined_score"], scores[title]["reason"], scores[title].get("cuisine_bonuses", {})
        t_lower = title.lower()
        for n, data in scores.items():
            if n.lower() == t_lower:
                return data["combined_score"], data["reason"], data.get("cuisine_bonuses", {})
        return 0.0, "Popular right now", {}

    # Sort results by combined_score descending
    recipes = sorted(recipes, key=lambda r: get_score_and_reason(r.title)[0], reverse=True)

    results = []
    seen_ids = set()
    for r in recipes:
        if r.id in seen_ids:
            continue
        seen_ids.add(r.id)

        base_score, reason, cuisine_bonuses = get_score_and_reason(r.title)
        bonus = 0.0
        if r.cuisine:
            bonus = cuisine_bonuses.get(r.cuisine.strip().lower(), 0.0)
        final_score = round(base_score + bonus, 2)

        results.append({
            "id": r.id,
            "title": r.title,
            "cuisine": r.cuisine,
            "difficulty": r.difficulty,
            "prep_time": r.prep_time,
            "cook_time": r.cook_time,
            "image_url": r.image_url,
            "combined_score": final_score,
            "reason": reason,
        })

    # Re-sort after the bonus
    results.sort(key=lambda x: x["combined_score"], reverse=True)

    if not results:
        return {"recipes": [], "message": "Save some recipes to get personalised recommendations."}

    return results[:12]
