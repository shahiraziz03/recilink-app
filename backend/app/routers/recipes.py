from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_, cast, String, delete as sa_delete
from typing import List, Optional, Union
from pydantic import BaseModel
from datetime import datetime
import time
import asyncio

from app.db.avatars import avatar_urls
from app.db.session import get_db, SessionLocal
from app.core.ingredient_names import BASICS, basic_name, ingredient_name, ingredient_names, names_also_called, with_names
from app.db.neo4j import normalize_title
from app.db.graph import read_graph, write_graph
from app.db.graph_sync import add_job, wake_worker
from app.models.recipe import Recipe
from app.models.post import Post
from app.services import canonical_ingredients, dietary, ingredient_parser
from app.models.user import User
from app.models.social import SavedRecipe, Comment
from app.core.security import get_current_user_dep, get_optional_user_dep
from app.models.user import Profile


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
    # Filled by services/ingredient_parser.py when the details come from parsing
    # a free-text line; the web's own form leaves them empty.
    raw: Optional[str] = None                             # the original line
    quantity_max: Optional[Union[float, int]] = None      # "5-6 ulas" -> 5 to 6
    group: Optional[str] = None                           # "For the sambal: ..."


def _ingredient_details(lines: list, given) -> Optional[list]:
    """Structured ingredients to store. Amounts the user entered in separate
    fields (the web form) are kept as they are; otherwise the free-text lines
    are parsed once here, so every client gets the same structure."""
    rows = [item.model_dump() if hasattr(item, "model_dump") else item for item in (given or [])]
    if any(r.get("quantity") is not None for r in rows):
        rows = with_names(rows)
        # the mobile app finds the amount of a line by its text
        return [{**r, "raw": r.get("raw") or r["name"]} for r in rows]
    parsed = ingredient_parser.parse_ingredients(lines)
    return parsed or None


def details_after_edit(lines: list, old) -> Optional[list]:
    """The details after an edit that only sends the ingredient lines (the web feed):
    a line that is still there keeps its amount, a new line is parsed."""
    known = {d.get("raw") or d.get("name"): d for d in old or []}
    return [known.get(line) or ingredient_parser.parse_line(line) for line in lines] or None


def details_from_form(given: list) -> Optional[list]:
    """The details from the web's edit page: one row per ingredient, with the
    amount in its own box. A row without an amount may have it in the text."""
    rows = []
    for item in given:
        row = item.model_dump()
        if row["raw"] is None and row["quantity"] is None:
            row = ingredient_parser.parse_line(row["name"])
        rows.append({**row, "name": ingredient_name(row["name"]), "raw": ingredient_name(row["raw"] or row["name"])})
    return rows or None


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
    all_ingredients: Optional[list] = None  # every line, for editing the recipe (mobile)
    ingredient_details: Optional[List[IngredientDetail]] = None  # quantities (web)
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
        resp.all_ingredients = list(r.ingredients or [])
        resp.ingredients = canonical_ingredients.visible_ingredients(r.ingredients)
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
    # Diets to respect (FR40). None = use the signed-in user's saved preferences (FR19).
    dietary: Optional[List[str]] = None
    all_matches: bool = False       # the web Grocery page, see /match

class MatchSuggestion(BaseModel):
    id: int
    title: str
    image_url: Optional[str]
    cuisine: Optional[str] = None
    missing_ingredients: List[str]
    missing_count: int
    match_percent: int = 0          # share of the recipe's ingredients already at home (FR43)
    have_count: int = 0             # ingredients of the recipe that are at home, without basics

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
    limit: Optional[int] = Query(None, ge=1, le=500, description="cap results; mobile sends 60"),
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
    if limit:
        recipes = recipes[:limit]
    return await _enrich(recipes, db)


# Pantry matching only needs four columns of every recipe. The remote database
# is slow to answer (seconds per query), so the list is kept in memory: loaded
# once at startup, shared by /match and /can-cook, refreshed every 10 minutes
# and cleared whenever a recipe is created, edited or deleted.
_MATCH_TTL = 600  # seconds
_match_cache: dict = {"at": 0.0, "rows": [], "version": 0}
_match_lock = asyncio.Lock()


async def _match_candidates(db: AsyncSession):
    if time.time() - _match_cache["at"] < _MATCH_TTL:
        return _match_cache["rows"]
    async with _match_lock:  # concurrent callers wait for one query
        if time.time() - _match_cache["at"] < _MATCH_TTL:
            return _match_cache["rows"]
        version = _match_cache["version"]
        result = await db.execute(
            select(Recipe.id, Recipe.title, Recipe.image_url, Recipe.ingredients, Recipe.cuisine)
        )
        rows = result.all()
        if version == _match_cache["version"]:  # nothing changed while reading
            _match_cache.update(at=time.time(), rows=rows)
        return rows


