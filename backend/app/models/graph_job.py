from sqlalchemy import Column, DateTime, Integer, String, Text
from sqlalchemy.sql import func
from app.db.session import Base


class GraphJob(Base):
    """A change that still has to be copied to Neo4j. See app/db/graph_sync.py."""
    __tablename__ = "graph_jobs"

    id         = Column(Integer, primary_key=True)
    kind       = Column(String(20), nullable=False)
    a_id       = Column(Integer, nullable=False)
    b_id       = Column(Integer, nullable=True)
    title      = Column(Text, nullable=True)
    attempts   = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
