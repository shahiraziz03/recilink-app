"""
Taste statistics for the dashboard (UC-19): which ingredients and cuisines a
person's saved and posted recipes have in common.

Plain functions on PostgreSQL rows, no database or Neo4j calls.
"""

import math
import re
from collections import Counter, defaultdict
from typing import Dict, List, Optional

from app.db.neo4j import normalize_title

# In almost every kitchen, so they say nothing about a person's taste
BASIC_INGREDIENTS = {
    "salt", "sea salt", "sugar", "white sugar", "water", "hot water", "warm water",
    "cold water", "ice", "ice cube", "oil", "cooking oil", "vegetable oil", "olive oil",
    "pepper", "black pepper", "white pepper", "salt and pepper", "seasoning powder", "msg",
}

# "chicken stock cube", "vegetable broth": also basics
_STOCK = re.compile(r"\b(stock|broth|bouillon)\b")

# Dish groups, first match wins. Whole words only: "egg" is not "eggplant".
MAIN_GROUPS = [
    ("Chicken", ("chicken", "ayam")),
    ("Beef", ("beef", "daging", "lembu")),
    ("Lamb & mutton", ("lamb", "kambing", "mutton")),
    ("Pork", ("pork", "bacon", "pancetta", "guanciale")),
    ("Seafood", ("fish", "ikan", "prawn", "udang", "shrimp", "squid", "sotong", "crab",
                 "clam", "kerang", "cockle", "salmon", "tuna", "sardine", "mackerel", "siakap")),
    ("Egg", ("egg", "telur")),
    ("Tofu & tempeh", ("tofu", "tauhu", "tempeh", "tempe")),
]
SWEET_TAGS = {"dessert", "drink"}
SWEET_GROUP = "Desserts & drinks"
OTHER_GROUP = "Vegetables & others"
# "chicken stock" or "fish sauce" flavours a dish, it is not the main ingredient
_FLAVOURING = re.compile(
    r"\b(stock|broth|powder|cube|seasoning|sauce|paste|dried|noodles?)\b")

MIN_SHARE = 0.25  # a signature is in at least a quarter of the person's recipes
MIN_LIFT = 1.5    # and at least 1.5 times as common as in all recipes
TOP_INGREDIENTS = 5


def ingredient_key(name) -> str:
    """Same key for "Tomato" and "tomatoes". Only for matching, never shown."""
    text = normalize_title(str(name or ""))
    if text.endswith("oes"):
        return text[:-2]
    if text.endswith("ies") and len(text) > 4:
        return text[:-3] + "y"
    if text.endswith("s") and not text.endswith(("ss", "us", "is")):
        return text[:-1]
    return text


def ingredient_keys(ingredients) -> List[str]:
    """Keys of a recipe's ingredients, in order, without basics or repeats."""
    keys = dict.fromkeys(ingredient_key(i) for i in ingredients or [])
    return [k for k in keys if k and k not in _BASIC_KEYS and not _STOCK.search(k)]


_BASIC_KEYS = {ingredient_key(b) for b in BASIC_INGREDIENTS}


def display_names(ingredient_lists) -> Dict[str, str]:
    """{ key: the spelling most recipes use }"""
    spellings = defaultdict(Counter)
    for ingredients in ingredient_lists:
        for i in ingredients or []:
            text = normalize_title(str(i or ""))
            if text:
                spellings[ingredient_key(text)][text] += 1
    return {k: min(c, key=lambda s: (-c[s], s)) for k, c in spellings.items()}


def clean_cuisine(cuisine) -> Optional[str]:
    """None for an empty cuisine and for "General", which is not a cuisine."""
    text = str(cuisine or "").strip()
    return None if text.lower() in ("", "general", "other", "others") else text


def main_group(ingredients, tags) -> str:
    if SWEET_TAGS & {str(t).strip().lower() for t in tags or []}:
        return SWEET_GROUP
    names = [ingredient_key(i) for i in ingredients or []]
    names = [n for n in names if not _FLAVOURING.search(n)]
    for label, words in MAIN_GROUPS:
        if any(re.search(rf"\b{w}s?\b", n) for n in names for w in words):
            return label
    return OTHER_GROUP


def rank_by_distinctiveness(mine: Counter, everyone: Counter, total: int) -> List[str]:
    """
    Ingredient keys, the most personal first (TF-IDF):
        score = my recipes that use it x ln(all recipes / recipes that use it)
    A plain count puts garlic first for almost everybody.
    """
    def score(key):
        return mine[key] * math.log(max(total, 1) / max(everyone[key], 1))
    return sorted(mine, key=lambda k: (-score(k), -mine[k], k))


def pick_signature(mine: Counter, my_total: int, everyone: Counter, total: int) -> Optional[str]:
    """
    The ingredient that sets this person apart, or None when nothing does.
    It must be in 2 or more of their recipes, and pass MIN_SHARE and MIN_LIFT.
    """
    need = max(2, math.ceil(my_total * MIN_SHARE))
    for key in rank_by_distinctiveness(mine, everyone, total):
        if mine[key] >= need and mine[key] / my_total >= MIN_LIFT * everyone[key] / max(total, 1):
            return key
    return None


def graph_ingredients(mine: Counter, everyone: Counter, total: int,
                      signature: Optional[str] = None) -> List[str]:
    """
    Up to 5 ingredients to explore: the signature, then those shared by 2+
    recipes, at least 3 if possible.
    """
    ranked = rank_by_distinctiveness(mine, everyone, total)
    if signature:
        ranked = [signature] + [k for k in ranked if k != signature]
    shared = [k for k in ranked if mine[k] >= 2][:TOP_INGREDIENTS]
    if len(shared) < 3:
        shared += [k for k in ranked if k not in shared][:3 - len(shared)]
    return shared
