from collections import Counter
from typing import Optional

from fastapi import APIRouter, Depends
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_current_user_dep
from app.core.taste import (
    TOP_INGREDIENTS, clean_cuisine, display_names, graph_ingredients,
    ingredient_keys, main_group, pick_signature,
)
from app.db.session import get_db
from app.core.streak import current_streak
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import SavedRecipe
from app.models.user import Profile, User
from app.routers.posts import POPULAR, build_for_you_ranking
from app.services.canonical_ingredients import recipe_ingredients

router = APIRouter(prefix="/profile/stats", tags=["Dashboard"])

TRY_NEXT_MAX = 40


def _clean(ingredients) -> list:
    """Clean names, also for a whole line like "2 cawan santan"."""
    return recipe_ingredients(ingredients, staples=())


def _counts(counter: Counter, names: dict = None) -> list:
    rows = sorted(counter.items(), key=lambda x: (-x[1], x[0]))
    return [{"name": names[k] if names else k, "count": n} for k, n in rows]


async def _posted_ids(db: AsyncSession, user: User) -> set:
    """Recipes I added, or shared in a post."""
    return set((await db.execute(
        select(Recipe.id).where(or_(
            Recipe.contributor_id == user.id,
            Recipe.id.in_(select(Post.recipe_id).where(Post.posted_by_id == user.id)),
        )))).scalars())


@router.get("")
async def my_stats(
    cuisine: Optional[str] = None,
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    """
    Dashboard statistics from the recipes I saved or posted (FR55).
    ?cuisine=Malaysian gives the same figures for one cuisine (FR57).
    Read from PostgreSQL only, so it works without Neo4j.
    """
    saved_ids = set((await db.execute(
        select(SavedRecipe.recipe_id).where(SavedRecipe.user_id == current_user.id))).scalars())
    posted_ids = await _posted_ids(db, current_user)
    streak_row = (await db.execute(
        select(Profile.cooking_streak, Profile.last_checkin_date)
        .where(Profile.user_id == current_user.id))).first()
    streak = current_streak(*streak_row) if streak_row else 0

    everything = (await db.execute(select(
        Recipe.id, Recipe.title, Recipe.image_url, Recipe.cuisine,
        Recipe.ingredients, Recipe.tags).order_by(Recipe.id))).all()
    lines = {r.id: _clean(r.ingredients) for r in everything}
    names = display_names(lines.values())
    mine_all = [r for r in everything if r.id in saved_ids or r.id in posted_ids]

    wanted = (cuisine or "").strip().lower()

    def in_filter(r) -> bool:
        return not wanted or (clean_cuisine(r.cuisine) or "").lower() == wanted

    pool = [r for r in mine_all if in_filter(r)]
    keys = {i: ingredient_keys(recipe_names) for i, recipe_names in lines.items()}
    mine = Counter(k for r in pool for k in keys[r.id])
    everyone = Counter(k for r in everything for k in keys[r.id])
    signature = pick_signature(mine, len(pool), everyone, len(everything)) if pool else None

    top = _counts(mine, names)
    cuisines_pool = _counts(Counter(c for r in pool if (c := clean_cuisine(r.cuisine))))
    return {
        # Same keys as the mobile app's dashboard
        "cuisine_filter": cuisines_pool[0]["name"] if wanted and cuisines_pool else cuisine,
        "has_data": len(pool) > 0,
        "saved_count": sum(1 for r in pool if r.id in saved_ids),
        "posted_count": sum(1 for r in pool if r.id in posted_ids),
        "top_ingredient": top[0]["name"] if top else None,
        "top_ingredients": top[:TOP_INGREDIENTS],
        "favourite_cuisine": cuisines_pool[0]["name"] if cuisines_pool else None,
        "cuisines": _counts(Counter(c for r in mine_all if (c := clean_cuisine(r.cuisine)))),
        "main_ingredients": _counts(Counter(main_group(lines[r.id], r.tags) for r in pool)),
        "cooking_streak": streak or 0,
        # Added for the web dashboard
        "total_recipes": len(pool),
        "all_total": len(mine_all),
        "favourite_cuisine_count": cuisines_pool[0]["count"] if cuisines_pool else 0,
        "signature": {
            "name": names[signature],
            "count": mine[signature],
            "everyone_percent": round(100 * everyone[signature] / len(everything)),
        } if signature else None,
        "graph_ingredients": [names[k] for k in graph_ingredients(
            mine, everyone, len(everything), signature)],
        "recipes": [{
            "id": r.id,
            "title": r.title,
            "image_url": r.image_url,
            "cuisine": clean_cuisine(r.cuisine),
            "saved": r.id in saved_ids,
            "posted": r.id in posted_ids,
            "ingredients": [names[k] for k in keys[r.id]],
        } for r in pool],
    }


@router.get("/try-next")
async def my_try_next(
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    """
    Recipes from my For You list that I do not have yet, best first: the
    predicted links of the dashboard graph. Popular posts are only used when
    there is no personal result, also when Neo4j is not available.
    """
    ranking = await build_for_you_ranking(db, None, current_user)
    personal = [x for x in ranking if x[1] != POPULAR]
    posted = await _posted_ids(db, current_user)
    names = display_names(map(_clean, (await db.execute(select(Recipe.ingredients))).scalars()))
    return {
        "personal": bool(personal),
        "recipes": [{
            "id": p.recipe_id,
            "title": p.recipe.title,
            "image_url": p.recipe.image_url or p.cover_photo_url,
            "cuisine": clean_cuisine(p.recipe.cuisine),
            "reason": reason,
            "ingredients": [names[k] for k in ingredient_keys(_clean(p.recipe.ingredients))],
        } for p, reason, _ in (personal or ranking) if p.recipe_id not in posted][:TRY_NEXT_MAX],
    }
