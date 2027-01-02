"""
Raw ingredient text / pantry entries -> canonical ingredient names, for the live API.

Recipes come in two kinds, and both must work:
  - scraped and mobile recipes keep the whole line ("2 cawan santan pekat").
    The mapping written by scripts/normalize_ingredients.py --apply is used:
    (:Ingredient {name: raw})-[:NORMALIZES_TO]->(:CanonicalIngredient {name, aliases})
  - web recipes already store one clean name per ingredient ("coconut milk").
    In a database where that script never ran, a clean name is used as it is:
    cleaning it again would turn "cream cheese" into "cheese" and "coconut
    water" into "water".

Nothing here waits for a database. keep_names_fresh() loads the names in the
background, so pages stay fast and keep working while Neo4j is off.
"""
import asyncio
import logging
import re
from collections import Counter

from sqlalchemy import select

from app.core.ingredient_names import ingredient_name, names_also_called
from app.db.graph import GraphUnavailable, read_graph
from app.db.session import SessionLocal
from app.models.recipe import Recipe
from app.services.ingredient_normalizer import (
    QUANTITY_WORDS, UNITS, cut_chatter, lookup, normalize, strip_quantities, MALAY,
)

log = logging.getLogger("recilink.ingredients")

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


# ── Names in memory ───────────────────────────────────────────────────────────

REFRESH_SECONDS = 600  # read again after a normalize_ingredients.py --apply
RETRY_SECONDS = 30     # while Neo4j is off
MAX_NAME_LENGTH = 60

# In a whole line, never in a name: an amount, a list, or "a pinch of ..., sliced"
_NOT_A_NAME = re.compile(
    r"\d|[,:;*/&]|^(?:a|an|one|about)\s|\b(?:of|for|or|and|to|with|dan|untuk|yang|dengan)\b"
    r"|^(?:" + "|".join(map(re.escape, sorted(UNITS, key=len, reverse=True))) + r")\b."
    r"|\b(?:" + "|".join(map(re.escape, QUANTITY_WORDS)) + r")\b")

_raw: dict = {}        # raw line -> canonical name (from Neo4j)
_aliases: dict = {}    # short spelling -> canonical name (from Neo4j)
_names: set = set()    # every canonical name
_counts = Counter()    # canonical name -> number of recipes
_cleaned: dict = {}    # lines cleaned on the fly, so each one is cleaned once
_changed = None        # asyncio.Event, set while keep_names_fresh() runs


def _is_clean_name(name: str) -> bool:
    """
    "coconut milk" is a name. "2 cawan santan", "chicken, sliced" and "bawang putih"
    are not: they have an amount, a note, or a Malay word with a fixed English name.
    """
    if not 0 < len(name) <= MAX_NAME_LENGTH or _NOT_A_NAME.search(re.sub(r"\(.*?\)", "", name).strip()):
        return False
    return (lookup(name, set()) or name) in name


async def load_names() -> bool:
    """Read the names again. False when Neo4j was not available."""
    global _raw, _aliases, _names, _counts, _cleaned
    async with SessionLocal() as db:
        recipes = (await db.execute(select(Recipe.ingredients))).scalars().all()
    graph_ok = True
    raw, aliases, names = _raw, _aliases, set(_raw.values())
    try:
        rows = await read_graph("MATCH (i:Ingredient)-[:NORMALIZES_TO]->(c:CanonicalIngredient) "
                                "RETURN i.name AS raw, c.name AS canon")
        listed = await read_graph("MATCH (c:CanonicalIngredient) RETURN c.name AS name, c.aliases AS aliases")
        raw, aliases, names = {}, {}, {r["name"] for r in listed}
        for r in rows:
            raw[r["raw"]] = r["canon"]
            raw.setdefault(r["raw"].lower(), r["canon"])
        for r in listed:
            for a in r["aliases"] or []:
                aliases.setdefault(a, r["name"])
    except GraphUnavailable:
        graph_ok = False
    if not aliases:  # the script never ran here: the recipes have clean names already
        names |= {n for lines in recipes for n in map(ingredient_name, lines or [])
                  if n not in raw and _is_clean_name(n)}
    _raw, _aliases, _names, _cleaned = raw, aliases, names, {}
    _counts = Counter(n for lines in recipes for n in recipe_ingredients(lines, staples=()))
    return graph_ok


