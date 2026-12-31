from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_, cast, String
from typing import List, Optional, Union
from pydantic import BaseModel
from datetime import datetime

from app.db.avatars import avatar_urls
from app.db.session import get_db
from app.core.ingredient_names import BASICS, basic_name, ingredient_name, ingredient_names, names_also_called, with_names
from app.db.neo4j import normalize_title
from app.db.graph import write_graph
from app.db.graph_sync import add_job, wake_worker
from app.models.recipe import Recipe
from app.models.user import User
from app.models.social import SavedRecipe, Comment
from app.core.security import create_access_token, get_current_user_dep


# Dietary filter lives in app/core/dietary.py (whole-word match, Malay names,
# safe phrases). Imported here so existing imports from this module still work.
from app.core.dietary import passes_dietary_filter  # noqa: F401
from app.core.search import search_rank, words_of


router = APIRouter(prefix="/recipes", tags=["Recipes"])

# --- Schemas ---

class IngredientDetail(BaseModel):
    name: str
    quantity: Optional[Union[float, int]] = None
    unit: Optional[str] = None
    note: Optional[str] = None


class RecipeResponse(BaseModel):
    id: int
    title: str
    description: Optional[str]
    cuisine: Optional[str]
    difficulty: Optional[str]
    prep_time: Optional[int]
    cook_time: Optional[int]
    servings: Optional[int]
    ingredients: list
    ingredient_details: Optional[List[IngredientDetail]] = None
    steps: list
    tags: Optional[list]
    image_url: Optional[str]
    source_url: Optional[str] = None
    source: str
    contributor_id: Optional[int]
    contributor_username: Optional[str] = None
    contributor_avatar_url: Optional[str] = None
    saves_count: int = 0
    comments_count: int = 0
    created_at: datetime

    model_config = {"from_attributes": True}


async def _enrich(recipes: list, db: AsyncSession) -> List[RecipeResponse]:
    """Attach saves_count, comments_count, contributor_username to a list of Recipe ORM objects."""
    if not recipes:
        return []

    ids = [r.id for r in recipes]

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

    contributor_ids = list({r.contributor_id for r in recipes if r.contributor_id})
    users_map: dict = {}
    if contributor_ids:
        users_rows = await db.execute(select(User).where(User.id.in_(contributor_ids)))
        users_map = {u.id: u.username for u in users_rows.scalars()}
    avatars = await avatar_urls(db, contributor_ids)

    result = []
    for r in recipes:
        resp = RecipeResponse.model_validate(r)
        resp.saves_count = saves_map.get(r.id, 0)
        resp.comments_count = comments_map.get(r.id, 0)
        resp.contributor_username = users_map.get(r.contributor_id) if r.contributor_id else None
        resp.contributor_avatar_url = avatars.get(r.contributor_id)
        result.append(resp)
    return result

class RecipeCreate(BaseModel):
    title: str
    description: Optional[str] = None
    cuisine: Optional[str] = None
    difficulty: Optional[str] = None
    prep_time: Optional[int] = None
    cook_time: Optional[int] = None
    servings: Optional[int] = 4
    ingredients: list
    ingredient_details: Optional[List[IngredientDetail]] = None
    steps: list
    tags: Optional[list] = []
    image_url: Optional[str] = None
    source_url: Optional[str] = None

class IngredientMatchRequest(BaseModel):
    ingredients: List[str]

class MatchSuggestion(BaseModel):
    id: int
    title: str
    image_url: Optional[str]
    missing_ingredients: List[str]
    missing_count: int
    have_count: int  # ingredients of the recipe that are at home, without basics

# --- Endpoints ---

