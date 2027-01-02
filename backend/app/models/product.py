from sqlalchemy import Column, Integer, String, Numeric
from pgvector.sqlalchemy import Vector
from app.db.session import Base

# Dimension of the embedding model (intfloat/multilingual-e5-small -> 384).
EMBED_DIM = 384


class Product(Base):
    """
    A grocery product in the catalog (e.g. pandamart). Recipe/shopping-list
    ingredient names are matched to these via semantic (pgvector) + fuzzy
    (pg_trgm) search so we can build a priced basket.
    """
    __tablename__ = "products"

    id        = Column(Integer, primary_key=True, index=True)
    name      = Column(String, nullable=False, index=True)
    brand     = Column(String, nullable=True)
    price     = Column(Numeric(8, 2), nullable=False)   # RM
    unit      = Column(String, nullable=True)           # e.g. "400ml", "1kg"
    store     = Column(String, nullable=False, default="pandamart")
    category  = Column(String, nullable=True)
    image_url = Column(String, nullable=True)
    embedding = Column(Vector(EMBED_DIM), nullable=True)
