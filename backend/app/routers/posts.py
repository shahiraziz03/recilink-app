from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from collections import Counter
from bisect import bisect_left, bisect_right
from typing import Annotated, List, Optional
from pydantic import BaseModel, field_validator

from app.db.avatars import avatar_urls
from app.db.session import get_db
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.user import User
from app.models.social import SavedRecipe, Comment, Follow, PostLike
from app.schemas.post import PostCreate, PostResponse, RecipeInPost, AuthorInPost
from app.core.security import get_current_user_dep, get_optional_user_dep
from neo4j import Session
from app.db.neo4j import (
    normalize_title, get_personalized_recipe_scores, get_link_prediction_scores,
    get_follow_and_cuisine_signals, for_you_signals,
)
from app.core.food_match import food_match, food_profile, food_reason
from app.core.ingredient_names import ingredient_names
from app.db.graph import GraphUnavailable, run_graph
from app.db.graph_sync import add_job, wake_worker
from app.routers.recipes import IngredientDetail, details_after_edit, details_from_form, passes_dietary_filter, recipes_changed
from app.services.canonical_ingredients import recipe_ingredients
from app.models.user import Profile

import re

def video_thumbnail_url(video_url: str) -> str | None:
    """Cloudinary returns a frame as an image if the video URL ends in .jpg."""
    if not video_url or "/video/upload/" not in video_url:
        return None
    return re.sub(r"\.[A-Za-z0-9]+$", ".jpg", video_url)

router = APIRouter(prefix="/posts", tags=["Community Posts"])


async def _enrich_posts(posts: list, db: AsyncSession, current_user_id: Optional[int] = None) -> List[PostResponse]:
    """Attach saves_count, comments_count, likes_count, is_liked, and contributor_username to embedded recipes."""
    if not posts:
        return []

    post_ids    = [p.id for p in posts]
    recipe_ids  = [p.recipe_id for p in posts]

    saves_rows = await db.execute(
        select(SavedRecipe.recipe_id, func.count(SavedRecipe.id).label("cnt"))
        .where(SavedRecipe.recipe_id.in_(recipe_ids))
        .group_by(SavedRecipe.recipe_id)
    )
    saves_map = {row.recipe_id: row.cnt for row in saves_rows}

    comments_rows = await db.execute(
        select(Comment.recipe_id, func.count(Comment.id).label("cnt"))
        .where(Comment.recipe_id.in_(recipe_ids))
        .group_by(Comment.recipe_id)
    )
    comments_map = {row.recipe_id: row.cnt for row in comments_rows}

    # Likes count per post
    likes_rows = await db.execute(
        select(PostLike.post_id, func.count(PostLike.id).label("cnt"))
        .where(PostLike.post_id.in_(post_ids))
        .group_by(PostLike.post_id)
    )
    likes_map = {row.post_id: row.cnt for row in likes_rows}

    # Did current user like each post?
    liked_post_ids = set()
    if current_user_id:
        liked_rows = await db.execute(
            select(PostLike.post_id)
            .where(PostLike.post_id.in_(post_ids), PostLike.user_id == current_user_id)
        )
        liked_post_ids = {row.post_id for row in liked_rows}

    contributor_ids = list({p.recipe.contributor_id for p in posts if p.recipe and p.recipe.contributor_id})
    users_map: dict = {}
    if contributor_ids:
        users_rows = await db.execute(select(User).where(User.id.in_(contributor_ids)))
        users_map = {u.id: u.username for u in users_rows.scalars()}

    avatars = await avatar_urls(db, [p.posted_by_id for p in posts])

    result = []
    for post in posts:
        r = post.recipe
        recipe_data = RecipeInPost(
            id=r.id,
            title=r.title,
            description=r.description,
            cuisine=r.cuisine,
            difficulty=r.difficulty,
            prep_time=r.prep_time,
            cook_time=r.cook_time,
            image_url=r.image_url,
            ingredients=r.ingredients or [],
            steps=r.steps or [],
            tags=r.tags,
            contributor_id=r.contributor_id,
            contributor_username=users_map.get(r.contributor_id) if r.contributor_id else None,
            saves_count=saves_map.get(r.id, 0),
            comments_count=comments_map.get(r.id, 0),
        )
        result.append(PostResponse(
            id=post.id,
            caption=post.caption,
            cover_photo_url=post.cover_photo_url,
            video_url=post.video_url,
            created_at=post.created_at,
            likes_count=likes_map.get(post.id, 0),
            is_liked=post.id in liked_post_ids,
            recipe=recipe_data,
            posted_by=AuthorInPost(
                id=post.posted_by.id,
                username=post.posted_by.username,
                avatar_url=avatars.get(post.posted_by_id),
            ),
        ))
    return result


