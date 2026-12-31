"""
One name per ingredient.

The graph matches ingredients by their exact name, so "tomato" and "tomatoes"
would be two different ingredients. Every name that enters the app (a new
recipe, an edit, a list to get recommendations for) goes through
ingredient_name().

Where the mobile branch already has a fixed name for an ingredient
(services/ingredient_normalizer.py), the same name is used here.
"""

import re

# name to use: other names for the same ingredient
SAME_INGREDIENT = {
    # singular and plural
    "tomato": ["tomatoes"],
    "egg": ["eggs"],
    "onion": ["onions"],
    "potato": ["potatoes"],
    "carrot": ["carrots"],
    "lemon": ["lemons"],
    "lime": ["limes"],
    "banana": ["bananas"],
    "cucumber": ["cucumbers"],
    "shallots": ["shallot"],
    "prawns": ["prawn", "shrimp", "shrimps"],
    "mushrooms": ["mushroom"],
    "peanuts": ["peanut"],
    "bean sprouts": ["bean sprout"],
    "curry leaves": ["curry leaf"],
    "pandan leaves": ["pandan leaf"],
    "turmeric leaves": ["turmeric leaf"],
    "kaffir lime leaves": ["kaffir lime leaf"],
    # two names or spellings for the same thing
    "chilli": ["chili", "chillies", "chilies"],
    "bird's eye chilli": ["bird's eye chili", "bird's eye chillies", "bird's eye chilies"],
    "anchovies": ["dried anchovies"],
    "chicken": ["chicken pieces"],
    "minced beef": ["beef mince", "ground beef"],
    "salmon": ["salmon fillet"],
    "bell pepper": ["bell peppers", "capsicum"],
    "spring onion": ["spring onions", "green onion", "green onions", "scallion", "scallions"],
    "torch ginger bud": ["torch ginger flower"],
    "oregano": ["dried oregano"],
    "paprika": ["paprika powder"],
    "yogurt": ["yoghurt", "plain yogurt", "plain yoghurt"],
    "condensed milk": ["sweetened condensed milk"],
    "cheddar cheese": ["cheddar"],
    "gruyere": ["gruyere cheese"],
    "mozzarella": ["mozzarella cheese", "fresh mozzarella"],
    "parmesan": ["parmesan cheese"],
    "palm sugar": ["gula melaka"],
    "sweet soy sauce": ["kecap manis"],
    "vanilla essence": ["vanilla", "vanilla extract"],
    "baking soda": ["bicarbonate of soda"],
    "cooked rice": ["cooked white rice"],
}

# Words that only say the cut or the form. With "chicken" at home you can make a
# recipe with "chicken thigh", but with "milk" not one with "coconut milk".
FORM_WORDS = {
    "fresh", "frozen", "canned", "whole", "large", "minced", "cooked",
    "breast", "thigh", "fillet", "wing", "wings", "drumstick", "drumsticks",
    "sirloin", "chuck", "white", "basmati", "jasmine", "all-purpose", "sea",
}

# Almost every kitchen has these, and most recipes use them. The pantry does not
# count them as missing and does not suggest to buy them.
BASICS = {"salt", "sea salt", "sugar", "black pepper", "cooking oil", "olive oil", "water"}

_NAME = {other: name for name, others in SAME_INGREDIENT.items() for other in others}
_CHILLI = re.compile(r"\bchil(?:i|ies|lies)\b")
MIN_LETTERS = 3


def _clean(text) -> str:
    return " ".join(str(text or "").replace("\u2019", "'").lower().split())


def ingredient_name(text) -> str:
    """The one name to store and compare: lowercase, single spaces, no variants."""
    cleaned = _CHILLI.sub("chilli", _clean(text))
    return _NAME.get(cleaned, cleaned)


def ingredient_names(items) -> list:
    """Names of a list of ingredients, in order, without blanks and repeats."""
    return [n for n in dict.fromkeys(ingredient_name(i) for i in items or []) if n]


def basic_name(text) -> str:
    """The name without words for the cut or form: "chicken thigh" gives "chicken"."""
    name = ingredient_name(text)
    return " ".join(w for w in name.split() if w not in FORM_WORDS) or name


def with_names(details):
    """ingredient_details with the same names as the ingredient list, so the
    recipe page still finds the amount of each ingredient."""
    if details is None:
        return None
    return [{**d, "name": ingredient_name(d.get("name"))} for d in details]


def names_also_called(text) -> list:
    """Names with another name that has a word starting with this text:
    "shrimp" gives ["prawns"]. For search boxes, where people type any of them."""
    start = _clean(text)
    if len(start) < MIN_LETTERS:
        return []
    return [name for name, others in SAME_INGREDIENT.items()
            if any(f" {start}" in f" {other}" for other in others)]


def other_names(text) -> list:
    """All other names of this ingredient."""
    return SAME_INGREDIENT.get(ingredient_name(text), [])
