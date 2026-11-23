from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from typing import List, Optional
from pydantic import BaseModel
from datetime import datetime
import re
import time
import asyncio

from app.db.session import get_db, SessionLocal
from app.db.neo4j import get_neo4j, driver, run_neo4j, run_neo4j_transaction, normalize_title
from app.models.recipe import Recipe
from app.services import canonical_ingredients, dietary
from app.models.user import User
from app.models.social import SavedRecipe, Comment
from app.core.security import create_access_token, get_current_user_dep, get_optional_user_dep
from app.models.user import Profile
from neo4j import Session as Neo4jSession

router = APIRouter(prefix="/recipes", tags=["Recipes"])

# --- Schemas ---

class RecipeResponse(BaseModel):
    id: int
    title: str
    description: Optional[str]
    cuisine: Optional[str]
    difficulty: Optional[str]
    prep_time: Optional[int]
    cook_time: Optional[int]
    servings: Optional[int]
    ingredients: list                       # shown to users: pantry staples hidden
    all_ingredients: Optional[list] = None  # every line, for editing the recipe
    steps: list
    tags: Optional[list]
    image_url: Optional[str]
    source: str
    contributor_id: Optional[int]
    contributor_username: Optional[str] = None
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

    result = []
    for r in recipes:
        resp = RecipeResponse.model_validate(r)
        resp.all_ingredients = list(r.ingredients or [])
        resp.ingredients = canonical_ingredients.visible_ingredients(r.ingredients)
        resp.saves_count = saves_map.get(r.id, 0)
        resp.comments_count = comments_map.get(r.id, 0)
        resp.contributor_username = users_map.get(r.contributor_id) if r.contributor_id else None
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
    steps: list
    tags: Optional[list] = []
    image_url: Optional[str] = None

class IngredientMatchRequest(BaseModel):
    ingredients: List[str]
    # Diets to respect (FR40). None = use the signed-in user's saved preferences (FR19).
    dietary: Optional[List[str]] = None

class MatchSuggestion(BaseModel):
    id: int
    title: str
    image_url: Optional[str]
    cuisine: Optional[str] = None
    missing_ingredients: List[str]
    missing_count: int
    match_percent: int = 0          # share of the recipe's ingredients already at home (FR43)

class CanCookSuggestion(BaseModel):
    id: int
    title: str
    image_url: Optional[str]
    cuisine: Optional[str] = None
    ingredient_count: int
    match_percent: int = 100

class GrocerySuggestionRequest(BaseModel):
    ingredients: List[str]           # pantry
    shopping: List[str] = []         # already on the shopping list
    dietary: Optional[List[str]] = None

class GroceryRecipe(BaseModel):
    id: int
    title: str

class GrocerySuggestion(BaseModel):
    name: str
    category: str
    unlocks: int                     # recipes this ingredient alone would complete (FR46)
    closer: int                      # recipes it brings within one ingredient
    on_list: bool
    recipes: List[GroceryRecipe]

# --- Endpoints ---

@router.get("", response_model=List[RecipeResponse])
async def get_recipes(
    page: int = Query(1, ge=1),
    limit: int = Query(12, ge=1, le=50),
    community_only: bool = Query(False),
    dataset_only: bool = Query(False),
    db: AsyncSession = Depends(get_db)
):
    """Browse recipes with pagination. community_only=true → user-posted only. dataset_only=true → dataset only."""
    offset = (page - 1) * limit
    query = select(Recipe)
    if community_only:
        query = query.where(Recipe.source == "user")
    elif dataset_only:
        query = query.where(Recipe.source == "dataset")
    query = query.offset(offset).limit(limit).order_by(Recipe.created_at.desc(), Recipe.id.desc())
    result = await db.execute(query)
    return await _enrich(result.scalars().all(), db)