# ── GET /api/v1/posts  ────────────────────────────────────────────────────────

@router.get("", response_model=List[PostResponse])
async def get_community_feed(
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user_dep),
):
    """Community feed — returns all posts newest-first with enriched recipe data."""
    result = await db.execute(
        select(Post)
        .options(selectinload(Post.recipe), selectinload(Post.posted_by))
        .order_by(Post.created_at.desc())
    )
    posts = result.scalars().all()
    return await _enrich_posts(posts, db, current_user_id=current_user.id if current_user else None)

# ── GET /api/v1/posts/cuisines  ───────────────────────────────────────────────

@router.get("/cuisines", response_model=List[str])
async def get_post_cuisines(db: AsyncSession = Depends(get_db)):
    """Cuisines that have posts, most posts first. For the buttons above the feed."""
    n = func.count(Post.id)
    result = await db.execute(
        select(Recipe.cuisine)
        .join(Post, Post.recipe_id == Recipe.id)
        .where(Recipe.cuisine.is_not(None), Recipe.cuisine.not_in(["", "General"]))
        .group_by(Recipe.cuisine)
        .order_by(n.desc(), Recipe.cuisine)
    )
    return list(result.scalars())


# ── GET /api/v1/posts/trending  ───────────────────────────────────────────────

@router.get("/trending", response_model=List[PostResponse])
async def get_trending_posts(
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user_dep),
):
    """Trending feed — posts sorted by likes + comments count (most popular first)."""
    likes_subq = (
        select(PostLike.post_id, func.count(PostLike.id).label("lc"))
        .group_by(PostLike.post_id)
        .subquery()
    )
    comments_subq = (
        select(Comment.recipe_id, func.count(Comment.id).label("cc"))
        .group_by(Comment.recipe_id)
        .subquery()
    )
    result = await db.execute(
        select(Post)
        .outerjoin(likes_subq, likes_subq.c.post_id == Post.id)
        .outerjoin(comments_subq, comments_subq.c.recipe_id == Post.recipe_id)
        .options(selectinload(Post.recipe), selectinload(Post.posted_by))
        .order_by(
            (func.coalesce(likes_subq.c.lc, 0) + func.coalesce(comments_subq.c.cc, 0)).desc(),
            Post.created_at.desc()
        )
        .limit(50)
    )
    posts = result.scalars().all()
    return await _enrich_posts(posts, db, current_user_id=current_user.id if current_user else None)


# ── GET /api/v1/posts/feed/following  ─────────────────────────────────────────

