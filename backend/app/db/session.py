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
engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.SQL_ECHO,
    future=True,
    connect_args=connect_args,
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