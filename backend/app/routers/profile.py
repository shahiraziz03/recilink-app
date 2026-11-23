import re
from collections import Counter
from datetime import date, timedelta
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from app.db.session import get_db
from app.models.user import User, Profile
from app.models.social import Follow, SavedRecipe
from app.models.recipe import Recipe
from app.core.security import get_current_user_dep, hash_password, verify_password
from app.services import canonical_ingredients

router = APIRouter(prefix="/profile", tags=["Profile"])


class ProfileUpdate(BaseModel):
    bio: Optional[str] = None
    avatar_url: Optional[str] = None
    dietary_preferences: Optional[List[str]] = None
    frequently_used_ingredients: Optional[List[str]] = None


@router.get("/me")
async def get_my_profile(
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Profile).where(Profile.user_id == current_user.id))
    profile = result.scalar_one_or_none()
    if not profile:
        profile = Profile(user_id=current_user.id)
        db.add(profile)
        await db.commit()
        await db.refresh(profile)

    followers_count = (await db.execute(
        select(func.count(Follow.id)).where(Follow.following_id == current_user.id)
    )).scalar_one()

    following_count = (await db.execute(
        select(func.count(Follow.id)).where(Follow.follower_id == current_user.id)
    )).scalar_one()

    return {
        "id": profile.id,
        "user_id": current_user.id,
        "username": current_user.username,
        "email": current_user.email,
        "bio": profile.bio,
        "avatar_url": profile.avatar_url,
        "dietary_preferences": profile.dietary_preferences or [],
        "frequently_used_ingredients": profile.frequently_used_ingredients or [],
        "cooking_streak": profile.cooking_streak or 0,
        "last_checkin_date": profile.last_checkin_date.isoformat() if profile.last_checkin_date else None,
        "followers_count": followers_count,
        "following_count": following_count,
    }


@router.put("/me")
async def update_my_profile(
    payload: ProfileUpdate,
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Profile).where(Profile.user_id == current_user.id))
    profile = result.scalar_one_or_none()
    if not profile:
        profile = Profile(user_id=current_user.id)
        db.add(profile)

    if payload.bio is not None:
        profile.bio = payload.bio
    if payload.avatar_url is not None:
        profile.avatar_url = payload.avatar_url
    if payload.dietary_preferences is not None:
        profile.dietary_preferences = payload.dietary_preferences
    if payload.frequently_used_ingredients is not None:
        profile.frequently_used_ingredients = payload.frequently_used_ingredients

    await db.commit()
    await db.refresh(profile)

    followers_count = (await db.execute(
        select(func.count(Follow.id)).where(Follow.following_id == current_user.id)
    )).scalar_one()

    following_count = (await db.execute(
        select(func.count(Follow.id)).where(Follow.follower_id == current_user.id)
    )).scalar_one()

    return {
        "id": profile.id,
        "user_id": current_user.id,
        "username": current_user.username,
        "email": current_user.email,
        "bio": profile.bio,
        "avatar_url": profile.avatar_url,
        "dietary_preferences": profile.dietary_preferences or [],
        "frequently_used_ingredients": profile.frequently_used_ingredients or [],
        "cooking_streak": profile.cooking_streak or 0,
        "last_checkin_date": profile.last_checkin_date.isoformat() if profile.last_checkin_date else None,
        "followers_count": followers_count,
        "following_count": following_count,
    }



@router.get("/streak")
async def get_streak(
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Profile).where(Profile.user_id == current_user.id))
    profile = result.scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="Profile not found")

    today = date.today()
    checked_in_today = profile.last_checkin_date == today

    return {
        "cooking_streak": profile.cooking_streak,
        "last_checkin_date": profile.last_checkin_date.isoformat() if profile.last_checkin_date else None,
        "checked_in_today": checked_in_today,
    }


@router.post("/checkin")
async def daily_checkin(
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Profile).where(Profile.user_id == current_user.id))
    profile = result.scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="Profile not found")

    today = date.today()

    if profile.last_checkin_date == today:
        return {
            "cooking_streak": profile.cooking_streak,
            "last_checkin_date": today.isoformat(),
            "checked_in_today": True,
            "message": "Already checked in today",
        }

    if profile.last_checkin_date == today - timedelta(days=1):
        profile.cooking_streak = (profile.cooking_streak or 0) + 1
    else:
        profile.cooking_streak = 1

    profile.last_checkin_date = today
    await db.commit()
    await db.refresh(profile)

    return {
        "cooking_streak": profile.cooking_streak,
        "last_checkin_date": today.isoformat(),
        "checked_in_today": True,
        "message": "Check-in successful",
    }


# ── Account settings (FR13, FR14) ─────────────────────────────────────────────

class AccountUpdate(BaseModel):
    email: Optional[EmailStr] = None
    username: Optional[str] = None


