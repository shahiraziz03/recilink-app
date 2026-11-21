"""
Raw ingredient text / pantry entries -> canonical ingredient names, for the live API.

Reads the mapping written by scripts/normalize_ingredients.py --apply from Neo4j
once, then keeps it in memory:
    (:Ingredient {name: raw})-[:NORMALIZES_TO]->(:CanonicalIngredient {name, aliases})
"""
import time

from app.db.neo4j import driver
from app.services.ingredient_normalizer import cut_chatter, strip_quantities, normalize

# Always assumed to be in a kitchen, so never reported as "missing".
STAPLES = {"water"}

_CACHE_TTL = 600  # seconds; re-read the graph after an --apply
_cache: dict = {"at": 0.0}


def _load() -> dict:
    if time.time() - _cache["at"] < _CACHE_TTL:
        return _cache
    raw_to_canon, alias_to_canon, names = {}, {}, set()
    with driver.session() as s:
        for r in s.run("MATCH (i:Ingredient)-[:NORMALIZES_TO]->(c:CanonicalIngredient) "
                       "RETURN i.name AS raw, c.name AS canon"):
            raw_to_canon[r["raw"]] = r["canon"]
            raw_to_canon.setdefault(r["raw"].lower(), r["canon"])
        for r in s.run("MATCH (c:CanonicalIngredient) RETURN c.name AS name, c.aliases AS aliases"):
            names.add(r["name"])
            for a in r["aliases"] or []:
                alias_to_canon.setdefault(a, r["name"])
    _cache.update(at=time.time(), raw=raw_to_canon, alias=alias_to_canon, names=names)
    return _cache


def recipe_ingredient(raw: str) -> str | None:
    """Canonical name for one raw recipe ingredient line. None = not a real ingredient."""
    c = _load()
    hit = c["raw"].get(raw) or c["raw"].get(raw.lower())
    if hit:
        return hit
    # recipe added after the last pipeline run: clean it on the fly
    return normalize(raw, c["names"])[0]


def pantry_item(text: str) -> str | None:
    """Canonical name for something the user typed into their pantry ("santan", "Garlic")."""
    c = _load()
    t = text.lower().strip()
    if not t:
        return None
    if t in c["names"]:
        return t
    cleaned = cut_chatter(strip_quantities(t))
    if cleaned in c["names"]:
        return cleaned
    if cleaned in c["alias"]:
        return c["alias"][cleaned]
    return normalize(t, c["names"])[0] or cleaned or None


def recipe_ingredients(raw_list: list) -> list[str]:
    """Distinct canonical ingredients of a recipe, in original order, staples removed."""
    out = []
    for raw in raw_list or []:
        # some imported recipes store every ingredient in one line joined by "*"
        parts = [p for p in str(raw).split("*") if p.strip()] if "*" in str(raw) else [str(raw)]
        for part in parts:
            canon = recipe_ingredient(part.strip())
            if canon and canon not in STAPLES and canon not in out:
                out.append(canon)
    return out
