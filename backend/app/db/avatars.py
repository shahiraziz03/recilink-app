from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import Profile


async def avatar_urls(db: AsyncSession, user_ids) -> dict:
    """Profile photo per user id, in one query. Users without a photo are left out."""
    ids = {i for i in user_ids if i}
    if not ids:
        return {}
    rows = await db.execute(
        select(Profile.user_id, Profile.avatar_url).where(Profile.user_id.in_(ids)))
    return {row.user_id: row.avatar_url for row in rows if row.avatar_url}
