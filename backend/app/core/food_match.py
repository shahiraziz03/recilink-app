"""
How alike two recipes are as food.

match = (same ingredients + same type of dish) / 2, both as Jaccard similarity,
so it is between 0 and 1. Basics (salt, oil, water...) are not counted.

For You uses it next to link prediction: link prediction only knows who saved a
recipe, so someone who saves only drinks would not get other drinks.
"""

import re

from app.core.ingredient_names import BASICS, basic_name, ingredient_name

# The recipe tags that say what kind of dish it is
FOOD_TYPES = {
    "chicken", "beef", "seafood", "noodles", "rice", "soup",
    "dessert", "drink", "breakfast", "snack",
}

# For a recipe without such a tag: words in its title
TITLE_WORDS = {
    "chicken": "chicken", "ayam": "chicken",
    "beef": "beef", "daging": "beef",
    "seafood": "seafood", "fish": "seafood", "ikan": "seafood", "salmon": "seafood",
    "prawn": "seafood", "prawns": "seafood", "shrimp": "seafood", "udang": "seafood",
    "noodle": "noodles", "noodles": "noodles", "mee": "noodles", "bihun": "noodles",
    "rice": "rice", "nasi": "rice",
    "soup": "soup", "sup": "soup",
    "cake": "dessert", "pudding": "dessert", "cookies": "dessert",
    "juice": "drink", "smoothie": "drink", "milkshake": "drink", "tea": "drink", "coffee": "drink",
}


def jaccard(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a | b else 0.0


def food_profile(title, ingredients, tags) -> tuple:
    """(ingredients, types of dish) of one recipe, ready for food_match."""
    names = {basic_name(i) for i in ingredients or [] if ingredient_name(i) not in BASICS} - {""}
    types = {str(t).strip().lower() for t in tags or []} & FOOD_TYPES
    if not types:
        types = {TITLE_WORDS[w] for w in re.findall(r"[a-z]+", str(title or "").lower()) if w in TITLE_WORDS}
    return names, types


def food_match(a: tuple, b: tuple) -> float:
    return (jaccard(a[0], b[0]) + jaccard(a[1], b[1])) / 2