@router.get("/feed/following", response_model=List[PostResponse])
async def get_following_feed(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    """Following feed — posts only from users the current user follows."""
    following_ids_result = await db.execute(
        select(Follow.following_id).where(Follow.follower_id == current_user.id)
    )
    following_ids = [row.following_id for row in following_ids_result]

    if not following_ids:
        return []

    result = await db.execute(
        select(Post)
        .where(Post.posted_by_id.in_(following_ids))
        .options(selectinload(Post.recipe), selectinload(Post.posted_by))
        .order_by(Post.created_at.desc())
        .limit(50)
    )
    posts = result.scalars().all()
    return await _enrich_posts(posts, db, current_user_id=current_user.id)


# ── GET /api/v1/posts/feed/personalized  ─────────────────────────────────────

MIN_FOR_YOU_CARDS = 6


async def _popular_posts(db: AsyncSession, user: User, skip_recipe_ids: set, limit: int):
    """Most liked posts the user has not saved or liked, within their diet."""
    profile = (await db.execute(
        select(Profile).where(Profile.user_id == user.id))).scalar_one_or_none()
    prefs = (profile.dietary_preferences or []) if profile else []

    saved = select(SavedRecipe.recipe_id).where(SavedRecipe.user_id == user.id)
    liked = (select(Post.recipe_id).join(PostLike, PostLike.post_id == Post.id)
             .where(PostLike.user_id == user.id))
    likes = (select(PostLike.post_id, func.count(PostLike.id).label("cnt"))
             .group_by(PostLike.post_id).subquery())
    result = await db.execute(
        select(Post)
        .outerjoin(likes, likes.c.post_id == Post.id)
        .where(Post.posted_by_id != user.id,
               Post.recipe_id.not_in(saved),
               Post.recipe_id.not_in(liked))
        .options(selectinload(Post.recipe), selectinload(Post.posted_by))
        .order_by(func.coalesce(likes.c.cnt, 0).desc(), Post.created_at.desc())
    )

    picked, seen = [], set(skip_recipe_ids)
    for post in result.scalars():
        if len(picked) >= limit:
            break
        if post.recipe_id in seen or not passes_dietary_filter(post.recipe.ingredients or [], prefs):
            continue
        seen.add(post.recipe_id)
        picked.append(post)

    enriched = await _enrich_posts(picked, db, current_user_id=user.id)
    for p in enriched:
        p.reason = POPULAR
    return enriched


# ── For You ranking (link prediction + food) ────────────────────────────────
#
# Score for a recipe:
#   trust x Adamic-Adar / user's max Adamic-Adar  (0 to 1, who else has it)
#     trust = n / (n + 3), n = recipes the user saved or liked. With 3 saves it
#     is too early to say who cooks like you (50%), with 30 it is clear (91%).
#   + food match                                  (0 to 1, what is in it)
#     the best match with a recipe the user saved or liked, core/food_match.py
#   + 0.3 x followed users who have it / max      (0 to 0.3)
#   + cuisine bonus 0.2 / 0.1 / 0.05 for the user's top 3 cuisines
# Ties: Common Neighbours, then title. One post per recipe, newest post.
# Then every other post the user can see, most liked first (POPULAR).

FOR_YOU_TRUST = 3          # 0 = always trust link prediction fully
FOR_YOU_FOLLOW_WEIGHT = 0.3
FOR_YOU_CUISINE_BONUS = [0.2, 0.1, 0.05]
FOR_YOU_FOOD_WEIGHT = 1.0  # 0 = without the food part
FOOD_MATCH_MIN = 0.25      # a lower match is not a reason to recommend something

POPULAR = "Popular on ReciLink"


def card_reasons(signals: list) -> list:
    """
    One reason per card. signals: [(cooks, aa, follows, match, why_food)].

    Every reason that is given is true. Most cards have more than one, so the
    card shows the one that is most special about it: the signal that is higher
    here than on most of the user's other cards. A signal that nearly every card
    has says nothing (follow two busy people and they have saved almost all).
    """
    def place(column):
        values = sorted(row[column] for row in signals)
        # 1 = higher than all other cards, 0.5 = the same as every card
        return lambda value: (bisect_left(values, value) + bisect_right(values, value)) / (2 * len(values))

    by_aa, by_follows, by_match = place(1), place(2), place(3)
    reasons = []
    for cooks, aa, follows, match, why_food in signals:
        options = []
        if match >= FOOD_MATCH_MIN:
            options.append((by_match(match), 3, why_food))
        if cooks:
            who = "someone" if cooks == 1 else f"{cooks} people"
            options.append((by_aa(aa), 2, f"Loved by {who} with your taste"))
        if follows:
            who = "someone" if follows == 1 else f"{follows} people"
            options.append((by_follows(follows), 1, f"Loved by {who} you follow"))
        reasons.append(max(options)[2])
    return reasons


async def _dietary_prefs(db: AsyncSession, user: User) -> list:
    profile = (await db.execute(
        select(Profile).where(Profile.user_id == user.id))).scalar_one_or_none()
    return (profile.dietary_preferences or []) if profile else []


async def _popular_rows(db: AsyncSession, user: User, prefs: list, skip_recipe_ids: set) -> list:
    """All posts the user can see, most liked first, one per recipe, within diet."""
    saved = select(SavedRecipe.recipe_id).where(SavedRecipe.user_id == user.id)
    liked = (select(Post.recipe_id).join(PostLike, PostLike.post_id == Post.id)
             .where(PostLike.user_id == user.id))
    likes = (select(PostLike.post_id, func.count(PostLike.id).label("cnt"))
             .group_by(PostLike.post_id).subquery())
    result = await db.execute(
        select(Post)
        .outerjoin(likes, likes.c.post_id == Post.id)
        .where(Post.posted_by_id != user.id,
               Post.recipe_id.not_in(saved),
               Post.recipe_id.not_in(liked))
        .options(selectinload(Post.recipe), selectinload(Post.posted_by))
        .order_by(func.coalesce(likes.c.cnt, 0).desc(), Post.created_at.desc(), Post.id)
    )
    picked, seen = [], set(skip_recipe_ids)
    for post in result.scalars():
        if post.recipe_id in seen or not passes_dietary_filter(post.recipe.ingredients or [], prefs):
            continue
        seen.add(post.recipe_id)
        picked.append(post)
    return picked


async def _for_you_signals(user_id: int, session: Optional[Session]):
    if session is not None:  # scripts pass their own session
        return (get_link_prediction_scores(user_id, session),
                *get_follow_and_cuisine_signals(user_id, session))
    try:
        return await run_graph(lambda s: for_you_signals(user_id, s))
    except GraphUnavailable:
        return {}, {}, []


async def build_for_you_ranking(db: AsyncSession, session: Optional[Session], user: User) -> list:
    """
    Full For You order as a list of (post, reason, score).
    Personalised posts first (link prediction + food + follows + cuisine), then
    popular. Works without Neo4j: then only the food part is personal.
    """
    prefs = await _dietary_prefs(db, user)
    lp, follows, cuisines = await _for_you_signals(user.id, session)

    lp_by_title, follow_by_title = {}, {}
    for name, v in lp.items():
        t = lp_by_title.setdefault(name.lower(), {"aa": 0.0, "cn": 0.0, "cooks": 0})
        t["aa"] += v["aa"]
        t["cn"] += v["cn"]
        t["cooks"] = max(t["cooks"], v["cooks"])
    for name, n in follows.items():
        follow_by_title[name.lower()] = follow_by_title.get(name.lower(), 0) + n
    bonus = {c: FOR_YOU_CUISINE_BONUS[i] for i, c in enumerate(cuisines[:3])}

    saved = select(SavedRecipe.recipe_id).where(SavedRecipe.user_id == user.id)
    liked = (select(Post.recipe_id).join(PostLike, PostLike.post_id == Post.id)
             .where(PostLike.user_id == user.id))
    mine = (await db.execute(
        select(Recipe).where(Recipe.id.in_(saved) | Recipe.id.in_(liked)).order_by(Recipe.id)
    )).scalars().all()
    my_food = [(r.title, food_profile(r.title, recipe_ingredients(r.ingredients, staples=()), r.tags)) for r in mine]
    my_types = Counter(t for _, (_, types) in my_food for t in types)

    ranked = []
    if my_food or lp_by_title or follow_by_title:
        # Already saved or liked in Postgres: never recommend (in case Neo4j lags)
        posts = (await db.execute(
            select(Post)
            .where(Post.posted_by_id != user.id, Post.recipe_id.not_in([r.id for r in mine]))
            .options(selectinload(Post.recipe), selectinload(Post.posted_by))
            .order_by(Post.created_at.desc(), Post.id.desc())
        )).scalars().all()
        newest = {}  # one post per recipe
        for p in posts:
            if p.recipe_id not in newest and passes_dietary_filter(p.recipe.ingredients or [], prefs):
                newest[p.recipe_id] = p

        # Scale within the recipes this user can actually get
        none = {"aa": 0.0, "cn": 0.0, "cooks": 0}
        titles = [p.recipe.title.lower() for p in newest.values()]
        max_aa = max((lp_by_title.get(t, none)["aa"] for t in titles), default=0.0) or 1.0
        max_f = max((follow_by_title.get(t, 0) for t in titles), default=0) or 1
        trust = len(mine) / (len(mine) + FOR_YOU_TRUST) if mine else 0.0

        cards, signals = [], []
        for p in newest.values():
            r = p.recipe
            graph = lp_by_title.get(r.title.lower(), none)
            followed = follow_by_title.get(r.title.lower(), 0)
            food = food_profile(r.title, recipe_ingredients(r.ingredients, staples=()), r.tags)
            match, similar_to, closest = max(((food_match(food, f), title, f) for title, f in my_food),
                                             key=lambda x: x[0], default=(0.0, None, None))
            if not FOR_YOU_FOOD_WEIGHT:
                match = 0.0
            if graph["aa"] <= 0 and not followed and match < FOOD_MATCH_MIN:
                continue
            score = (trust * graph["aa"] / max_aa
                     + FOR_YOU_FOOD_WEIGHT * match
                     + FOR_YOU_FOLLOW_WEIGHT * followed / max_f
                     + bonus.get((r.cuisine or "").strip().lower(), 0.0))
            cards.append((p, round(score, 4), graph["cn"]))
            why_food = food_reason(food, closest, similar_to, my_types) if closest else None
            signals.append((graph["cooks"], graph["aa"], followed, match, why_food))

        if cards:
            rows = sorted(zip(cards, card_reasons(signals)),
                          key=lambda x: (-x[0][1], -x[0][2], x[0][0].recipe.title.lower()))
            ranked = [(p, reason, score) for (p, score, _), reason in rows]

    popular = await _popular_rows(db, user, prefs, {p.recipe_id for p, _, _ in ranked})
    ranked += [(p, POPULAR, 0.0) for p in popular]
    return ranked


def _no_session():
    """The app reads Neo4j through run_graph. Only scripts pass a session."""
    return None


@router.get("/feed/personalized", response_model=List[PostResponse])
async def get_personalized_post_feed(
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=50)] = 12,
    db: AsyncSession = Depends(get_db),
    session: Optional[Session] = Depends(_no_session),
    current_user: User = Depends(get_current_user_dep),
):
    """
    For You, one page at a time (default: first 12 cards).
    Ranked by link prediction (Adamic-Adar) and food match, with small follow
    and cuisine boosts, diet filtered, then popular posts. See build_for_you_ranking.
    """
    ranking = await build_for_you_ranking(db, session, current_user)
    page = ranking[offset:offset + limit]
    enriched = await _enrich_posts([p for p, _, _ in page], db, current_user_id=current_user.id)
    reasons = {p.id: reason for p, reason, _ in page}
    for e in enriched:
        e.reason = reasons.get(e.id)
    return enriched


