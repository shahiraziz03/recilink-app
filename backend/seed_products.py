"""
Seed the grocery `products` catalog into Supabase with semantic + fuzzy search.

  - enables the `vector` (pgvector) and `pg_trgm` extensions
  - (re)creates the products table
  - embeds each product name locally with fastembed (multilingual e5-small)
  - inserts rows and builds an HNSW (cosine) index + a trigram index on name

Run from backend/:
    python seed_products.py
"""
import ssl
import json
import asyncio
from pathlib import Path

import asyncpg
from pgvector.asyncpg import register_vector

from app.services.embeddings import embed_passages, EMBED_DIM
from app.core.config import settings

CATALOG = Path(__file__).parent / "grocery_catalog.json"
# Connection details come from backend/.env (never hard-code them here)
PG = dict(
    host=settings.POSTGRES_SERVER,
    port=int(settings.POSTGRES_PORT),
    user=settings.POSTGRES_USER,
    password=settings.POSTGRES_PASSWORD,
    database=settings.POSTGRES_DB,
    timeout=60,
)

DDL = f"""
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

DROP TABLE IF EXISTS products CASCADE;
CREATE TABLE products (
    id        SERIAL PRIMARY KEY,
    name      TEXT NOT NULL,
    brand     TEXT,
    price     NUMERIC(8,2) NOT NULL,
    unit      TEXT,
    store     TEXT NOT NULL DEFAULT 'pandamart',
    category  TEXT,
    image_url TEXT,
    embedding VECTOR({EMBED_DIM})
);
"""

INDEXES = """
CREATE INDEX products_embedding_hnsw
    ON products USING hnsw (embedding vector_cosine_ops);
CREATE INDEX products_name_trgm
    ON products USING gin (name gin_trgm_ops);
"""


async def main() -> None:
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    names = [p["name"] for p in catalog]

    print(f"Embedding {len(names)} product names (first run downloads the model)...")
    vectors = embed_passages(names)
    print("Embeddings done.")

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    conn = await asyncpg.connect(ssl=ctx, **PG)
    try:
        await conn.execute(DDL)
        await register_vector(conn)

        rows = [
            (p["name"], p.get("brand"), p["price"], p.get("unit"),
             p.get("store", "pandamart"), p.get("category"), p.get("image_url"), vec)
            for p, vec in zip(catalog, vectors)
        ]
        await conn.executemany(
            """INSERT INTO products (name, brand, price, unit, store, category, image_url, embedding)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)""",
            rows,
        )
        await conn.execute(INDEXES)

        count = await conn.fetchval("SELECT count(*) FROM products")
        with_emb = await conn.fetchval("SELECT count(*) FROM products WHERE embedding IS NOT NULL")
        print(f"Seeded {count} products ({with_emb} with embeddings).")
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(main())
