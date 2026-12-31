"""
Copies changes from PostgreSQL to Neo4j in the background.

A route saves its change and a small job in the same PostgreSQL commit, then
answers the user at once. The worker applies the jobs in order. If Neo4j is
down the jobs wait in the graph_jobs table and are applied when it is back,
also after a restart.

A job only says what changed. The worker reads the current state from
PostgreSQL, so running a job twice or late still gives the right graph.

  kind             a_id       b_id        title
  user             user
  save             user       recipe
  like             user       recipe
  follow           follower   followed
  recipe           recipe                 old title, if it was renamed
  recipe_deleted   recipe                 title
"""

import asyncio
import logging

from sqlalchemy import delete, select, update

from app.db.graph import GraphUnavailable, write_graph
from app.db.neo4j import follow_query, like_query, save_query, user_query
from app.db.session import SessionLocal
from app.models.graph_job import GraphJob
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import Follow, PostLike, SavedRecipe
from app.models.user import User

log = logging.getLogger("recilink.graph")

RETRY_SECONDS = 30
MAX_ATTEMPTS = 5  # a job that keeps failing for another reason is skipped until a restart

_wake = None  # asyncio.Event, set while the worker runs


def add_job(db, kind: str, a_id: int, b_id: int = None, title: str = None) -> None:
    """Add the job to the current transaction. Call wake_worker() after the commit."""
    db.add(GraphJob(kind=kind, a_id=a_id, b_id=b_id, title=title, attempts=0))


def wake_worker() -> None:
    if _wake is not None:
        _wake.set()


async def _apply(db, kind, a_id, b_id, title) -> None:
    # Imported here: the routers import this module
    from app.routers.recipes import cleanup_deleted_recipe_in_neo4j, sync_recipe_to_neo4j

    if kind == "user":
        username = await db.scalar(select(User.username).where(User.id == a_id))
        if username:
            await write_graph([user_query(a_id, username)])

    elif kind in ("save", "like"):
        name = await db.scalar(select(Recipe.title).where(Recipe.id == b_id))
        if not name:  # the recipe was deleted since
            return
        # The graph has one node per title, so look at every recipe with it
        if kind == "save":
            query = (select(SavedRecipe.id).join(Recipe, Recipe.id == SavedRecipe.recipe_id)
                     .where(SavedRecipe.user_id == a_id, Recipe.title == name))
            build = save_query
        else:
            query = (select(PostLike.id).join(Post, Post.id == PostLike.post_id)
                     .join(Recipe, Recipe.id == Post.recipe_id)
                     .where(PostLike.user_id == a_id, Recipe.title == name))
            build = like_query
        exists = await db.scalar(query.limit(1)) is not None
        await write_graph([build(a_id, name, exists)])

    elif kind == "follow":
        exists = await db.scalar(select(Follow.id).where(
            Follow.follower_id == a_id, Follow.following_id == b_id).limit(1)) is not None
        await write_graph([follow_query(a_id, b_id, exists)])

    elif kind == "recipe":
        recipe = await db.get(Recipe, a_id)
        if recipe:
            await sync_recipe_to_neo4j(recipe, db, old_title=title)

    elif kind == "recipe_deleted":
        await cleanup_deleted_recipe_in_neo4j(a_id, title, db)


async def run_jobs() -> bool:
    """Apply all waiting jobs, oldest first. False when Neo4j is not available."""
    while True:
        async with SessionLocal() as db:
            job = (await db.execute(
                select(GraphJob.id, GraphJob.kind, GraphJob.a_id, GraphJob.b_id, GraphJob.title)
                .where(GraphJob.attempts < MAX_ATTEMPTS).order_by(GraphJob.id).limit(1)
            )).first()
            if job is None:
                return True
            try:
                await _apply(db, job.kind, job.a_id, job.b_id, job.title)
                await db.execute(delete(GraphJob).where(GraphJob.id == job.id))
            except GraphUnavailable:
                return False
            except Exception:
                log.exception("Graph job %s (%s) failed", job.id, job.kind)
                await db.rollback()
                await db.execute(update(GraphJob).where(GraphJob.id == job.id)
                                 .values(attempts=GraphJob.attempts + 1))
            await db.commit()


async def worker() -> None:
    """Runs while the API runs. Sleeps until there is a job, or retries later."""
    global _wake
    _wake = asyncio.Event()
    _wake.set()  # jobs left from last time
    try:
        async with SessionLocal() as db:
            await db.execute(update(GraphJob).values(attempts=0))
            await db.commit()
    except Exception:
        log.exception("Could not reset graph jobs")
    while True:
        await _wake.wait()
        _wake.clear()
        try:
            done = await run_jobs()
        except Exception:  # e.g. PostgreSQL is down for a moment
            log.exception("Graph worker error")
            done = False
        if not done:
            await asyncio.sleep(RETRY_SECONDS)
            _wake.set()
