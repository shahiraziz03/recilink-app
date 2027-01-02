import os
import ssl
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy.orm import DeclarativeBase
from app.core.config import settings

# Base class for all SQLAlchemy models
class Base(DeclarativeBase):
    pass

# Managed Postgres (e.g. Supabase) requires SSL. asyncpg takes it via connect_args,
# not a ?sslmode= URL param. We use an encrypt-but-don't-verify context (the
# equivalent of sslmode=require): the Supabase pooler cert isn't verifiable
# against the local CA store, which would otherwise fail the handshake.
if settings.POSTGRES_SSL:
    _ssl_ctx = ssl.create_default_context()
    _ssl_ctx.check_hostname = False
    _ssl_ctx.verify_mode = ssl.CERT_NONE
    connect_args = {"ssl": _ssl_ctx}
else:
    connect_args = {}

# Create asynchronous engine for PostgreSQL connection
# Connection pool kept under Supabase's session-pooler limit (NFR-03). Its free
# tier allows only a few clients at once and refuses the rest with
# EMAXCONNSESSION, which showed up as HTTP 500 under load. With at most
# DB_POOL_SIZE + DB_MAX_OVERFLOW connections per backend, extra requests wait
# up to DB_POOL_TIMEOUT seconds for a free connection instead of failing.
# SQL_ECHO=true prints every SQL statement (debugging only; slows the server).
engine = create_async_engine(
    settings.DATABASE_URL,
    echo=os.getenv("SQL_ECHO", "false").lower() == "true",
    future=True,
    connect_args=connect_args,
    pool_size=int(os.getenv("DB_POOL_SIZE", "5")),
    max_overflow=int(os.getenv("DB_MAX_OVERFLOW", "2")),
    pool_timeout=int(os.getenv("DB_POOL_TIMEOUT", "30")),
    pool_pre_ping=True,  # drop connections the pooler has closed
)

# Create session maker for active transactions
SessionLocal = async_sessionmaker(
    bind=engine,
    autocommit=False,
    autoflush=False,
    expire_on_commit=False,
    class_=AsyncSession
)

async def get_db():
    """
    Dependency injection helper to provide database session to endpoints.
    Ensures the session is automatically closed after the request is completed.
    """
    async with SessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()