@router.get("/search", response_model=List[RecipeResponse])
async def search_recipes(
    q: Optional[str] = Query(None),
    cuisine: Optional[str] = Query(None),
    difficulty: Optional[str] = Query(None),
    max_time: Optional[int] = Query(None, ge=1, description="prep + cook minutes"),
    tag: Optional[str] = Query(None),
    limit: int = Query(60, ge=1, le=200),
    dataset_only: bool = Query(False),
    db: AsyncSession = Depends(get_db)
):
    """Search and filter recipes by title, cuisine, difficulty, total time and tag (FR21)."""
    query = select(Recipe)
    if dataset_only:
        query = query.where(Recipe.source == "dataset")
    if q:
        # title or any ingredient line (FR22); JSON list searched as text
        from sqlalchemy import or_, cast, String
        query = query.where(or_(Recipe.title.ilike(f"%{q}%"), cast(Recipe.ingredients, String).ilike(f"%{q}%")))
    if cuisine:
        query = query.where(Recipe.cuisine == cuisine)
    if difficulty:
        query = query.where(Recipe.difficulty == difficulty)
    if max_time:
        total = func.coalesce(Recipe.prep_time, 0) + func.coalesce(Recipe.cook_time, 0)
        query = query.where(total > 0, total <= max_time)
    if tag:  # tags is a JSON list such as ["halal", "easy"]: match one whole quoted tag
        from sqlalchemy import cast, String
        query = query.where(cast(Recipe.tags, String).ilike(f'%"{tag.strip()}"%'))

    query = query.order_by(Recipe.created_at.desc(), Recipe.id.desc())
    if not q:  # nothing to rank afterwards: let the database cap it
        query = query.limit(limit)
    result = await db.execute(query)
    recipes = result.scalars().all()
    if q:  # rank by relevance (FR23); the sort is stable, so newest first within a rank
        recipes = sorted(recipes, key=lambda r: _relevance(r, q.strip().lower()))
    return await _enrich(recipes[:limit], db)


def _relevance(recipe: Recipe, q: str) -> int:
    """Lower is better: exact title, title starts with, a title word starts
    with, title contains, then ingredient-only matches."""
    title = (recipe.title or "").lower()
    if title == q:
        return 0
    if title.startswith(q):
        return 1
    if re.search(r"" + re.escape(q), title):
        return 2
    if q in title:
        return 3
    return 4


# Pantry matching only needs four columns of every recipe. The remote database
# is slow to answer (seconds per query), so the list is kept in memory: loaded
# once at startup, shared by /match and /can-cook, refreshed every 10 minutes
# and cleared whenever a recipe is created, edited or deleted.
_MATCH_TTL = 600  # seconds
_match_cache: dict = {"at": 0.0, "rows": []}
_match_lock = asyncio.Lock()


async def _match_candidates(db: AsyncSession):
    if time.time() - _match_cache["at"] < _MATCH_TTL:
        return _match_cache["rows"]
    async with _match_lock:  # concurrent callers wait for one query
        if time.time() - _match_cache["at"] < _MATCH_TTL:
            return _match_cache["rows"]
        result = await db.execute(
            select(Recipe.id, Recipe.title, Recipe.image_url, Recipe.ingredients, Recipe.cuisine)
        )
        rows = result.all()
        _match_cache.update(at=time.time(), rows=rows)
        return rows


async def warm_match_cache():
    """Called at startup so the first Pantry visit doesn't wait on the database."""
    async with SessionLocal() as db:
        await _match_candidates(db)


class IngredientStatusRequest(BaseModel):
    lines: List[str]                 # a recipe's ingredient lines, as shown
    pantry: List[str] = []           # what the user has at home
    shopping: List[str] = []         # what is already on their shopping list


class IngredientStatus(BaseModel):
    canonical: Optional[str]
    at_home: bool
    on_list: bool


async def _diet_rules(requested: Optional[List[str]], user, db: AsyncSession) -> list:
    """Diets from the request, or else the signed-in user's saved preferences."""
    if requested is None and user is not None:
        prof = (await db.execute(select(Profile).where(Profile.user_id == user.id))).scalar_one_or_none()
        requested = (prof.dietary_preferences if prof else None) or []
    return dietary.active_rules(requested)


