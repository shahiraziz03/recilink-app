"""
Sign in with Google, next to the normal username and password.

The browser gets a signed ID token from Google and sends it here. We check the
signature with Google's public keys, so nobody can make one up. No client secret
is needed, and Google never gives us the user's password.

One ReciLink account can have both ways to log in:
  - no account with this email yet: a new account is made
  - the email already has an account: the user types its password once to connect.
    We never checked that the person who registered an email owns it, so the same
    email alone is not enough
  - logged in: connect or disconnect in Settings, also with another email
"""

import asyncio
import re
import secrets
from functools import lru_cache
from typing import Optional

import jwt
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import create_access_token, get_current_user_dep, hash_password, verify_password
from app.db.graph_sync import add_job, wake_worker
from app.db.session import get_db
from app.models.user import GoogleAccount, Profile, User
from app.schemas.user import TokenResponse, UserResponse

router = APIRouter(prefix="/auth/google", tags=["Authentication"])

GOOGLE_KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = ("https://accounts.google.com", "accounts.google.com")

NEEDS_PASSWORD = "This email already has a ReciLink account. Enter its password once to connect Google."


class GoogleSignIn(BaseModel):
    credential: str                 # the ID token from Google
    password: Optional[str] = None  # only to connect an account that is already there


class GoogleLink(BaseModel):
    credential: str


@lru_cache(maxsize=1)
def google_keys() -> jwt.PyJWKClient:
    return jwt.PyJWKClient(GOOGLE_KEYS_URL, cache_keys=True, timeout=10)


def read_token(credential: str) -> dict:
    """The user data in the token. Raises jwt.PyJWTError if anything is wrong with it."""
    key = google_keys().get_signing_key_from_jwt(credential)
    data = jwt.decode(credential, key.key, algorithms=["RS256"], audience=settings.GOOGLE_CLIENT_ID,
                      leeway=60,  # the clock of a laptop is often a little off
                      options={"require": ["exp", "iat", "iss", "aud", "sub"]})
    if data["iss"] not in GOOGLE_ISSUERS:
        raise jwt.InvalidIssuerError("Not from Google")
    if not data.get("email") or data.get("email_verified") not in (True, "true"):
        raise jwt.InvalidTokenError("Google has not verified this email")
    return data


async def google_user(credential: str) -> dict:
    if not settings.GOOGLE_CLIENT_ID:
        raise HTTPException(status_code=503, detail="Google sign-in is not set up yet")
    try:
        return await asyncio.to_thread(read_token, credential)
    except jwt.PyJWKClientConnectionError:
        raise HTTPException(status_code=503, detail="Can't reach Google right now. Please try again.")
    except jwt.PyJWTError:
        raise HTTPException(status_code=400, detail="Google sign-in did not work. Please try again.")


async def _linked(db: AsyncSession, google_id: str) -> Optional[GoogleAccount]:
    return (await db.execute(select(GoogleAccount).where(
        GoogleAccount.google_id == google_id))).scalar_one_or_none()


async def _free_username(db: AsyncSession, first_name: str) -> str:
    """From the first name, not the email: a username is public. It can be changed in Settings."""
    base = re.sub(r"[^a-z0-9]", "", (first_name or "").lower())[:20]
    if len(base) < 3:
        base = "cook"
    for name in [base, *(f"{base}{secrets.randbelow(9000) + 1000}" for _ in range(20))]:
        if not (await db.execute(select(User.id).where(func.lower(User.username) == name).limit(1))).first():
            return name
    return f"{base}{secrets.randbelow(10 ** 8)}"


def _password_ok(password: str, user: User) -> bool:
    try:
        return verify_password(password, user.hashed_password)
    except ValueError:  # longer than bcrypt allows
        return False


def _answer(user: User) -> TokenResponse:
    if not user.is_active:
        raise HTTPException(status_code=400, detail="Account is disabled")
    return TokenResponse(access_token=create_access_token(data={"sub": str(user.id), "username": user.username}),
                         user=UserResponse.model_validate(user))


async def _save(db: AsyncSession) -> None:
    try:
        await db.commit()
    except IntegrityError:  # the same thing was done at the same moment, e.g. a double click
        await db.rollback()
        raise HTTPException(status_code=409, detail="Please try again.")


@router.get("")
async def google_client():
    """The client ID for the button. It is public. Empty: Google is not set up, show no button."""
    return {"client_id": settings.GOOGLE_CLIENT_ID}


@router.post("", response_model=TokenResponse)
async def google_sign_in(data: GoogleSignIn, db: AsyncSession = Depends(get_db)):
    """Log in with Google. Makes an account the first time. 409: the password is needed to connect."""
    google = await google_user(data.credential)

    linked = await _linked(db, google["sub"])
    if linked:
        return _answer(await db.get(User, linked.user_id))

    user = (await db.execute(select(User).where(
        func.lower(User.email) == google["email"].lower()).limit(1))).scalar_one_or_none()
    if user:
        if await db.get(GoogleAccount, user.id):
            raise HTTPException(status_code=400, detail="This account is connected to another Google account")
        if not data.password:
            raise HTTPException(status_code=409, detail=NEEDS_PASSWORD)
        if not _password_ok(data.password, user):
            raise HTTPException(status_code=400, detail="Wrong password")
        answer = _answer(user)
        db.add(GoogleAccount(user_id=user.id, google_id=google["sub"], email=google["email"], has_password=True))
        await _save(db)
        return answer

    user = User(username=await _free_username(db, google.get("given_name") or google.get("name")),
                email=google["email"],
                hashed_password=hash_password(secrets.token_urlsafe(32)))  # nobody knows this one
    db.add(user)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail="Please try again.")
    db.add(Profile(user_id=user.id))
    db.add(GoogleAccount(user_id=user.id, google_id=google["sub"], email=google["email"], has_password=False))
    add_job(db, "user", user.id)
    await _save(db)
    await db.refresh(user)
    wake_worker()
    return _answer(user)


@router.get("/link")
async def google_status(current_user: User = Depends(get_current_user_dep), db: AsyncSession = Depends(get_db)):
    """For Settings: is Google connected, and does the user have a password?"""
    linked = await db.get(GoogleAccount, current_user.id)
    return {"connected": linked is not None, "email": linked.email if linked else None,
            "has_password": linked.has_password if linked else True}


@router.post("/link")
async def connect_google(
    data: GoogleLink,
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    """Connect Google to the account that is logged in. The Google email may be another one."""
    google = await google_user(data.credential)
    mine, linked = await db.get(GoogleAccount, current_user.id), await _linked(db, google["sub"])
    if linked and linked.user_id != current_user.id:
        raise HTTPException(status_code=400, detail="This Google account is connected to another ReciLink account")
    if mine and mine.google_id != google["sub"]:
        raise HTTPException(status_code=400, detail="Disconnect the other Google account first")
    if not mine:
        db.add(GoogleAccount(user_id=current_user.id, google_id=google["sub"], email=google["email"],
                             has_password=True))
        await _save(db)
    return await google_status(current_user, db)


@router.delete("/link")
async def disconnect_google(
    current_user: User = Depends(get_current_user_dep),
    db: AsyncSession = Depends(get_db),
):
    mine = await db.get(GoogleAccount, current_user.id)
    if mine and not mine.has_password:
        raise HTTPException(status_code=400, detail="Set a password first, or you can't log in again")
    if mine:
        await db.delete(mine)
        await db.commit()
    return {"connected": False, "email": None, "has_password": True}
