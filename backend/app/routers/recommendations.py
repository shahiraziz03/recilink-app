from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from neo4j import Session
from app.db.neo4j import get_neo4j, normalize_title, get_personalized_recipe_scores
from app.db.session import get_db
from app.models.recipe import Recipe
from app.models.social import SavedRecipe, Comment
from app.models.user import User
from app.core.security import get_current_user, get_optional_user_dep
from app.models.user import Profile
from app.routers.recipes import passes_dietary_filter, _match_candidates
from app.services.similarity import rank_similar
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


@router.get("/popular-ingredients")
def get_popular_ingredients(session: Session = Depends(get_neo4j)):
    """
    Returns the top 10 most common ingredients across the entire Neo4j graph,
    ranked by total co-occurrence frequency.
    Dynamically generated — gets smarter as more recipes are added.
    """
    query = """
        MATCH (i:CanonicalIngredient)
        WHERE i.recipe_count IS NOT NULL
        RETURN i.name AS ingredient, i.recipe_count AS total_frequency
        ORDER BY total_frequency DESC
        LIMIT 10
    """
    results = session.run(query).data()
    return {"popular_ingredients": [r["ingredient"] for r in results]}


@router.get("/ingredients/search")
def search_ingredients(q: str = "", session: Session = Depends(get_neo4j)):
    """
    Find ingredients matching a query string (case-insensitive fuzzy match using regex/contains).
    Helps power the autocomplete dropdown in the frontend.
    """
    if not q.strip():
        return {"ingredients": []}
    
    q_norm = normalize_title(q)
    query = """
        // Match the clean English name, or any raw (often Malay) spelling that maps to it,
        // so typing "santan" finds "coconut milk".
        MATCH (i:CanonicalIngredient)
        WHERE toLower(i.name) CONTAINS toLower($q)
           OR any(a IN coalesce(i.aliases, []) WHERE a STARTS WITH toLower($q))
        RETURN i.name AS ingredient
        ORDER BY coalesce(i.recipe_count, 0) DESC, i.name ASC
        LIMIT 10
    """
    results = session.run(query, q=q_norm).data()
    return {"ingredients": [r["ingredient"] for r in results]}


@router.post("/recipes")
async def recommend_recipes(
    data: RecommendInput,
    db: AsyncSession = Depends(get_db),
    session: Session = Depends(get_neo4j),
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
    normalized_inputs = [normalize_title(ing) for ing in data.ingredients if normalize_title(ing)]

    # Step 1 — ingredient matching via central DishConcept
    match_query = """
        MATCH (c:DishConcept)-[:CONTAINS]->(i:Ingredient)
        WHERE i.name IN $ingredients
        WITH c, count(i) AS matched_ingredients
        ORDER BY matched_ingredients DESC, c.name
        RETURN c.name AS recipe,
               c.difficulty AS difficulty,
               c.cuisine AS cuisine,
               matched_ingredients
        LIMIT $limit
    """

    # Step 2 — Jaccard similarity via central DishConcept
    jaccard_query = """
        MATCH (c:DishConcept)-[:CONTAINS]->(i:Ingredient)
        WHERE i.name IN $ingredients
        WITH c, count(i) AS intersection
        MATCH (c)-[:CONTAINS]->(all_i:Ingredient)
        WITH c, intersection, count(all_i) AS recipe_total
        WITH c, intersection,
             (recipe_total + $user_count - intersection) AS union_count
        WITH c, intersection, toFloat(intersection) / toFloat(union_count) AS jaccard
        ORDER BY jaccard DESC, c.name
        RETURN c.name AS recipe,
               c.difficulty AS difficulty,
               round(jaccard * 100) / 100 AS jaccard_score,
               intersection AS matched_ingredients
        LIMIT $limit
    """

    # With a diet on, take every candidate first and cut after the filter
    match_results = session.run(
        match_query,
        ingredients=normalized_inputs,
        limit=1000 if prefs else 10,
    ).data()

    jaccard_results = session.run(
        jaccard_query,
        ingredients=normalized_inputs,
        user_count=len(normalized_inputs),
        limit=1000 if prefs else 5,
    ).data()

    if prefs:
        allowed = await _titles_within_diet(db, prefs)
        match_results = [r for r in match_results if normalize_title(r["recipe"]) in allowed][:10]
        jaccard_results = [r for r in jaccard_results if normalize_title(r["recipe"]) in allowed][:5]

    return {
        "ingredient_matches": match_results,
        "jaccard_scores": jaccard_results
    }


@router.post("/grocery")
def suggest_groceries(data: IngredientsInput, session: Session = Depends(get_neo4j)):
    """
    Suggest groceries based on ingredient co-occurrence in the graph.
    """
    normalized_inputs = [normalize_title(ing) for ing in data.ingredients if normalize_title(ing)]

    grocery_query = """
        MATCH (i1:CanonicalIngredient)-[c:CO_OCCURS]->(i2:CanonicalIngredient)
        WHERE i1.name IN $ingredients
        AND NOT i2.name IN $ingredients
        WITH i2.name AS suggested_ingredient,
             sum(c.frequency) AS total_frequency
        ORDER BY total_frequency DESC
        RETURN suggested_ingredient, total_frequency
        LIMIT 5
    """

    results = session.run(
        grocery_query,
        ingredients=normalized_inputs
    ).data()

    return {"suggestions": results}


@router.get("/ingredients/{ingredient_name}/cooccurrences")
def get_cooccurrences(ingredient_name: str, session: Session = Depends(get_neo4j)):
    """
    Get top co-occurring ingredients for a given ingredient.
    """
    normalized_ing = normalize_title(ingredient_name)
    query = """
        MATCH (i1:CanonicalIngredient {name: $name})-[c:CO_OCCURS]->(i2:CanonicalIngredient)
        RETURN i2.name AS ingredient, c.frequency AS frequency
        ORDER BY frequency DESC
        LIMIT 5
    """

    results = session.run(query, name=normalized_ing).data()
    return {"ingredient": ingredient_name, "cooccurrences": results}


@router.get("/recipes/{recipe_id}/similar")
async def get_similar_recipes(
    recipe_id: int,
    limit: int = Query(10, ge=1, le=20),
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user_dep),
):
    """
    Find recipes similar to a given recipe: Jaccard on canonical ingredients
    (from the Neo4j normalisation graph, staples removed) plus dish-name overlap.
    See app/services/similarity.py.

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
    session: Session = Depends(get_neo4j),
    db: AsyncSession = Depends(get_db),
):
    """
    Personalized recipe feed using the Neo4j social graph:
    1. Collaborative filtering (similar users' saves)
    2. Social graph boost (people you follow)
    3. Cuisine affinity bonus (top 3 cuisines from saves/likes)
    4. Popularity fallback
    """
    scores = get_personalized_recipe_scores(current_user.id, session)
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