def recipes_changed() -> None:
    """Call after the commit, so the next list has the change."""
    _match_cache.update(at=0.0, version=_match_cache["version"] + 1)
    canonical_ingredients.names_changed()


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


async def _diet_check(requested: Optional[List[str]], user, db: AsyncSession):
    """
    fits(ingredient lines, canonical names): does a recipe fit the diets in the
    request, or else the signed-in user's saved ones? It must pass the word lists
    of both core/dietary.py (also used by For You and search) and
    services/dietary.py, so a diet means the same on every page.
    """
    if requested is None and user is not None:
        prof = (await db.execute(select(Profile).where(Profile.user_id == user.id))).scalar_one_or_none()
        requested = prof.dietary_preferences if prof else None
    diets = [d.strip().lower() for d in requested or [] if d and d.strip()]
    rules = dietary.active_rules(diets)
    return lambda lines, needed: not diets or (
        dietary.recipe_ok(needed, rules) and passes_dietary_filter(lines or [], diets))


def _all_matches(at_home_items: List[str], recipes, fits_diet) -> List[MatchSuggestion]:
    """The ranking of the web Grocery page, see /match."""
    names = {canonical_ingredients.exact_name(i) for i in at_home_items}
    at_home = {basic_name(n) for n in names - BASICS} - {""}
    if not at_home:
        return []
    found = []
    for recipe in recipes:
        needed = canonical_ingredients.recipe_ingredients(recipe.ingredients, staples=BASICS)
        missing = [ing for ing in needed if basic_name(ing) not in at_home]
        used = len(needed) - len(missing)
        if not used or not fits_diet(recipe.ingredients, needed):
            continue
        needs = {basic_name(i) for i in needed}
        jaccard = len(needs & at_home) / len(needs | at_home)
        found.append((bool(missing), -jaccard, len(missing), recipe.id, MatchSuggestion(
            id=recipe.id,
            title=recipe.title,
            image_url=recipe.image_url,
            cuisine=recipe.cuisine,
            missing_ingredients=missing,
            missing_count=len(missing),
            match_percent=round(used / len(needed) * 100),
            have_count=used,
        )))
    found.sort(key=lambda row: row[:4])
    return [row[4] for row in found[:12]]


def _canon_any(text: str) -> Optional[str]:
    """Canonical name for a recipe line or a free-typed pantry/shopping item."""
    return canonical_ingredients.recipe_ingredient(text) or canonical_ingredients.pantry_item(text)


@router.post("/ingredient-status", response_model=List[IngredientStatus])
async def ingredient_status(data: IngredientStatusRequest):
    """For each recipe ingredient line, say whether the user already has it at
    home or already has it on their shopping list. Uses the same canonical
    matching as /match and /can-cook, so "santan" at home covers
    "1 box coconut milk". Pure computation, no database access."""
    at_home = canonical_ingredients.pantry_keys(data.pantry)  # compared by match_key
    on_list = {canonical_ingredients.match_key(c) for c in (_canon_any(s) for s in data.shopping) if c}
    pantry_text = {p.strip().lower() for p in data.pantry}
    list_text = {s.strip().lower() for s in data.shopping}
    out = []
    for line in data.lines:
        canon = canonical_ingredients.recipe_ingredient(line)
        low = line.strip().lower()
        out.append(IngredientStatus(
            canonical=canon,
            at_home=(canonical_ingredients.match_key(canon) in at_home) if canon else low in pantry_text,
            on_list=(canonical_ingredients.match_key(canon) in on_list) if canon else low in list_text,
        ))
    return out


