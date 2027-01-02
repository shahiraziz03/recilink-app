"""
Dietary filtering (FR19, FR40) and shopping-list categories (FR48) for
canonical ingredient names (see services/canonical_ingredients).

Keyword rules over canonical names, matched on word boundaries so "egg" does
not hit "eggplant" and "butter" does not hit "buttercup".
"""
import re

_W = lambda words: re.compile(r"\b(" + "|".join(words) + r")\b")  # noqa: E731

_PORK_ALCOHOL = _W([
    "pork", "babi", "bacon", "ham", "lard", "pork belly", "wine", "beer", "rum",
    "sake", "mirin", "brandy", "liqueur", "whisky", "whiskey", "marsala",
])
_MEAT = _W([
    "chicken", "ayam", "beef", "daging", "lembu", "lamb", "kambing", "mutton", "duck",
    "itik", "turkey", "sausage", "nugget", "meat", "liver", "hati lembu", "bones",
    "pepperoni", "salami", "patty", "shawarma", "gelatin", "pork", "bacon", "ham",
])
_SEAFOOD = _W([
    "fish", "ikan", "prawn", "prawns", "udang", "shrimp", "squid", "sotong", "crab",
    "crabstick", "crab sticks", "ketam", "clam", "clams", "kerang", "cockles", "anchovy",
    "anchovies", "bilis", "salmon", "tuna", "sardine", "mackerel", "tenggiri", "siakap",
    "oyster sauce", "belacan", "shrimp paste", "budu", "fish sauce", "fishball",
    "fish ball", "fish cake", "scallop", "mussel", "seafood",
])
_ANIMAL_PRODUCT = _W([
    "milk", "susu", "cheese", "keju", "butter", "mentega", "cream", "yogurt", "yoghurt",
    "egg", "egg yolk", "telur", "ghee", "condensed milk", "evaporated milk", "buttermilk",
    "mayo", "mayonnaise", "mayonis", "honey", "madu", "sour cream", "whipping cream",
    "milk powder", "creamer",
])
_PLANT_MILK = _W(["coconut milk", "santan", "soy milk", "oat milk", "almond milk"])
_GLUTEN = _W([
    "flour", "tepung", "bread", "breadcrumb", "breadcrumbs", "panko", "roti", "bun", "buns",
    "noodles", "noodle", "mee", "pasta", "spaghetti", "macaroni", "fettucini", "ramen",
    "udon", "soy sauce", "kicap", "biscuit", "biscuits", "oat", "oats", "paratha",
    "tortilla", "wheat", "barley", "cornflakes", "semolina", "flatbread", "brioche",
])
_GLUTEN_FREE_OK = _W([
    "rice flour", "tapioca flour", "cornflour", "corn flour", "corn tortillas",
    "rice noodles", "flat rice noodles", "glutinous rice flour", "tepung beras",
    "tepung jagung", "tepung ubi", "bihun", "rice vermicelli", "wheat starch",
])
# Allergens (FR17 "allergen-free"): nuts, dairy and shellfish are among the most
# common. "nut" on a word boundary does not hit "coconut" or "nutmeg".
_NUTS = _W([
    "nut", "nuts", "peanut", "peanuts", "kacang tanah", "groundnut", "almond", "almonds",
    "badam", "cashew", "cashews", "gajus", "walnut", "walnuts", "pecan", "pecans", "hazelnut",
    "hazelnuts", "pistachio", "pistachios", "macadamia", "pine nuts", "peanut butter",
    "kuah kacang", "satay sauce", "almond milk", "praline", "marzipan", "nutella",
])
_DAIRY = _W([
    "milk", "susu", "cheese", "keju", "butter", "mentega", "cream", "yogurt", "yoghurt",
    "ghee", "minyak sapi", "condensed milk", "evaporated milk", "buttermilk", "sour cream",
    "whipping cream", "milk powder", "susu tepung", "creamer", "ice cream", "custard",
    "mascarpone", "ricotta", "mozzarella", "parmesan", "cheddar", "paneer", "whey", "casein",
])
_NOT_DAIRY = _W(["coconut milk", "santan", "soy milk", "oat milk", "almond milk", "peanut butter",
                 "cocoa butter", "coconut cream", "non-dairy creamer"])