async def keep_names_fresh() -> None:
    """Runs while the API runs."""
    global _changed
    _changed = asyncio.Event()
    while True:
        try:
            ok = await load_names()
        except Exception:  # e.g. PostgreSQL is down for a moment
            log.exception("Could not load the ingredient names")
            ok = False
        try:
            await asyncio.wait_for(_changed.wait(), REFRESH_SECONDS if ok else RETRY_SECONDS)
        except asyncio.TimeoutError:
            pass
        _changed.clear()


def names_changed() -> None:
    """Call after a recipe is added, edited or deleted."""
    if _changed is not None:
        _changed.set()


# ── Lookups ───────────────────────────────────────────────────────────────────

def _known(name: str) -> str | None:
    """The canonical name when this is one, also "tomatoes" for "tomato"."""
    if name in _names:
        return name
    same = ingredient_name(name)
    return same if same in _names else None


def recipe_ingredient(raw: str) -> str | None:
    """Canonical name for one raw recipe ingredient line. None = not a real ingredient."""
    raw = str(raw)
    name = ingredient_name(raw)  # how the line is written in Neo4j
    hit = _raw.get(raw) or _raw.get(raw.lower()) or _raw.get(name) or _known(raw.lower().strip())
    if not hit and not _aliases and _is_clean_name(name):  # a new name, not in any recipe yet
        hit = name
    if hit:
        return hit
    # recipe added after the last pipeline run: clean it on the fly
    if raw not in _cleaned:
        name = normalize(raw, _names)[0]
        _cleaned[raw] = (_known(name) or name) if name else None
    return _cleaned[raw]


def pantry_item(text: str) -> str | None:
    """Canonical name for something the user typed into their pantry ("santan", "Garlic")."""
    t = text.lower().strip()
    if not t:
        return None
    cleaned = cut_chatter(strip_quantities(t))
    hit = _known(t) or _known(cleaned) or _aliases.get(cleaned)
    if hit:
        return hit
    name = normalize(t, _names)[0] or cleaned
    return _known(name) or name or None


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


_IRREGULAR = {"chillies": "chilli", "chilies": "chili", "leaves": "leaf", "halves": "half",
              "loaves": "loaf", "cookies": "cookie", "brownies": "brownie"}


def _singular_word(w: str) -> str:
    if w in _IRREGULAR:
        return _IRREGULAR[w]
    if len(w) <= 3 or w.endswith("ss"):
        return w
    if w.endswith("ies"):
        return w[:-3] + "y"
    if w.endswith(("oes", "shes", "ches", "xes")):  # tomatoes, radishes, peaches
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


def exact_name(text: str) -> str:
    """Canonical name of an ingredient picked from a list. Unlike pantry_item()
    it never guesses: "soy milk" stays "soy milk" and does not become "milk"."""
    t = ingredient_name(text)
    return _known(t) or _aliases.get(t) or ingredient_name(MALAY.get(t, t))


def suggest_names(text: str, limit: int = 10) -> list[str]:
    """Names for the search box, most used first. Other names count too:
    "shrimp" gives "prawns" and "santan" gives "coconut milk"."""
    q = " ".join(text.lower().split())
    if not q:
        return []
    also = set(names_also_called(q))
    if len(q) >= 3:
        also |= {ingredient_name(name) for malay, name in MALAY.items() if malay.startswith(q)}
    also |= {name for alias, name in _aliases.items() if alias.startswith(q)}
    found = [n for n in _names if q in n or n in also]
    return sorted(found, key=lambda n: (-_counts[n], n))[:limit]


def _is_staple(raw: str, canon: str | None, staples=STAPLES) -> bool:
    if not canon or canon not in staples:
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


def recipe_ingredients(raw_list: list, staples=STAPLES) -> list[str]:
    """Distinct canonical ingredients of a recipe, in original order, staples removed."""
    out = []
    for raw in raw_list or []:
        # some imported recipes store every ingredient in one line joined by "*"
        parts = [p for p in str(raw).split("*") if p.strip()] if "*" in str(raw) else [str(raw)]
        for part in parts:
            canon = recipe_ingredient(part.strip())
            if canon and not _is_staple(part, canon, staples) and canon not in out:
                out.append(canon)
    return out