@router.get("", response_model=List[RecipeResponse])
async def get_recipes(
    page: int = Query(1, ge=1),
    limit: int = Query(12, ge=1, le=50),
    community_only: bool = Query(False),
    dataset_only: bool = Query(False),
    preferences: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db)
):
    """Browse recipes with pagination. community_only=true → user-posted only. dataset_only=true → dataset only."""
    offset = (page - 1) * limit
    query = select(Recipe)
    if community_only:
        query = query.where(Recipe.source == "user")
    elif dataset_only:
        query = query.where(Recipe.source == "dataset")
    query = query.order_by(Recipe.created_at.desc(), Recipe.id.desc())
    prefs_list = [p.strip().lower() for p in (preferences or "").split(",") if p.strip()]
    if prefs_list:
        # Filter first, then cut the page, so every page stays full
        result = await db.execute(query)
        matching = [r for r in result.scalars().all() if passes_dietary_filter(r.ingredients or [], prefs_list)]
        recipes = matching[offset:offset + limit]
    else:
        result = await db.execute(query.offset(offset).limit(limit))
        recipes = result.scalars().all()
    return await _enrich(recipes, db)


@router.get("/search", response_model=List[RecipeResponse])
async def search_recipes(
    q: Optional[str] = Query(None),
    cuisine: Optional[str] = Query(None),
    difficulty: Optional[str] = Query(None),
    max_time: Optional[int] = Query(None, ge=1, description="prep + cook minutes"),
    tag: Optional[str] = Query(None),
    dataset_only: bool = Query(False),
    preferences: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db)
):
    """
    Search by title, ingredient or description (FR22), best match first (FR23).
    Filter by cuisine, difficulty, cooking time (prep + cook up to max_time
    minutes), one tag and diet (FR21). With no search text: newest first.
    """
    query = select(Recipe)
    if dataset_only:
        query = query.where(Recipe.source == "dataset")
    q_words = words_of(q)
    if q and q.strip() and not q_words:  # only punctuation
        return []
    for word in q_words:
        # Rough cut in the database; search_rank below decides. Skipped for
        # non-English letters, which the JSON column stores escaped.
        if word.isascii():
            query = query.where(or_(
                Recipe.title.icontains(word, autoescape=True),
                Recipe.description.icontains(word, autoescape=True),
                *(cast(Recipe.ingredients, String).icontains(name, autoescape=True)
                  for name in [word, *names_also_called(word)]),
            ))
    if cuisine:
        query = query.where(Recipe.cuisine == cuisine)
    if difficulty:
        query = query.where(Recipe.difficulty == difficulty)
    if max_time:  # a recipe with no time at all is left out
        total = func.coalesce(Recipe.prep_time, 0) + func.coalesce(Recipe.cook_time, 0)
        query = query.where(total > 0, total <= max_time)
    if tag and tag.strip():  # tags is a JSON list: match one whole tag, any case
        query = query.where(cast(Recipe.tags, String).icontains(f'"{tag.strip()}"', autoescape=True))

    result = await db.execute(query.order_by(Recipe.created_at.desc(), Recipe.id.desc()))
    recipes = result.scalars().all()
    if q_words:
        ranked = [(search_rank(q_words, r.title, r.ingredients, r.description), r) for r in recipes]
        # Stable sort: newest first within the same rank
        recipes = [r for _, r in sorted((x for x in ranked if x[0] is not None), key=lambda x: x[0])]
    prefs_list = [p.strip().lower() for p in (preferences or "").split(",") if p.strip()]
    if prefs_list:
        recipes = [r for r in recipes if passes_dietary_filter(r.ingredients or [], prefs_list)]
    return await _enrich(recipes, db)


