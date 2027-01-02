from sqlalchemy import Column, Integer, String, Boolean, DateTime, Date, ForeignKey, JSON
from sqlalchemy.orm import relationship
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, JSON
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from app.db.session import Base
from app.db.session import Base  # use Base from session.py only

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, index=True, nullable=False)
    email = Column(String(100), unique=True, index=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # One-to-one relationship with Profile
    profile = relationship("Profile", back_populates="user", uselist=False, cascade="all, delete-orphan")

class Profile(Base):
    __tablename__ = "profiles"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    bio = Column(String(500), nullable=True)
    avatar_url = Column(String(255), nullable=True)

    # Store dietary preferences as JSON, e.g., ["halal", "vegetarian"] or {"halal": true}
    dietary_preferences = Column(JSON, nullable=True, default=list)
    frequently_used_ingredients = Column(JSON, nullable=True, default=list)
    cooking_streak = Column(Integer, default=0)
    last_checkin_date = Column(Date, nullable=True)

    user = relationship("User", back_populates="profile")

class GoogleAccount(Base):
    """A Google account that is connected to a user. No row: username and password only."""
    __tablename__ = "google_accounts"

    user_id      = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    google_id    = Column(String(255), unique=True, nullable=False)  # never changes, an email can
    email        = Column(String(255), nullable=False)
    # False: made with Google and no password set yet
    has_password = Column(Boolean, nullable=False, default=True)
    created_at   = Column(DateTime(timezone=True), server_default=func.now())

class PasswordReset(Base):
    """One-time 6-digit code for resetting a forgotten password (FR07)."""
    __tablename__ = "password_resets"

    id         = Column(Integer, primary_key=True, index=True)
    user_id    = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    code_hash  = Column(String(255), nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    attempts   = Column(Integer, default=0)
    used       = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
