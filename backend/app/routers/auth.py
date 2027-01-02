from fastapi import APIRouter, HTTPException, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.db.session import get_db
from app.models.user import User, Profile
from app.schemas.user import UserRegister, UserLogin, TokenResponse, UserResponse
from app.core.security import hash_password, verify_password, create_access_token
from app.db.graph_sync import add_job, wake_worker
from app.core.account_rules import check_new_password

router = APIRouter(prefix="/auth", tags=["Authentication"])

@router.post("/register", response_model=UserResponse, status_code=201)
async def register(user_data: UserRegister, db: AsyncSession = Depends(get_db)):
    """
    Register a new user account.
    - Checks if email or username already exists
    - Hashes the password securely before saving
    - Automatically creates a blank profile for the new user
    """
    check_new_password(user_data.password)  # UC-1 alternate flow: password rule
    # Check if email already exists
    result = await db.execute(select(User).where(User.email == user_data.email))
    if result.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Email already registered")

    # Check if username already exists
    result = await db.execute(select(User).where(User.username == user_data.username))
    if result.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Username already taken")

    # Create new user with hashed password
    new_user = User(
        username=user_data.username,
        email=user_data.email,
        hashed_password=hash_password(user_data.password)
    )
    db.add(new_user)
    await db.flush()  # Get the new user's ID before committing

    # Auto-create a blank profile for the new user
    new_profile = Profile(user_id=new_user.id)
    db.add(new_profile)
    add_job(db, "user", new_user.id)

    await db.commit()
    await db.refresh(new_user)
    wake_worker()

    return new_user


@router.post("/login", response_model=TokenResponse)
async def login(user_data: UserLogin, db: AsyncSession = Depends(get_db)):
    """
    Login with username or email, and password.
    - Returns a JWT access token on success
    - Token can be used to access protected endpoints
    """
    # Find user by username or email
    result = await db.execute(select(User).where(User.email == user_data.identifier))
    user = result.scalar_one_or_none()

    if not user:
        result = await db.execute(select(User).where(User.username == user_data.identifier))
        user = result.scalar_one_or_none()

    # Verify user exists and password is correct
    if not user or not verify_password(user_data.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    if not user.is_active:
        raise HTTPException(status_code=400, detail="Account is disabled")

    # Create JWT token
    access_token = create_access_token(data={"sub": str(user.id), "username": user.username})

    return TokenResponse(
        access_token=access_token,
        user=UserResponse.model_validate(user)
    )


# ── Forgot password (FR07) ────────────────────────────────────────────────────
import logging
import secrets
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from pydantic import BaseModel, EmailStr
from app.core.config import settings
from app.models.user import GoogleAccount, PasswordReset

log = logging.getLogger("recilink.auth")
RESET_MINUTES = 15
RESET_MAX_ATTEMPTS = 5


class ForgotPasswordIn(BaseModel):
    email: EmailStr


class ResetPasswordIn(BaseModel):
    email: EmailStr
    code: str
    new_password: str


def _send_reset_email(to: str, code: str) -> None:
    if not settings.SMTP_HOST:
        # No mail server configured: development fallback
        print(f"[password reset] code for {to}: {code} (valid {RESET_MINUTES} min)")
        return
    msg = EmailMessage()
    msg["Subject"] = "Your ReciLink password reset code"
    msg["From"] = settings.SMTP_FROM or settings.SMTP_USER
    msg["To"] = to
    msg.set_content(f"Your ReciLink reset code is {code}. It expires in {RESET_MINUTES} minutes.\n"
                    "If you didn't ask for this, ignore this email.")
    with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as smtp:
        smtp.starttls()
        if settings.SMTP_USER:
            smtp.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
        smtp.send_message(msg)


@router.post("/forgot-password")
async def forgot_password(data: ForgotPasswordIn, db: AsyncSession = Depends(get_db)):
    """Send a 6-digit reset code to the account's email. The answer is the same
    whether or not the email is registered, so it can't be used to find accounts."""
    user = (await db.execute(select(User).where(User.email == data.email))).scalar_one_or_none()
    if user:
        code = f"{secrets.randbelow(1_000_000):06d}"
        db.add(PasswordReset(
            user_id=user.id,
            code_hash=hash_password(code),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=RESET_MINUTES),
        ))
        await db.commit()
        try:
            _send_reset_email(user.email, code)
        except Exception:
            log.exception("Could not send reset email")
            raise HTTPException(status_code=503, detail="Couldn't send the email. Try again later.")
    return {"message": "If that email is registered, a reset code has been sent."}


@router.post("/reset-password")
async def reset_password(data: ResetPasswordIn, db: AsyncSession = Depends(get_db)):
    """Set a new password using the emailed code."""
    invalid = HTTPException(status_code=400, detail="Invalid or expired code")
    user = (await db.execute(select(User).where(User.email == data.email))).scalar_one_or_none()
    if not user:
        raise invalid
    reset = (await db.execute(
        select(PasswordReset)
        .where(PasswordReset.user_id == user.id, PasswordReset.used.is_(False))
        .order_by(PasswordReset.created_at.desc()).limit(1)
    )).scalar_one_or_none()
    if not reset or reset.expires_at < datetime.now(timezone.utc) or (reset.attempts or 0) >= RESET_MAX_ATTEMPTS:
        raise invalid
    if not verify_password(data.code.strip(), reset.code_hash):
        reset.attempts = (reset.attempts or 0) + 1
        await db.commit()
        raise invalid
    check_new_password(data.new_password)
    if verify_password(data.new_password, user.hashed_password):
        raise HTTPException(status_code=400, detail="New password must be different from the current one")
    user.hashed_password = hash_password(data.new_password)
    reset.used = True
    google = await db.get(GoogleAccount, user.id)
    if google:  # an account made with Google has a password now
        google.has_password = True
    await db.commit()
    return {"message": "Password reset. You can log in now."}
