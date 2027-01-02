from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from app.db.neo4j import normalize_title, get_personalized_recipe_scores
from app.core.ingredient_names import BASICS, ingredient_name, ingredient_names, names_also_called
from app.db.graph import GraphUnavailable, read_graph, run_graph
from app.db.session import get_db
from app.models.recipe import Recipe
from app.models.social import SavedRecipe, Comment
from app.models.user import User
from app.core.security import get_current_user, get_optional_user_dep
from app.models.user import Profile
from app.core.ingredient_search import check_names, recipe_names, suggest_names
from app.routers.recipes import passes_dietary_filter
from pydantic import BaseModel
from typing import List, Optional

router = APIRouter(prefix="/recommendations", tags=["Recommendations"])

# Request schema
class IngredientsInput(BaseModel):
    ingredients: List[str]


class RecommendInput(IngredientsInput):
    preferences: List[str] = []  # diets: halal, vegetarian, vegan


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
    query = """
        MATCH (i:Ingredient)-[c:CO_OCCURS]->()
        RETURN i.name AS ingredient, sum(c.frequency) AS total_frequency
        ORDER BY total_frequency DESC
        LIMIT 10
    """
    results = await read_graph(query)
    return {"popular_ingredients": [r["ingredient"] for r in results]}


@router.get("/ingredients/search")
async def search_ingredients(q: str = ""):
    """
    Find ingredients matching a query string (case-insensitive fuzzy match using regex/contains).
    Helps power the autocomplete dropdown in the frontend.
    """
    if not q.strip():
        return {"ingredients": []}
    
    q_norm = normalize_title(q)
    query = """
        MATCH (i:Ingredient)
        WHERE toLower(i.name) CONTAINS toLower($q) OR i.name IN $also
        RETURN i.name AS ingredient
        ORDER BY i.name ASC
        LIMIT 10
    """
    # "shrimp" also suggests "prawns", the name the recipes use
    results = await read_graph(query, q=q_norm, also=names_also_called(q))
    return {"ingredients": [r["ingredient"] for r in results]}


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
    normalized_inputs = ingredient_names(data.ingredients)

    # Step 1 — ingredient matching via central DishConcept
    match_query = """
        MATCH (c:DishConcept)-[:CONTAINS]->(i:Ingredient)
        WHERE i.name IN $ingredients
        WITH c, count(i) AS matched_ingredients
        ORDER BY matched_ingredients DESC, c.name
        LIMIT $limit
        MATCH (c)-[:CONTAINS]->(all_i:Ingredient)
        WITH c, matched_ingredients, count(all_i) AS total_ingredients
        RETURN c.name AS recipe,
               c.difficulty AS difficulty,
               c.cuisine AS cuisine,
               matched_ingredients,
               total_ingredients
        ORDER BY matched_ingredients DESC, recipe
    """

    # Step 2 — Jaccard similarity via central DishConcept
    jaccard_query = """
        MATCH (c:DishConcept)-[:CONTAINS]->(i:Ingredient)
        WHERE i.name IN $ingredients
        WITH c, count(i) AS intersection
        MATCH (c)-[:CONTAINS]->(all_i:Ingredient)
        WITH c, intersection, count(all_i) AS recipe_total
        WITH c, intersection, recipe_total,
             (recipe_total + $user_count - intersection) AS union_count
        WITH c, intersection, recipe_total, toFloat(intersection) / toFloat(union_count) AS jaccard
        ORDER BY jaccard DESC, c.name
        RETURN c.name AS recipe,
               c.difficulty AS difficulty,
               round(jaccard * 100) / 100 AS jaccard_score,
               intersection AS matched_ingredients,
               recipe_total AS total_ingredients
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
    normalized_inputs = ingredient_names(data.ingredients)

    grocery_query = """
        MATCH (i1:Ingredient)-[c:CO_OCCURS]->(i2:Ingredient)
        WHERE i1.name IN $ingredients
        AND NOT i2.name IN $ingredients
        AND NOT i2.name IN $basics
        WITH i2.name AS suggested_ingredient,
             sum(c.frequency) AS total_frequency
        ORDER BY total_frequency DESC
        RETURN suggested_ingredient, total_frequency
        LIMIT 5
    """

    results = await read_graph(grocery_query, ingredients=normalized_inputs, basics=sorted(BASICS))

    return {"suggestions": results}


@router.get("/ingredients/{name}/cooccurrences")
async def get_cooccurrences(name: str):
    """
    Get top co-occurring ingredients for a given ingredient.
    """
    normalized_ing = ingredient_name(name)
    query = """
        MATCH (i1:Ingredient {name: $name})-[c:CO_OCCURS]->(i2:Ingredient)
        RETURN i2.name AS ingredient, c.frequency AS frequency
        ORDER BY frequency DESC
        LIMIT 5
    """

    results = await read_graph(query, name=normalized_ing)
    return {"ingredient": name, "cooccurrences": results}


@router.get("/recipes/{recipe_id}/similar")
async def get_similar_recipes(
    recipe_id: int,
    limit: int = Query(10, ge=1, le=20),
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user_dep),
):
    """
    Find recipes similar to a given recipe using Neo4j ingredient Jaccard similarity.

    Algorithm:
    1. Fetch the recipe's title from PostgreSQL.
    2. In Neo4j, compute Jaccard similarity between the target recipe's ingredient set
       and every other recipe's ingredient set via CO_OCCURS relationships.
    3. Return the top-N most similar recipes from PostgreSQL, enriched with
       saves/comments counts.
    """
    # ── 1. Get target recipe ───────────────────────────────────────────────────
    result = await db.execute(select(Recipe).where(Recipe.id == recipe_id))
    recipe = result.scalar_one_or_none()
    if not recipe:
        raise HTTPException(status_code=404, detail="Recipe not found")

    # ── 2. Neo4j — Jaccard similarity on ingredient sets ──────────────────────
    similar_query = """
        MATCH (target:DishConcept {name: $title})-[:CONTAINS]->(ti:Ingredient)
        WITH collect(ti.name) AS target_ings

        MATCH (other:DishConcept)-[:CONTAINS]->(si:Ingredient)
        WHERE si.name IN target_ings AND other.name <> $title
        WITH other, count(si) AS shared, size(target_ings) AS target_total

        MATCH (other)-[:CONTAINS]->(oi:Ingredient)
        WITH other, shared, target_total, count(oi) AS other_total

        WITH other,
             shared,
             toFloat(shared) / toFloat(other_total + target_total - shared) AS jaccard
        ORDER BY jaccard DESC
        LIMIT $limit
        RETURN other.name AS recipe_name, jaccard, shared AS shared_ingredients
    """
    try:
        neo4j_results = await read_graph(
            similar_query, title=normalize_title(recipe.title), limit=limit * 5)
    except GraphUnavailable:
        return []  # the recipe page just hides "More like this"
    # limit * 5: extra candidates, because the dietary filter below can remove
    # many of them (e.g. a vegetarian user on a meat dish). Cut to limit later.

    if not neo4j_results:
        return []

    # ── 3. Look up matched titles in PostgreSQL ────────────────────────────────
    recipe_titles = [r["recipe_name"] for r in neo4j_results]
    pg_result = await db.execute(
        select(Recipe).where(
            func.lower(func.trim(Recipe.title)).in_(recipe_titles),
            Recipe.id != recipe_id,
        )
    )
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

    # Sort by descending Jaccard score
    score_map = {r["recipe_name"]: r["jaccard"] for r in neo4j_results}
    similar.sort(key=lambda r: score_map.get(normalize_title(r.title), 0), reverse=True)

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
            "jaccard_score": round(score_map.get(normalize_title(r.title), 0), 3),
            "shared_ingredients": next(
                (x["shared_ingredients"] for x in neo4j_results if x["recipe_name"] == normalize_title(r.title)), 0
            ),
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
