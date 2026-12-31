"""
Safe access to Neo4j from the API.

The Neo4j driver blocks while it waits. Called directly in an async route, a
slow Neo4j freezes every page. run_graph() runs the work in its own thread
with a time limit. After a failure it fails at once for a few seconds, so
users do not wait again on every request.
"""

import asyncio
import logging
import threading
import time

from neo4j.exceptions import (
    AuthError, DriverError, ServiceUnavailable, SessionExpired, TransientError,
)

from app.db.neo4j import driver

log = logging.getLogger("recilink.graph")

READ_TIMEOUT = 10   # seconds a page waits for Neo4j
WRITE_TIMEOUT = 60  # background sync only, nobody waits for it
COOLDOWN = 15       # seconds to skip Neo4j after a failure

_down_until = 0.0


class GraphUnavailable(Exception):
    """Neo4j is off, too slow or unreachable. Becomes a 503 (see main.py)."""


def _mark_down(error) -> GraphUnavailable:
    global _down_until
    _down_until = time.monotonic() + COOLDOWN
    log.warning("Neo4j not available: %s", type(error).__name__)
    return GraphUnavailable()


async def run_graph(work, timeout: float = READ_TIMEOUT):
    """
    Run work(session) in a thread and return its result.
    Raises GraphUnavailable when Neo4j cannot be used. A mistake in a query
    (a Cypher error) is raised as it is.
    """
    if time.monotonic() < _down_until:
        raise GraphUnavailable()

    loop = asyncio.get_running_loop()
    future = loop.create_future()

    def finish(result=None, error=None):
        def set_it():
            if not future.done():
                future.set_exception(error) if error else future.set_result(result)
        try:
            loop.call_soon_threadsafe(set_it)
        except RuntimeError:  # the server is shutting down
            pass

    def target():
        try:
            for attempt in range(2):
                try:
                    with driver.session() as session:
                        result = work(session)
                    break
                except (SessionExpired, ServiceUnavailable):
                    if attempt == 1:  # Aura drops idle connections: retry once
                        raise
            finish(result)
        except Exception as e:
            finish(error=e)

    # daemon: a stuck call never blocks other calls or the shutdown
    threading.Thread(target=target, daemon=True, name="neo4j-call").start()
    try:
        return await asyncio.wait_for(future, timeout)
    except (asyncio.TimeoutError, DriverError, AuthError, TransientError, OSError) as e:
        raise _mark_down(e) from None


async def read_graph(query: str, **params) -> list:
    """One read query. Returns a list of dicts."""
    return await run_graph(lambda session: session.run(query, **params).data())


async def write_graph(queries: list) -> None:
    """A list of (query, params) in one transaction: all or nothing."""
    def work(session):
        with session.begin_transaction() as tx:
            for query, params in queries:
                tx.run(query, **(params or {})).consume()
            tx.commit()
    await run_graph(work, timeout=WRITE_TIMEOUT)


async def graph_is_up() -> bool:
    try:
        await read_graph("RETURN 1 AS ok")
        return True
    except Exception:
        return False
