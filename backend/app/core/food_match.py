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

# How a type of dish reads in "Because you like ..."
TYPE_NAMES = {
    "chicken": "chicken dishes", "beef": "beef dishes", "seafood": "seafood",
    "noodles": "noodles", "rice": "rice dishes", "soup": "soups",
    "dessert": "desserts", "drink": "drinks", "breakfast": "breakfast dishes", "snack": "snacks",
}

# Same ingredients / all ingredients of both. With less than a third in common
# (many dishes have chicken, garlic and ginger) two recipes are not
# "similar" for a person, only the same type of dish.
SIMILAR_MIN = 1 / 3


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


def food_reason(food: tuple, closest: tuple, title: str, liked_types: dict) -> str:
    """
    Why the food match is high, in words that are true. closest: the saved or
    liked recipe that matches best. liked_types: {type of dish: how many of the
    user's recipes have it}, for a dish with more than one type.
    """
    same_types = food[1] & closest[1]
    if not same_types or jaccard(food[0], closest[0]) >= SIMILAR_MIN:
        return f"Similar to {title}"
    return f"Because you like {TYPE_NAMES[max(same_types, key=lambda t: (liked_types.get(t, 0), t))]}"