@router.post("/match", response_model=List[MatchSuggestion])
async def match_recipes(
    data: IngredientMatchRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_optional_user_dep),
):
    """
    Recipes the user can almost cook, best match first.

    Mobile (default): recipes with 1 to 3 ingredients missing. What can be cooked
    now comes from /can-cook. Fewest missing first, then the share of the recipe
    that is at home.

    Web Grocery page (all_matches): every recipe that uses at least one thing the
    user has. Recipes with nothing missing first, then by the Jaccard similarity
    of the two ingredient lists, the same as on the Recommendations page.

    Both compare canonical ingredients (services/canonical_ingredients), so
    "santan" in the pantry covers "2 cawan santan pekat" in a recipe, and "egg"
    does not cover "eggplant".
    """
    recipes = await _match_candidates(db)
    fits_diet = await _diet_check(data.dietary, user, db)
    if data.all_matches:
        return _all_matches(data.ingredients, recipes, fits_diet)

    pantry = canonical_ingredients.pantry_keys(data.ingredients)  # compared by match_key
    if not pantry:
        return []

    scored = []
    for recipe in recipes:
        needed = canonical_ingredients.recipe_ingredients(recipe.ingredients)
        if not needed or not fits_diet(recipe.ingredients, needed):
            continue
        missing = [ing for ing in needed if canonical_ingredients.match_key(ing) not in pantry]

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
                have_count=len(needed) - len(missing),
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
    pantry = canonical_ingredients.pantry_keys(data.ingredients)  # compared by match_key
    if not pantry:
        return []

    recipes = await _match_candidates(db)
    fits_diet = await _diet_check(data.dietary, user, db)

    suggestions: List[CanCookSuggestion] = []
    for recipe in recipes:
        needed = canonical_ingredients.recipe_ingredients(recipe.ingredients)
        if needed and all(canonical_ingredients.match_key(ing) in pantry for ing in needed) \
                and fits_diet(recipe.ingredients, needed):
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
    # Keys, so "tomato" and "tomatoes" are one suggestion and count together
    pantry = canonical_ingredients.pantry_keys(data.ingredients)
    if not pantry:
        return []
    on_list = {canonical_ingredients.match_key(c) for c in (_canon_any(s) for s in data.shopping) if c}
    fits_diet = await _diet_check(data.dietary, user, db)
    unlocks: dict = {}
    closer: dict = {}
    spelling: dict = {}  # key -> how often each canonical name is used, to pick the label
    for recipe in await _match_candidates(db):
        needed = canonical_ingredients.recipe_ingredients(recipe.ingredients)
        if not needed or not fits_diet(recipe.ingredients, needed):
            continue
        missing = {}
        for ing in needed:
            key = canonical_ingredients.match_key(ing)
            if key not in pantry:
                missing.setdefault(key, ing)
        for key, ing in missing.items():
            spelling.setdefault(key, {}).setdefault(ing, 0)
            spelling[key][ing] += 1
        if len(missing) == 1:
            unlocks.setdefault(next(iter(missing)), []).append(GroceryRecipe(id=recipe.id, title=recipe.title))
        elif len(missing) == 2:
            for key in missing:
                closer[key] = closer.get(key, 0) + 1
    keys = set(unlocks) | {k for k, c in closer.items() if c >= 2}
    label = {k: max(spelling[k].items(), key=lambda kv: (kv[1], -len(kv[0])))[0] for k in keys}
    ranked = sorted(keys, key=lambda k: (-len(unlocks.get(k, [])), -closer.get(k, 0), label[k]))
    return [GrocerySuggestion(
        name=label[k],
        category=dietary.category(label[k]),
        unlocks=len(unlocks.get(k, [])),
        closer=closer.get(k, 0),
        on_list=k in on_list,
        recipes=unlocks.get(k, [])[:3],
    ) for k in ranked[:10]]


@router.get("/{recipe_id}", response_model=RecipeResponse)
async def get_recipe(recipe_id: int, db: AsyncSession = Depends(get_db)):
    """Get single recipe detail by ID."""
    result = await db.execute(select(Recipe).where(Recipe.id == recipe_id))
    recipe = result.scalar_one_or_none()
    if not recipe:
        raise HTTPException(status_code=404, detail="Recipe not found")
    enriched = await _enrich([recipe], db)
    return enriched[0]


async def _concept_ingredients(*concept_names: str) -> set[str]:
    """Raw ingredient names currently linked to these DishConcepts in Neo4j."""
    names = [n for n in concept_names if n]
    if not names:
        return set()
    rows = await read_graph(
        "MATCH (c:DishConcept)-[:CONTAINS]->(i:Ingredient) WHERE c.name IN $names "
        "RETURN DISTINCT i.name AS name", names=names)
    return {r["name"] for r in rows}


def _link_ingredients_queries(concept_name: str, ingredients: set[str]) -> list:
    """One query instead of one per ingredient (each is a network round trip).
    A whole line ("2 cawan santan pekat") is also linked to its clean name
    ("coconut milk"), so the graph queries find the recipe right away."""
    clean = {name: canonical_ingredients.recipe_ingredient(name) for name in ingredients}
    return [(
        """
        UNWIND $names AS name
        MERGE (i:Ingredient {name: name})
        WITH i
        MATCH (c:DishConcept {name: $concept_name})
        MERGE (c)-[:CONTAINS]->(i)
        """,
        {"names": sorted(ingredients), "concept_name": concept_name},
    ), (
        """
        UNWIND $lines AS line
        MATCH (i:Ingredient {name: line.name})
        WHERE NOT (i)-[:NORMALIZES_TO]->()
        MERGE (clean:CanonicalIngredient {name: line.clean})
        MERGE (i)-[:NORMALIZES_TO]->(clean)
        """,
        {"lines": [{"name": n, "clean": c} for n, c in sorted(clean.items()) if c and c != n]},
    )]