class PasswordChange(BaseModel):
    current_password: str
    new_password: str


MIN_PASSWORD = 6


@router.put("/account")
async def update_account(
    data: AccountUpdate,
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    """Change the account email and/or username (FR11, FR13). Both must be unique."""
    if data.username is not None:
        name = data.username.strip()
        if not re.fullmatch(r"[A-Za-z0-9_.]{3,30}", name):
            raise HTTPException(status_code=422, detail="Username must be 3-30 letters, numbers, dots or underscores")
        if name.lower() != current_user.username.lower():
            taken = (await db.execute(
                select(User.id).where(func.lower(User.username) == name.lower(), User.id != current_user.id)
            )).scalar_one_or_none()
            if taken:
                raise HTTPException(status_code=400, detail="Username already taken")
        current_user.username = name
        await db.commit()
    if data.email and data.email.lower() != current_user.email.lower():
        taken = (await db.execute(
            select(User.id).where(func.lower(User.email) == data.email.lower(), User.id != current_user.id)
        )).scalar_one_or_none()
        if taken:
            raise HTTPException(status_code=400, detail="Email already registered")
        current_user.email = data.email
        await db.commit()
    return {"id": current_user.id, "username": current_user.username, "email": current_user.email}


@router.put("/password")
async def change_password(
    data: PasswordChange,
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    """Change password after checking the current one."""
    if not verify_password(data.current_password, current_user.hashed_password):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    if len(data.new_password) < MIN_PASSWORD:
        raise HTTPException(status_code=422, detail=f"New password must be at least {MIN_PASSWORD} characters")
    current_user.hashed_password = hash_password(data.new_password)
    await db.commit()
    return {"message": "Password changed"}


# ── Dashboard statistics (FR55, FR57) ─────────────────────────────────────────

# Main ingredient groups: more telling than cuisine for local cooks
_MAIN_GROUPS = [
    ("Chicken", ("chicken", "ayam")),
    ("Beef", ("beef", "daging", "lembu")),
    ("Lamb & mutton", ("lamb", "kambing", "mutton")),
    ("Seafood", ("fish", "ikan", "prawn", "udang", "shrimp", "squid", "sotong", "crab",
                 "clam", "kerang", "cockle", "salmon", "tuna", "sardine", "mackerel", "siakap")),
    ("Egg", ("egg", "telur")),
    ("Tofu & tempeh", ("tofu", "tauhu", "tempeh", "tempe")),
]


def _main_group(ingredients: list[str]) -> str:
    for label, words in _MAIN_GROUPS:
        for ing in ingredients:
            if any(w == ing or ing.startswith(w + " ") or ing.endswith(" " + w) for w in words):
                return label
    return "Vegetables & others"


@router.get("/stats")
async def my_stats(
    cuisine: Optional[str] = None,
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    """Personal cooking statistics: saved and posted recipe counts, top
    ingredient, favourite cuisine, main-ingredient mix and streak. Pass
    ?cuisine=Thai to see the same figures for one cuisine only."""
    saved = (await db.execute(
        select(Recipe).join(SavedRecipe, SavedRecipe.recipe_id == Recipe.id)
        .where(SavedRecipe.user_id == current_user.id)
    )).scalars().all()
    posted = (await db.execute(select(Recipe).where(Recipe.contributor_id == current_user.id))).scalars().all()
    profile = (await db.execute(select(Profile).where(Profile.user_id == current_user.id))).scalar_one_or_none()

    mine = {r.id: r for r in [*saved, *posted]}.values()
    cuisines_all = Counter(r.cuisine for r in mine if r.cuisine)
    pool = [r for r in mine if not cuisine or r.cuisine == cuisine]

    ingredient_counts: Counter = Counter()
    groups: Counter = Counter()
    for r in pool:
        ings = canonical_ingredients.recipe_ingredients(r.ingredients)
        ingredient_counts.update(ings)
        groups[_main_group(ings)] += 1

    cuisines_pool = Counter(r.cuisine for r in pool if r.cuisine)
    return {
        "cuisine_filter": cuisine,
        "has_data": len(pool) > 0,
        "saved_count": sum(1 for r in saved if not cuisine or r.cuisine == cuisine),
        "posted_count": sum(1 for r in posted if not cuisine or r.cuisine == cuisine),
        "top_ingredient": ingredient_counts.most_common(1)[0][0] if ingredient_counts else None,
        "top_ingredients": [{"name": n, "count": c} for n, c in ingredient_counts.most_common(5)],
        "favourite_cuisine": cuisines_pool.most_common(1)[0][0] if cuisines_pool else None,
        "cuisines": [{"name": n, "count": c} for n, c in cuisines_all.most_common()],
        "main_ingredients": [{"name": n, "count": c} for n, c in groups.most_common()],
        "cooking_streak": (profile.cooking_streak or 0) if profile else 0,
    }
