from datetime import date, timedelta
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.exc import IntegrityError
from app.db.session import get_db
from app.models.user import GoogleAccount, Profile, User
from app.models.social import Follow
from app.core.security import get_current_user_dep, hash_password, verify_password
from app.db.graph_sync import add_job, wake_worker
from app.core.account_rules import clean_username, check_new_password
from app.core.streak import current_streak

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
        "cooking_streak": current_streak(profile.cooking_streak, profile.last_checkin_date),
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
        "cooking_streak": current_streak(profile.cooking_streak, profile.last_checkin_date),
        "last_checkin_date": profile.last_checkin_date.isoformat() if profile.last_checkin_date else None,
        "followers_count": followers_count,
        "following_count": following_count,
    }



# ── Account settings (FR11, FR14) ─────────────────────────────────────────────
# Shared by web and mobile. The web never sends `email`, so email stays
# read-only there (FR14); the mobile app may send it to change email (FR13).
# A wrong current password is 400, not 401: the web logs the user out on 401.

class AccountUpdate(BaseModel):
    username: Optional[str] = None
    email: Optional[EmailStr] = None


class PasswordChange(BaseModel):
    current_password: str = ""  # not needed for an account made with Google that has none yet
    new_password: str


def _password_ok(password: Optional[str], user: User) -> bool:
    try:
        return bool(password) and verify_password(password, user.hashed_password)
    except ValueError:  # longer than bcrypt allows
        return False


@router.put("/account")
async def update_account(
    data: AccountUpdate,
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    """Change the username and/or email. Both must be unique (case-insensitive)."""
    username = None
    if data.username is not None and data.username.strip() != current_user.username:
        username = clean_username(data.username)
        taken = (await db.execute(select(User.id).where(
            func.lower(User.username) == username.lower(), User.id != current_user.id).limit(1))).first()
        if taken:
            raise HTTPException(status_code=400, detail="Username already taken")

    email = None
    if data.email and data.email.lower() != current_user.email.lower():
        taken = (await db.execute(select(User.id).where(
            func.lower(User.email) == data.email.lower(), User.id != current_user.id).limit(1))).first()
        if taken:
            raise HTTPException(status_code=400, detail="Email already registered")
        email = data.email

    if username or email:
        if username:
            current_user.username = username
            add_job(db, "user", current_user.id)
        if email:
            current_user.email = email
        try:
            await db.commit()
        except IntegrityError:  # someone took it at the same moment
            await db.rollback()
            raise HTTPException(status_code=400, detail="Username or email already taken")
        await db.refresh(current_user)
        wake_worker()
    return {"id": current_user.id, "username": current_user.username, "email": current_user.email}


@router.put("/password")
async def change_password(
    data: PasswordChange,
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    """Change the password after checking the current one."""
    google = await db.get(GoogleAccount, current_user.id)
    no_password_yet = google is not None and not google.has_password
    if not no_password_yet and not _password_ok(data.current_password, current_user):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    check_new_password(data.new_password)
    if data.new_password == data.current_password:
        raise HTTPException(status_code=400, detail="New password must be different from the current one")
    current_user.hashed_password = hash_password(data.new_password)
    if google:
        google.has_password = True
    await db.commit()
    return {"message": "Password changed"}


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
        "cooking_streak": current_streak(profile.cooking_streak, profile.last_checkin_date),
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