# Crustaceans and molluscs, including the shrimp in belacan and dried shrimp
_SHELLFISH = _W([
    "prawn", "prawns", "udang", "shrimp", "shrimps", "dried shrimp", "udang kering", "heh bee",
    "shrimp paste", "belacan", "cencaluk", "crab", "crabs", "ketam", "crabstick", "crab sticks",
    "lobster", "squid", "sotong", "cuttlefish", "octopus", "clam", "clams", "kerang", "lala",
    "cockles", "mussel", "mussels", "oyster", "oysters", "oyster sauce", "scallop", "scallops",
    "siput", "abalone",
])
_HIGH_CARB = _W([
    "rice", "nasi", "beras", "noodles", "noodle", "mee", "pasta", "spaghetti", "macaroni",
    "bread", "flour", "tepung", "potato", "potatoes", "kentang", "sugar", "gula", "honey",
    "madu", "paratha", "tortilla", "oat", "oats", "cornflakes", "banana", "pisang",
    "condensed milk", "biscuit", "biscuits", "bun", "buns",
])


def _vegetarian_ok(name: str) -> bool:
    return not (_MEAT.search(name) or _SEAFOOD.search(name))


def _vegan_ok(name: str) -> bool:
    if not _vegetarian_ok(name):
        return False
    return not _ANIMAL_PRODUCT.search(name) or bool(_PLANT_MILK.search(name))


def _gluten_ok(name: str) -> bool:
    return not _GLUTEN.search(name) or bool(_GLUTEN_FREE_OK.search(name))


def _dairy_ok(name: str) -> bool:
    return not _DAIRY.search(name) or bool(_NOT_DAIRY.search(name))


# Diet name (as stored in the profile, case-insensitive) -> ingredient check.
# Mediterranean is a style, not an exclusion rule, so it filters nothing (and
# the mobile app no longer offers it). Allergen-free = nut-, dairy-, shellfish-free.
RULES = {
    "halal": lambda n: not _PORK_ALCOHOL.search(n),
    "vegetarian": _vegetarian_ok,
    "vegan": _vegan_ok,
    "plant-based": _vegan_ok,
    "gluten-free": _gluten_ok,
    "nut-free": lambda n: not _NUTS.search(n),
    "dairy-free": _dairy_ok,
    "shellfish-free": lambda n: not _SHELLFISH.search(n),
    "keto": lambda n: not _HIGH_CARB.search(n),
}


def active_rules(diets: list[str] | None) -> list:
    return [RULES[d.strip().lower()] for d in (diets or []) if d and d.strip().lower() in RULES]


def ingredient_ok(name: str, rules: list) -> bool:
    n = name.lower()
    return all(rule(n) for rule in rules)


def recipe_ok(ingredients: list[str], rules: list) -> bool:
    """True if every canonical ingredient of the recipe passes every active diet."""
    return not rules or all(ingredient_ok(i, rules) for i in ingredients)


# ── Shopping-list category (the three sections the mobile list already uses) ──
_PROTEIN = re.compile("|".join(p.pattern for p in (_MEAT, _SEAFOOD, _ANIMAL_PRODUCT)) + r"|\b(tofu|tauhu|tempeh|tempe)\b")
_PRODUCE = _W([
    "onion", "onions", "bawang", "garlic", "shallot", "shallots", "chilli", "chili", "cili",
    "ginger", "halia", "lemongrass", "serai", "tomato", "tomatoes", "potato", "potatoes",
    "kentang", "carrot", "carrots", "cabbage", "kobis", "spinach", "bayam", "lime", "limau",
    "lemon", "leaf", "leaves", "daun", "bean sprouts", "taugeh", "cucumber", "timun",
    "pandan", "coriander", "spring onion", "mushroom", "mushrooms", "cendawan", "banana",
    "pisang", "apple", "mango", "pineapple", "nanas", "lettuce", "kailan", "sawi",
    "bok choy", "eggplant", "terung", "okra", "bendi", "celery", "basil", "kantan",
    "galangal", "lengkuas", "capsicum", "bell pepper", "long beans", "kacang panjang",
    "corn", "jagung", "cauliflower", "broccoli", "scallion", "parsley", "mint", "pudina",
    "turmeric", "kunyit", "avocado", "strawberry", "orange", "durian", "coconut",
])


def category(name: str) -> str:
    n = name.lower()
    if _PROTEIN.search(n) and not _PLANT_MILK.search(n) and not n.startswith("eggplant"):
        return "Dairy & Proteins"
    if _PRODUCE.search(n):
        return "Produce"
    return "Pantry"