def _canon_any(text: str) -> Optional[str]:
    """Canonical name for a recipe line or a free-typed pantry/shopping item."""
    return canonical_ingredients.recipe_ingredient(text) or canonical_ingredients.pantry_item(text)


@router.post("/ingredient-status", response_model=List[IngredientStatus])
async def ingredient_status(data: IngredientStatusRequest):
    """For each recipe ingredient line, say whether the user already has it at
    home or already has it on their shopping list. Uses the same canonical
    matching as /match and /can-cook, so "santan" at home covers
    "1 box coconut milk". Pure computation, no database access."""
    at_home = {c for c in (canonical_ingredients.pantry_item(p) for p in data.pantry) if c}
    on_list = {c for c in (_canon_any(s) for s in data.shopping) if c}
    pantry_text = {p.strip().lower() for p in data.pantry}
    list_text = {s.strip().lower() for s in data.shopping}
    out = []
    for line in data.lines:
        canon = canonical_ingredients.recipe_ingredient(line)
        low = line.strip().lower()
        out.append(IngredientStatus(
            canonical=canon,
            at_home=(canon in at_home) if canon else low in pantry_text,
            on_list=(canon in on_list) if canon else low in list_text,
        ))
    return out


@router.post("/match", response_model=List[MatchSuggestion])
async def match_recipes(
    data: IngredientMatchRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_optional_user_dep),
):
    """Find recipes the user can almost cook — missing only 1–3 ingredients.

    Both sides are compared as canonical ingredients (see services/canonical_ingredients),
    so "santan" in the pantry covers "2 cawan santan pekat" in a recipe, and "egg" no
    longer covers "eggplant". Ranked by fewest missing, then by share of the recipe covered.
    """
    pantry = {c for c in (canonical_ingredients.pantry_item(i) for i in data.ingredients) if c}
    if not pantry:
        return []

    recipes = await _match_candidates(db)
    rules = await _diet_rules(data.dietary, user, db)

    scored = []
    for recipe in recipes:
        needed = canonical_ingredients.recipe_ingredients(recipe.ingredients)
        if not needed or not dietary.recipe_ok(needed, rules):
            continue
        missing = [ing for ing in needed if ing not in pantry]

        max_missing = 5 if len(pantry) <= 2 else 3
        if 1 <= len(missing) <= max_missing:
            coverage = (len(needed) - len(missing)) / len(needed)
            scored.append((len(missing), -coverage, MatchSuggestion(
                id=recipe.id,
                title=recipe.title,
                image_url=recipe.image_url,
                cuisine=recipe.cuisine,
                missing_ingredients=missing,
                missing_count=len(missing),
                match_percent=round(coverage * 100),
            )))

    scored.sort(key=lambda t: (t[0], t[1]))
    return [s for _, _, s in scored[:12]]


@router.post("/can-cook", response_model=List[CanCookSuggestion])
async def can_cook_recipes(
    data: IngredientMatchRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_optional_user_dep),
):
    """Find recipes the user can cook right now — every canonical ingredient is in the pantry."""
    pantry = {c for c in (canonical_ingredients.pantry_item(i) for i in data.ingredients) if c}
    if not pantry:
        return []

    recipes = await _match_candidates(db)
    rules = await _diet_rules(data.dietary, user, db)

    suggestions: List[CanCookSuggestion] = []
    for recipe in recipes:
        needed = canonical_ingredients.recipe_ingredients(recipe.ingredients)
        if needed and all(ing in pantry for ing in needed) and dietary.recipe_ok(needed, rules):
            suggestions.append(CanCookSuggestion(
                id=recipe.id,
                title=recipe.title,
                image_url=recipe.image_url,
                cuisine=recipe.cuisine,
                ingredient_count=len(needed),
            ))

    suggestions.sort(key=lambda x: x.ingredient_count, reverse=True)
    return suggestions[:10]