async def _matched_posts(db: AsyncSession, session: Session, current_user: User):
    """
    Personalized feed of posts based on Neo4j social graph and collaborative filtering.
    """
    scores = get_personalized_recipe_scores(current_user.id, session)
    if not scores:
        return []

    recipe_names = list(scores.keys())
    lower_names = [n.lower() for n in recipe_names]

    recipes_result = await db.execute(
        select(Recipe).where(
            Recipe.title.in_(recipe_names) |
            func.lower(Recipe.title).in_(lower_names)
        )
    )
    recipes = recipes_result.scalars().all()
    if not recipes:
        return []

    def get_base_data(title: str):
        if title in scores:
            return scores[title]
        t_lower = title.lower()
        for k, v in scores.items():
            if k.lower() == t_lower:
                return v
        return None

    scored_recipes = []
    for r in recipes:
        base = get_base_data(r.title)
        if not base:
            continue
        bonuses = base.get("cuisine_bonuses", {})
        cuisine_bonus = bonuses.get(r.cuisine.strip().lower(), 0.0) if r.cuisine else 0.0
        final_score = base["combined_score"] + cuisine_bonus
        scored_recipes.append((r, final_score, base["reason"]))

    # Dietary preference filtering
    profile_result = await db.execute(
        select(Profile).where(Profile.user_id == current_user.id))
    profile = profile_result.scalar_one_or_none()
    prefs = (profile.dietary_preferences or []) if profile else []
    scored_recipes = [
        (r, score, reason) for (r, score, reason) in scored_recipes
        if passes_dietary_filter(r.ingredients or [], prefs)
    ]

    scored_recipes.sort(key=lambda x: x[1], reverse=True)
    top_recipes = scored_recipes
    if not top_recipes:
        return []

    recipe_order_map = {r.id: idx for idx, (r, score, reason) in enumerate(top_recipes)}
    recipe_reason_map = {r.id: reason for (r, score, reason) in top_recipes}

    top_recipe_ids = [r.id for (r, score, reason) in top_recipes]
    posts_result = await db.execute(
        select(Post)
        .where(
            Post.recipe_id.in_(top_recipe_ids),
            Post.posted_by_id != current_user.id,
        )
        .options(selectinload(Post.recipe), selectinload(Post.posted_by))
    )
    posts = posts_result.scalars().all()
    if not posts:
        return []

    posts = sorted(posts, key=lambda p: recipe_order_map.get(p.recipe_id, 9999))[:12]
    enriched = await _enrich_posts(posts, db, current_user_id=current_user.id)

    for p in enriched:
        p.reason = recipe_reason_map.get(p.recipe.id)

    return enriched