@router.post("/match", response_model=List[MatchSuggestion])
async def match_recipes(
    data: IngredientMatchRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    Recipes that use at least one thing the user has, best match first. The match
    is the Jaccard similarity of the two ingredient lists, the same as on the
    Recommendations page. Recipes with nothing missing come before all others.
    Basics (salt, oil, water...) are not counted.
    """
    at_home = {basic_name(i) for i in data.ingredients if ingredient_name(i) not in BASICS} - {""}
    if not at_home:
        return []

    result = await db.execute(select(Recipe))
    recipes = result.scalars().all()

    found = []
    for recipe in recipes:
        recipe_ings = [str(i) for i in (recipe.ingredients or []) if ingredient_name(i) not in BASICS]

        missing = [ing for ing in recipe_ings if basic_name(ing) not in at_home]

        used = len(recipe_ings) - len(missing)
        if used:
            needed = {basic_name(i) for i in recipe_ings}
            jaccard = len(needed & at_home) / len(needed | at_home)
            found.append((bool(missing), -jaccard, len(missing), recipe.id, MatchSuggestion(
                id=recipe.id,
                title=recipe.title,
                image_url=recipe.image_url,
                missing_ingredients=missing,
                missing_count=len(missing),
                have_count=used,
            )))

    found.sort(key=lambda row: row[:4])
    return [row[4] for row in found[:12]]


@router.get("/{recipe_id}", response_model=RecipeResponse)
async def get_recipe(recipe_id: int, db: AsyncSession = Depends(get_db)):
    """Get single recipe detail by ID."""
    result = await db.execute(select(Recipe).where(Recipe.id == recipe_id))
    recipe = result.scalar_one_or_none()
    if not recipe:
        raise HTTPException(status_code=404, detail="Recipe not found")
    enriched = await _enrich([recipe], db)
    return enriched[0]


async def sync_recipe_to_neo4j(recipe: Recipe, db: AsyncSession, old_title: Optional[str] = None):
    """
    Syncs a recipe version, its parent DishConcept, and associated ingredients to Neo4j.
    Cleans up orphaned DishConcepts, ingredients, and updates co-occurrence frequencies.
    Uses a single transaction to guarantee atomicity in Neo4j.
    """
    recipe_node_id = f"recipe_{recipe.id}"
    concept_name = normalize_title(recipe.title)

    # 1. Fetch all recipes sharing this concept to compute correct ingredients set
    concept_recipes_result = await db.execute(
        select(Recipe).where(Recipe.title == recipe.title)
    )
    concept_recipes = concept_recipes_result.scalars().all()
    
    all_ingredients = set()
    for r in concept_recipes:
        for ing in (r.ingredients or []):
            ing_norm = ingredient_name(ing)
            if ing_norm:
                all_ingredients.add(ing_norm)

    # Compile all Cypher queries to execute in one transaction
    queries = []

    # A. Detach and delete specific recipe version node in Neo4j
    queries.append((
        """
        MATCH (r:Recipe {id: $recipe_node_id})
        DETACH DELETE r
        """,
        {"recipe_node_id": recipe_node_id}
    ))

    # B. Clean up old concept if it is now orphaned
    if old_title and old_title != recipe.title:
        old_concept_name = normalize_title(old_title)
        if old_concept_name:
            queries.append((
                """
                MATCH (c:DishConcept {name: $concept_name})
                WHERE NOT (()-[:IS_VERSION_OF]->(c))
                DETACH DELETE c
                """,
                {"concept_name": old_concept_name}
            ))

    # C. MERGE central DishConcept node
    queries.append((
        """
        MERGE (c:DishConcept {name: $concept_name})
        SET c.difficulty = $difficulty,
            c.cuisine = $cuisine
        """,
        {"concept_name": concept_name, "difficulty": recipe.difficulty, "cuisine": recipe.cuisine}
    ))

    # D. CREATE specific Recipe version node (linked to SQL id) and link to central DishConcept
    queries.append((
        """
        MERGE (r:Recipe {id: $recipe_node_id})
        SET r.title = $title,
            r.difficulty = $difficulty,
            r.cuisine = $cuisine
        WITH r
        MATCH (c:DishConcept {name: $concept_name})
        MERGE (r)-[:IS_VERSION_OF]->(c)
        """,
        {
            "recipe_node_id": recipe_node_id,
            "title": recipe.title,
            "difficulty": recipe.difficulty,
            "cuisine": recipe.cuisine,
            "concept_name": concept_name
        }
    ))

    # E. Clear current ingredients relationships for this DishConcept
    queries.append((
        """
        MATCH (c:DishConcept {name: $concept_name})-[rel:CONTAINS]->()
        DELETE rel
        """,
        {"concept_name": concept_name}
    ))

    # F. Re-create correct Ingredient nodes & link CONTAINS to the central DishConcept
    for ingredient in all_ingredients:
        queries.append((
            """
            MERGE (i:Ingredient {name: $name})
            WITH i
            MATCH (c:DishConcept {name: $concept_name})
            MERGE (c)-[:CONTAINS]->(i)
            """,
            {"name": ingredient, "concept_name": concept_name}
        ))

    # G. Rebuild co-occurrences for the whole graph
    queries.append((
        """
        MATCH ()-[co:CO_OCCURS]->()
        DELETE co
        """,
        {}
    ))
    queries.append((
        """
        MATCH (c:DishConcept)-[:CONTAINS]->(i1:Ingredient)
        MATCH (c)-[:CONTAINS]->(i2:Ingredient)
        WHERE i1 <> i2
        MERGE (i1)-[co:CO_OCCURS]->(i2)
        ON CREATE SET co.frequency = 1
        ON MATCH SET co.frequency = co.frequency + 1
        """,
        {}
    ))

    # H. Clean up any orphaned Ingredient nodes
    queries.append((
        """
        MATCH (i:Ingredient)
        WHERE NOT (i)--()
        DELETE i
        """,
        {}
    ))

    # Execute all Neo4j queries in a single transaction
    await write_graph(queries)


async def cleanup_deleted_recipe_in_neo4j(recipe_id: int, title: str, db: AsyncSession):
    """
    Cleans up a deleted recipe version in Neo4j.
    Deletes the specific version node, checks if the DishConcept is orphaned (and deletes it),
    and if the concept remains, updates its ingredient set, co-occurrences, and orphaned ingredients.
    Uses a single transaction to guarantee atomicity in Neo4j.
    """
    recipe_node_id = f"recipe_{recipe_id}"
    concept_name = normalize_title(title)

    # 1. Fetch remaining recipes sharing this concept from SQL
    concept_recipes_result = await db.execute(
        select(Recipe).where(Recipe.title == title, Recipe.id != recipe_id)
    )
    remaining_recipes = concept_recipes_result.scalars().all()

    queries = []

    # A. Detach and delete specific recipe version node in Neo4j
    queries.append((
        """
        MATCH (r:Recipe {id: $recipe_node_id})
        DETACH DELETE r
        """,
        {"recipe_node_id": recipe_node_id}
    ))

    if concept_name:
        # B. Clean up DishConcept if it is now orphaned (no other Recipe versions link to it)
        queries.append((
            """
            MATCH (c:DishConcept {name: $concept_name})
            WHERE NOT (()-[:IS_VERSION_OF]->(c))
            DETACH DELETE c
            """,
            {"concept_name": concept_name}
        ))

        # C. If concept still exists (because of remaining recipes), update its ingredients
        if remaining_recipes:
            all_ingredients = set()
            for r in remaining_recipes:
                for ing in (r.ingredients or []):
                    ing_norm = ingredient_name(ing)
                    if ing_norm:
                        all_ingredients.add(ing_norm)

            # Clear current ingredients relationships for this DishConcept
            queries.append((
                """
                MATCH (c:DishConcept {name: $concept_name})-[rel:CONTAINS]->()
                DELETE rel
                """,
                {"concept_name": concept_name}
            ))

            # Re-create correct Ingredient nodes & link CONTAINS to the central DishConcept
            for ingredient in all_ingredients:
                queries.append((
                    """
                    MERGE (i:Ingredient {name: $name})
                    WITH i
                    MATCH (c:DishConcept {name: $concept_name})
                    MERGE (c)-[:CONTAINS]->(i)
                    """,
                    {"name": ingredient, "concept_name": concept_name}
                ))

        # D. Rebuild co-occurrences for the whole graph
        queries.append((
            """
            MATCH ()-[co:CO_OCCURS]->()
            DELETE co
            """,
            {}
        ))
        queries.append((
            """
            MATCH (c:DishConcept)-[:CONTAINS]->(i1:Ingredient)
            MATCH (c)-[:CONTAINS]->(i2:Ingredient)
            WHERE i1 <> i2
            MERGE (i1)-[co:CO_OCCURS]->(i2)
            ON CREATE SET co.frequency = 1
            ON MATCH SET co.frequency = co.frequency + 1
            """,
            {}
        ))

        # E. Clean up any orphaned Ingredient nodes
        queries.append((
            """
            MATCH (i:Ingredient)
            WHERE NOT (i)--()
            DELETE i
            """,
            {}
        ))

    # Execute all Neo4j queries in a single transaction
    await write_graph(queries)




@router.post("", response_model=RecipeResponse, status_code=201)
async def create_recipe(
    data: RecipeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    """
    User submits a new recipe.
    Saves to PostgreSQL AND updates Neo4j graph with Concept-Versioning structure.
    """
    # 1. Save to PostgreSQL
    normalized_title_val = normalize_title(data.title)
    ingredient_details_data = None
    if data.ingredient_details is not None:
        ingredient_details_data = [
            item.model_dump() if hasattr(item, "model_dump") else item
            for item in data.ingredient_details
        ]

    new_recipe = Recipe(
        title=normalized_title_val,
        description=data.description,
        cuisine=data.cuisine,
        difficulty=data.difficulty,
        prep_time=data.prep_time,
        cook_time=data.cook_time,
        servings=data.servings,
        ingredients=ingredient_names(data.ingredients),
        ingredient_details=with_names(ingredient_details_data),
        steps=data.steps,
        tags=data.tags,
        image_url=data.image_url,
        source_url=data.source_url,
        source="user",
        contributor_id=current_user.id,
    )
    db.add(new_recipe)
    
    try:
        await db.flush()
        # 2. Neo4j is updated in the background, so posting works without it
        add_job(db, "recipe", new_recipe.id)
        await db.commit()
    except Exception as e:
        await db.rollback()
        raise e

    wake_worker()
    await db.refresh(new_recipe)
    return new_recipe


@router.put("/{recipe_id}", response_model=RecipeResponse)
async def update_recipe(
    recipe_id: int,
    data: RecipeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    """Update an existing recipe. Only the contributor can edit it."""
    result = await db.execute(select(Recipe).where(Recipe.id == recipe_id))
    recipe = result.scalar_one_or_none()

    if not recipe:
        raise HTTPException(status_code=404, detail="Recipe not found")
    if recipe.contributor_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not authorised to edit this recipe")

    recipe_updated = False
    old_title = recipe.title
    normalized_new_title = normalize_title(data.title)

    # Trace changes to see if we need to sync with Neo4j
    normalized_ingredients = ingredient_names(data.ingredients)
    if (recipe.title != normalized_new_title or 
        recipe.cuisine != data.cuisine or 
        recipe.difficulty != data.difficulty or 
        recipe.ingredients != normalized_ingredients):
        recipe_updated = True

    recipe.title = normalized_new_title
    recipe.description = data.description
    recipe.cuisine = data.cuisine
    recipe.difficulty = data.difficulty
    recipe.prep_time = data.prep_time
    recipe.cook_time = data.cook_time
    recipe.servings = data.servings
    recipe.ingredients = normalized_ingredients
    if data.ingredient_details is not None:
        recipe.ingredient_details = with_names([
            item.model_dump() if hasattr(item, "model_dump") else item
            for item in data.ingredient_details
        ])
    recipe.steps = data.steps
    recipe.tags = data.tags
    recipe.image_url = data.image_url
    if data.source_url is not None:
        recipe.source_url = data.source_url

    try:
        await db.flush()
        # If key details changed, synchronize to Neo4j
        if recipe_updated:
            add_job(db, "recipe", recipe.id, title=old_title)
        await db.commit()
    except Exception as e:
        await db.rollback()
        raise e

    wake_worker()
    await db.refresh(recipe)
    return recipe


@router.delete("/{recipe_id}", status_code=204)
async def delete_recipe(
    recipe_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    """
    Delete a user-contributed recipe directly.
    Only the contributor can delete it.
    Cleans up associated Neo4j nodes (Recipe, DishConcept, Ingredient) atomically.
    """
    result = await db.execute(select(Recipe).where(Recipe.id == recipe_id))
    recipe = result.scalar_one_or_none()

    if not recipe:
        raise HTTPException(status_code=404, detail="Recipe not found")

    if recipe.source != "user" or recipe.contributor_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not authorised to delete this recipe")

    try:
        # Neo4j is cleaned up in the background
        add_job(db, "recipe_deleted", recipe.id, title=recipe.title)
        await db.delete(recipe)
        await db.commit()
    except Exception as e:
        await db.rollback()
        raise e
    wake_worker()

    return None