@router.post("/grocery-suggestions", response_model=List[GrocerySuggestion])
async def grocery_suggestions(
    data: GrocerySuggestionRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_optional_user_dep),
):
    """Ingredients worth buying (FR45-FR48). For every recipe that respects the
    user's diet, the canonical ingredients not in the pantry are "missing". An
    ingredient that is the ONLY thing missing from a recipe unlocks it. Ranked by
    recipes unlocked, then by recipes it brings within one ingredient."""
    pantry = {c for c in (canonical_ingredients.pantry_item(i) for i in data.ingredients) if c}
    if not pantry:
        return []
    on_list = {c for c in (_canon_any(s) for s in data.shopping) if c}
    rules = await _diet_rules(data.dietary, user, db)

    unlocks: dict = {}
    closer: dict = {}
    for recipe in await _match_candidates(db):
        needed = canonical_ingredients.recipe_ingredients(recipe.ingredients)
        if not needed or not dietary.recipe_ok(needed, rules):
            continue
        missing = [i for i in needed if i not in pantry]
        if len(missing) == 1:
            unlocks.setdefault(missing[0], []).append(GroceryRecipe(id=recipe.id, title=recipe.title))
        elif len(missing) == 2:
            for m in missing:
                closer[m] = closer.get(m, 0) + 1

    names = set(unlocks) | {n for n, c in closer.items() if c >= 2}
    ranked = sorted(names, key=lambda n: (-len(unlocks.get(n, [])), -closer.get(n, 0), n))
    return [GrocerySuggestion(
        name=n,
        category=dietary.category(n),
        unlocks=len(unlocks.get(n, [])),
        closer=closer.get(n, 0),
        on_list=n in on_list,
        recipes=unlocks.get(n, [])[:3],
    ) for n in ranked[:10]]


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
            ing_norm = normalize_title(ing)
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
    run_neo4j_transaction(queries)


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
                    ing_norm = normalize_title(ing)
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
    run_neo4j_transaction(queries)




@router.post("", response_model=RecipeResponse, status_code=201)
async def create_recipe(
    data: RecipeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    _match_cache["at"] = 0.0  # recipe list changed: rematch
    """
    User submits a new recipe.
    Saves to PostgreSQL AND updates Neo4j graph with Concept-Versioning structure.
    """
    # 1. Save to PostgreSQL
    normalized_title_val = normalize_title(data.title)
    new_recipe = Recipe(
        title=normalized_title_val,
        description=data.description,
        cuisine=data.cuisine,
        difficulty=data.difficulty,
        prep_time=data.prep_time,
        cook_time=data.cook_time,
        servings=data.servings,
        ingredients=[normalize_title(ing) for ing in data.ingredients if normalize_title(ing)],
        steps=data.steps,
        tags=data.tags,
        image_url=data.image_url,
        source="user",
        contributor_id=current_user.id,
    )
    db.add(new_recipe)
    
    try:
        await db.flush()
        # 2. Add to Neo4j graph using unified sync function
        await sync_recipe_to_neo4j(new_recipe, db)
        await db.commit()
    except Exception as e:
        await db.rollback()
        raise e

    await db.refresh(new_recipe)
    return new_recipe


@router.put("/{recipe_id}", response_model=RecipeResponse)
async def update_recipe(
    recipe_id: int,
    data: RecipeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    _match_cache["at"] = 0.0  # recipe list changed: rematch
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
    normalized_ingredients = [normalize_title(ing) for ing in data.ingredients if normalize_title(ing)]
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
    recipe.steps = data.steps
    recipe.tags = data.tags
    recipe.image_url = data.image_url

    try:
        await db.flush()
        # If key details changed, synchronize to Neo4j
        if recipe_updated:
            await sync_recipe_to_neo4j(recipe, db, old_title=old_title)
        await db.commit()
    except Exception as e:
        await db.rollback()
        raise e

    await db.refresh(recipe)
    return recipe


@router.delete("/{recipe_id}", status_code=204)
async def delete_recipe(
    recipe_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    _match_cache["at"] = 0.0  # recipe list changed: rematch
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
        # 1. Clean up Neo4j atomically
        await cleanup_deleted_recipe_in_neo4j(recipe.id, recipe.title, db)
        
        # 2. Delete in PostgreSQL
        await db.delete(recipe)
        await db.commit()
    except Exception as e:
        await db.rollback()
        raise e

    return None