# ── GET /api/v1/posts/{id}  ───────────────────────────────────────────────────

@router.get("/{post_id}", response_model=PostResponse)
async def get_post_detail(
    post_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user_dep),
):
    """Single post detail by ID with enriched recipe data."""
    result = await db.execute(
        select(Post)
        .where(Post.id == post_id)
        .options(selectinload(Post.recipe), selectinload(Post.posted_by))
    )
    post = result.scalar_one_or_none()
    if not post:
        raise HTTPException(status_code=404, detail="Post not found")
    enriched = await _enrich_posts([post], db, current_user_id=current_user.id if current_user else None)
    return enriched[0]


# ── POST /api/v1/posts  ───────────────────────────────────────────────────────

@router.post("", response_model=PostResponse, status_code=201)
async def create_post(
    data: PostCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    """
    Create a community post linked to an existing recipe.
    Flow: frontend first creates recipe via POST /recipes, then calls this with the recipe_id.
    Requires: Bearer JWT token.
    """
    result = await db.execute(select(Recipe).where(Recipe.id == data.recipe_id))
    recipe = result.scalar_one_or_none()
    if not recipe:
        raise HTTPException(status_code=404, detail="Recipe not found")

    cover_photo_url = data.cover_photo_url
    video_url = data.video_url
    if not cover_photo_url and not video_url:  # UC-11: a post needs a photo or video
        raise HTTPException(status_code=400, detail="Add a photo or video to share your recipe")
    if cover_photo_url and video_url:
        raise HTTPException(status_code=400, detail="Choose either a photo or a video, not both")
    if video_url and not cover_photo_url:
        cover_photo_url = video_thumbnail_url(video_url)

    new_post = Post(
        recipe_id=data.recipe_id,
        caption=data.caption,
        cover_photo_url=cover_photo_url,
        video_url=video_url,
        posted_by_id=current_user.id,
    )
    db.add(new_post)
    await db.commit()
    await db.refresh(new_post)

    result = await db.execute(
        select(Post)
        .where(Post.id == new_post.id)
        .options(selectinload(Post.recipe), selectinload(Post.posted_by))
    )
    post = result.scalar_one()
    enriched = await _enrich_posts([post], db)
    return enriched[0]


# ── PUT /api/v1/posts/{post_id}  ───────────────────────────────────────────────────

class PostUpdate(BaseModel):
    caption: Optional[str] = None
    cover_photo_url: Optional[str] = None
    video_url: Optional[str] = None
    title: Optional[str] = None
    description: Optional[str] = None
    cuisine: Optional[str] = None
    difficulty: Optional[str] = None
    prep_time: Optional[int] = None
    cook_time: Optional[int] = None
    servings: Optional[int] = None
    ingredients: Optional[list] = None
    # Amounts, one per line of ingredients. Without it, lines that did not
    # change keep their amount.
    ingredient_details: Optional[List[IngredientDetail]] = None
    steps: Optional[list] = None
    tags: Optional[list] = None

    @field_validator("cover_photo_url", "video_url", mode="before")
    @classmethod
    def clean_media_urls(cls, v):
        if isinstance(v, str):
            v = v.strip()
            return v if v else None
        return v

@router.put("/{post_id}", response_model=PostResponse)
async def update_post(
    post_id: int,
    data: PostUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    """
    Edit a community post and its associated recipe.
    Only the owner (author) of the post can edit it.
    If the recipe fields are modified, Neo4j is updated as well using Concept-Versioning.
    """
    # 1. Fetch post and pre-load recipe
    result = await db.execute(
        select(Post)
        .where(Post.id == post_id)
        .options(
            selectinload(Post.recipe),
            selectinload(Post.posted_by),
        )
    )
    post = result.scalar_one_or_none()

    if not post:
        raise HTTPException(status_code=404, detail="Post not found")

    # 2. Check ownership
    if post.posted_by_id != current_user.id:
        raise HTTPException(status_code=403, detail="You do not own this post")

    # 3. Update Post details
    sent = data.model_fields_set
    if data.caption is not None:
        post.caption = data.caption.strip() or None
    if data.cover_photo_url is not None and data.video_url is not None:
        raise HTTPException(status_code=400, detail="Choose either a photo or a video, not both")
    elif data.video_url is not None:
        post.video_url = data.video_url
        post.cover_photo_url = video_thumbnail_url(data.video_url)
    elif data.cover_photo_url is not None and data.cover_photo_url != post.cover_photo_url:
        # The same address again is the picture of the video, not a new photo
        post.cover_photo_url = data.cover_photo_url
        post.video_url = None

    # 4. Update Recipe details if applicable
    recipe = post.recipe
    if recipe and recipe.source == "user" and recipe.contributor_id == current_user.id:
        recipe_updated = False
        old_title = recipe.title

        if data.cover_photo_url or data.video_url:
            recipe.image_url = post.cover_photo_url
        if data.title is not None:
            recipe.title = normalize_title(data.title)
            recipe_updated = True
        # These can be made empty, so what counts is that they were sent
        if "description" in sent:
            recipe.description = data.description
        if data.cuisine is not None:
            recipe.cuisine = data.cuisine
            recipe_updated = True
        if data.difficulty is not None:
            recipe.difficulty = data.difficulty
            recipe_updated = True
        if "prep_time" in sent:
            recipe.prep_time = data.prep_time
        if "cook_time" in sent:
            recipe.cook_time = data.cook_time
        if data.servings is not None:
            recipe.servings = data.servings
        if data.ingredients is not None:
            recipe.ingredients = ingredient_names(data.ingredients)
            recipe.ingredient_details = (
                details_from_form(data.ingredient_details) if data.ingredient_details
                else details_after_edit(recipe.ingredients, recipe.ingredient_details))
            recipe_updated = True
        if data.steps is not None:
            recipe.steps = data.steps
        if "tags" in sent:
            recipe.tags = data.tags

        try:
            await db.flush()
            # Synchronize updates to Neo4j if recipe fields changed
            if recipe_updated:
                add_job(db, "recipe", recipe.id, title=old_title)
            await db.commit()
        except Exception as e:
            await db.rollback()
            raise e
        wake_worker()
        recipes_changed()

    else:
        # Commit post updates even if no recipe changes occurred
        await db.commit()

    await db.refresh(post)
    return post


# ── DELETE /api/v1/posts/{post_id}  ────────────────────────────────────────────────

@router.delete("/{post_id}", status_code=204)
async def delete_post(
    post_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_dep),
):
    """
    Delete a community post.
    Also deletes the recipe from PostgreSQL and Neo4j if the recipe was created by the same user.
    """
    result = await db.execute(
        select(Post)
        .where(Post.id == post_id)
        .options(selectinload(Post.recipe))
    )
    post = result.scalar_one_or_none()

    if not post:
        raise HTTPException(status_code=404, detail="Post not found")

    if post.posted_by_id != current_user.id:
        raise HTTPException(status_code=403, detail="You do not own this post")

    try:
        # Clean up associated recipe if user-owned
        recipe = post.recipe
        if recipe and recipe.source == "user" and recipe.contributor_id == current_user.id:
            add_job(db, "recipe_deleted", recipe.id, title=recipe.title)

            # Delete recipe in SQL
            await db.delete(recipe)

        # Delete post
        await db.delete(post)
        await db.commit()
    except Exception as e:
        await db.rollback()
        raise e
    wake_worker()
    recipes_changed()

    return None