def _local_cooccurrence_queries(touched: set[str]) -> list:
    """Recompute the raw (Ingredient)-[:CO_OCCURS]->(Ingredient) pairs that a
    recipe change can affect, instead of deleting and rebuilding all of them.
    A pair's frequency is the number of DishConcepts containing both, so it can
    only change when both ingredients belong to the changed recipe (old or new
    version): recomputing the pairs inside `touched` gives exactly what a full
    rebuild would. Canonical pairs (CanonicalIngredient) are never touched."""
    names = sorted(touched)
    if not names:
        return []
    return [
        ("""
         MATCH (a:Ingredient)-[co:CO_OCCURS]->(b:Ingredient)
         WHERE a.name IN $names AND b.name IN $names
         DELETE co
         """, {"names": names}),
        ("""
         MATCH (c:DishConcept)-[:CONTAINS]->(i1:Ingredient) WHERE i1.name IN $names
         MATCH (c)-[:CONTAINS]->(i2:Ingredient) WHERE i2.name IN $names AND i1 <> i2
         WITH i1, i2, count(DISTINCT c) AS f
         MERGE (i1)-[co:CO_OCCURS]->(i2)
         SET co.frequency = f
         """, {"names": names}),
        ("""
         MATCH (i:Ingredient) WHERE i.name IN $names AND NOT ()-[:CONTAINS]->(i)
         DETACH DELETE i
         """, {"names": names}),
        ("""
         MATCH (clean:CanonicalIngredient) WHERE NOT (clean)--()
         DELETE clean
         """, {}),
    ]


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
        select(Recipe).where(func.lower(Recipe.title) == recipe.title.lower())
    )
    concept_recipes = concept_recipes_result.scalars().all()
    
    all_ingredients = set()
    for r in concept_recipes:
        for ing in (r.ingredients or []):
            ing_norm = ingredient_name(ing)
            if ing_norm:
                all_ingredients.add(ing_norm)

    # Ingredients linked before this change (this concept, and the old one on a rename)
    old_ingredients = await _concept_ingredients(concept_name, normalize_title(old_title) if old_title else "")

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
    queries.extend(_link_ingredients_queries(concept_name, all_ingredients))

    # G + H. Update co-occurrence pairs and orphans for the affected ingredients only
    queries.extend(_local_cooccurrence_queries(old_ingredients | all_ingredients))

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
        select(Recipe).where(func.lower(Recipe.title) == title.lower(), Recipe.id != recipe_id)
    )
    remaining_recipes = concept_recipes_result.scalars().all()
    old_ingredients = await _concept_ingredients(concept_name)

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

        # B2. The title-keyed Recipe node (used by saves, likes and link
        # prediction) is shared by recipes with the same title: remove it, with
        # its SAVED / LIKED / CONTAINS links, only when no such recipe is left.
        if not remaining_recipes:
            queries.append((
                """
                MATCH (r:Recipe) WHERE r.name IS NOT NULL AND toLower(trim(r.name)) = $concept_name
                DETACH DELETE r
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
            queries.extend(_link_ingredients_queries(concept_name, all_ingredients))

        # D + E. Update co-occurrence pairs and orphans for the affected ingredients only
        queries.extend(_local_cooccurrence_queries(old_ingredients))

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
    lines = ingredient_names(data.ingredients)

    new_recipe = Recipe(
        title=normalized_title_val,
        description=data.description,
        cuisine=data.cuisine,
        difficulty=data.difficulty,
        prep_time=data.prep_time,
        cook_time=data.cook_time,
        servings=data.servings,
        ingredients=lines,
        ingredient_details=_ingredient_details(lines, data.ingredient_details),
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
    recipes_changed()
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
    lines = ingredient_names(data.ingredients)
    if (recipe.title != normalized_new_title or 
        recipe.cuisine != data.cuisine or 
        recipe.difficulty != data.difficulty or 
        recipe.ingredients != lines):
        recipe_updated = True

    recipe.title = normalized_new_title
    recipe.description = data.description
    recipe.cuisine = data.cuisine
    recipe.difficulty = data.difficulty
    recipe.prep_time = data.prep_time
    recipe.cook_time = data.cook_time
    recipe.servings = data.servings
    recipe.ingredients = lines
    # Parse again on every edit so the details never drift from the lines
    recipe.ingredient_details = _ingredient_details(lines, data.ingredient_details)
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
    recipes_changed()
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
        # posts.recipe_id has no ON DELETE CASCADE, so the recipe's community posts
        # go first (their likes cascade in the DB); saves, comments and ratings
        # cascade from the recipe itself. Neo4j is cleaned up in the background.
        await db.execute(sa_delete(Post).where(Post.recipe_id == recipe.id))
        add_job(db, "recipe_deleted", recipe.id, title=recipe.title)
        await db.delete(recipe)
        await db.commit()
    except Exception as e:
        await db.rollback()
        raise e
    wake_worker()
    recipes_changed()

    return None
