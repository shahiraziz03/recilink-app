"""Username and password rules for account settings."""

import re

from fastapi import HTTPException

MIN_PASSWORD_LENGTH = 8  # one rule for register, change and reset (UC-1, UC-3, UC-5)
MAX_PASSWORD_BYTES = 72  # bcrypt limit


def clean_username(value: str) -> str:
    name = (value or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_.]{3,30}", name):
        raise HTTPException(
            status_code=400,
            detail="Username must be 3 to 30 characters: letters, numbers, dots or underscores",
        )
    return name


def check_new_password(password: str) -> None:
    if not password:
        raise HTTPException(status_code=400, detail="Enter a new password")
    if len(password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=f"Password must be at least {MIN_PASSWORD_LENGTH} characters")
    if len(password.encode("utf-8")) > MAX_PASSWORD_BYTES:
        raise HTTPException(status_code=400, detail="Password is too long")
