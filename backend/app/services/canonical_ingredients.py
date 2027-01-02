"""
Raw ingredient text / pantry entries -> canonical ingredient names, for the live API.

Reads the mapping written by scripts/normalize_ingredients.py --apply from Neo4j
once, then keeps it in memory:
    (:Ingredient {name: raw})-[:NORMALIZES_TO]->(:CanonicalIngredient {name, aliases})
"""
import time

from app.db.neo4j import driver
from app.services.ingredient_normalizer import cut_chatter, strip_quantities, normalize

# Pantry staples: assumed to be in every kitchen. They are dropped from a
# recipe's ingredients before matching (never "missing", never block "can cook
# now") and hidden from ingredient lists shown in the app; the steps still
# mention them. Peppers are deliberately NOT staples. Names are canonical
# (CanonicalIngredient.name).
STAPLES = {
    "water", "ice",
    "salt", "sugar",
    "oil", "cooking oil", "cooking oil spray",
    "msg", "perasa", "seasoning powder", "serbuk perasa",
}
# A line containing one of these is a real ingredient even if it normalises
# to a staple ("coconut water" -> "water").
_NOT_STAPLE_WORDS = ("coconut", "kelapa", "rose", "sirap", "syrup", "soda", "tonic")


def _is_staple(raw: str, canon: str | None) -> bool:
    if not canon or canon not in STAPLES:
        return False
    low = raw.lower()
    return not any(w in low for w in _NOT_STAPLE_WORDS)


def is_staple_line(raw: str) -> bool:
    """True if this raw ingredient line is only a pantry staple (salt, oil...)."""
    text = str(raw).strip()
    if not text or "*" in text:  # "*"-joined lines hold several ingredients
        return False
    return _is_staple(text, recipe_ingredient(text))


def visible_ingredients(raw_list: list) -> list:
    """Ingredient lines to show users: everything except pantry staples."""
    return [raw for raw in (raw_list or []) if not is_staple_line(raw)]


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


# ── Matching key: when do two canonical names mean the same thing to a cook? ──
# Canonical names still vary in ways that don't change what you buy:
# "tomato" / "tomatoes", "chicken" / "chicken breast", "rice" / "basmati rice",
# "chilli" / "red chilli". Pantry matching compares these keys instead of the
# names, so a pantry "ayam" covers a recipe's "boneless chicken thighs".
# Words that make a DIFFERENT product are never dropped, so "chicken stock
# cube", "chilli sauce", "rice flour", "coconut milk", "spring onion" and
# "dried chilli" keep their own keys.

# Size, preparation and state: the same ingredient either way
_SAME_THING = {
    "large", "small", "medium", "big", "fresh", "boneless", "skinless", "whole", "raw",
    "cooked", "cold", "leftover", "chopped", "sliced", "minced", "diced", "crushed",
    "grated", "beaten", "peeled", "fried", "ground", "basmati", "jasmine",
    "handful", "handfuls",  # unit words that leaked into a few canonical names
}
# Cuts and parts: having the ingredient covers its parts
_PARTS = {"breast", "thigh", "drumstick", "wing", "leg", "fillet", "meat", "mince", "yolk",
          "chunk", "piece"}
# Colour is only a variety for these (red curry paste and green curry paste differ)
_COLOUR = {"red", "green", "yellow"}
_COLOUR_HEADS = {"chilli", "onion", "capsicum", "shallot", "bell pepper"}


_IRREGULAR = {"chillies": "chilli", "chilies": "chili", "leaves": "leaf", "knives": "knife"}


def _singular_word(w: str) -> str:
    if w in _IRREGULAR:
        return _IRREGULAR[w]
    if len(w) <= 3 or w.endswith("ss"):
        return w
    if w.endswith("ies"):
        return w[:-3] + "y"
    if w.endswith("ves"):
        return w[:-3] + "f"
    if w.endswith("oes"):
        return w[:-2]
    if w.endswith("s"):
        return w[:-1]
    return w


def match_key(name: str | None) -> str | None:
    """'boneless chicken thighs' -> 'chicken', 'tomatoes' -> 'tomato',
    'large red chilli' -> 'chilli', 'chicken stock cube' stays itself."""
    if not name:
        return None
    words = [_singular_word(w) for w in name.lower().split()]
    words = [w for w in words if w not in _SAME_THING]
    if len(words) > 1:
        words = [w for w in words if w not in _PARTS] or words
    if len(words) > 1 and " ".join(w for w in words if w not in _COLOUR) in _COLOUR_HEADS:
        words = [w for w in words if w not in _COLOUR]
    return " ".join(words) or name.lower()


def pantry_keys(items: list) -> set[str]:
    """Matching keys for what the user has at home."""
    return {k for k in (match_key(pantry_item(i)) for i in items or []) if k}


def recipe_ingredients(raw_list: list) -> list[str]:
    """Distinct canonical ingredients of a recipe, in original order, staples removed."""
    out = []
    for raw in raw_list or []:
        # some imported recipes store every ingredient in one line joined by "*"
        parts = [p for p in str(raw).split("*") if p.strip()] if "*" in str(raw) else [str(raw)]
        for part in parts:
            canon = recipe_ingredient(part.strip())
            if canon and not _is_staple(part, canon) and canon not in out:
                out.append(canon)
    return out
