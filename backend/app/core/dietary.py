"""
Ingredient-based dietary filter (halal, vegetarian, vegan).

How it matches:
  - Whole words only, so "rum" does not match "drumstick", "ham" does not
    match "graham", "egg" does not match "eggplant", "gin" not "ginger".
    Plural "s" / "es" is allowed ("eggs", "anchovies" is listed itself).
    Joined words like "meatball" and "buttermilk" are listed on their own.
  - Safe phrases are removed first, so "coconut milk", "santan" and
    "peanut butter" do not count as dairy for vegans.
  - English and Malay ingredient names.
  - Typos count too: "prok" is hidden like "pork". Only for words that are not
    a food name we know, so "beet" is never read as "beer".

Limitation: this checks ingredient names only. It cannot confirm halal
slaughter or certification.
"""

import re
from functools import lru_cache

from app.core.food_words import closest, single_words
from app.services.ingredient_normalizer import CUT_AT, PREP_PREFIXES, PREP_WORDS, QUANTITY_WORDS, UNITS

# ── Word lists ──────────────────────────────────────────────────────────────

NON_HALAL = [
    # pork
    "pork", "lard", "bacon", "ham", "prosciutto", "pancetta", "salami",
    "pepperoni", "chorizo", "char siu", "babi", "khinzir",
    "chinese sausage", "lap cheong", "guanciale", "mortadella",
    # alcohol
    "wine", "beer", "alcohol", "rum", "brandy", "sake", "mirin", "shaoxing",
    "hua tiao", "whisky", "whiskey", "vodka", "gin", "liqueur", "kahlua",
    "marsala",
    "cognac", "sherry", "arak",
    # usually from pork
    "gelatin", "gelatine", "marshmallow", "suet",
]

MEAT_AND_SEAFOOD = [
    # meat (English)
    "chicken", "beef", "lamb", "pork", "mutton", "veal", "duck", "turkey",
    "venison", "goose", "meat", "bacon", "ham", "sausage", "pepperoni",
    "salami", "chorizo", "lard", "suet", "pancetta", "prosciutto",
    "guanciale", "mortadella", "char siu", "lap cheong",
    # seafood (English)
    "fish", "prawn", "shrimp", "crab", "squid", "octopus", "anchovy",
    "anchovies", "tuna", "salmon", "sardine", "mackerel", "snapper",
    "sea bass", "stingray", "oyster", "clam", "scallop", "lobster",
    "cockle", "mussel", "seafood",
    # meat and seafood (Malay)
    "ayam", "daging", "kambing", "lembu", "itik", "udang", "sotong",
    "ketam", "kerang", "ikan", "hebi",
    # hidden seafood (pastes, sauces and stock)
    "belacan", "budu", "cincalok", "petis", "worcestershire",
    "caesar dressing", "dashi", "bonito",
    # animal gelatin
    "gelatin", "gelatine", "marshmallow",
    # joined words that whole-word matching would miss
    "meatball", "fishball", "fishcake", "crabmeat", "crabstick",
    "keropok lekor", "otak-otak",
]

ANIMAL_PRODUCTS = [
    "milk", "cream", "butter", "cheese", "egg", "honey", "yogurt", "yoghurt",
    "ghee", "whey", "mayonnaise", "mayo", "custard",
    # cultured milk drinks (Vitagen, Yakult)
    "probiotic drink",
    # cheese names without the word "cheese"
    "parmesan", "parmigiano", "mozzarella", "cheddar", "gruyere", "pecorino",
    "mascarpone", "ricotta", "feta",
    # Malay
    "telur", "susu", "keju", "mentega", "madu", "dadih",
    # joined words that whole-word matching would miss
    "buttermilk", "buttercream", "cheesecake", "eggnog", "milkshake",
]

# Removed from the ingredient text before checking
SAFE_PHRASES = {
    "halal": [
        "halal gelatin", "halal gelatine", "halal marshmallow",
        "halal marshmallows", "halal chinese sausage", "chicken chinese sausage",
    ],
    "vegetarian": [
        "oyster mushroom", "vegetarian oyster sauce", "mushroom oyster sauce",
        "vegan worcestershire", "vegetarian worcestershire",
    ],
    "vegan": [
        "oyster mushroom", "vegetarian oyster sauce", "mushroom oyster sauce",
        "vegan worcestershire", "coconut milk", "coconut cream", "santan", "peanut butter",
        "almond milk", "soy milk", "soya milk", "oat milk", "rice milk",
        "cocoa butter", "vegan butter", "vegan cheese", "vegan mayo",
        "vegan mayonnaise", "vegan parmesan", "vegan mozzarella", "eggless", "egg free", "egg-free", "dairy free",
        "dairy-free", "susu kelapa",
    ],
}

RULES = {
    "halal": NON_HALAL,
    "vegetarian": MEAT_AND_SEAFOOD,
    "vegan": MEAT_AND_SEAFOOD + ANIMAL_PRODUCTS,
}


def _pattern(words):
    # longest first, so "sea bass" is tried before shorter words
    alts = "|".join(re.escape(w) for w in sorted(set(words), key=len, reverse=True))
    return re.compile(rf"(?<![a-z])({alts})(?:s|es)?(?![a-z])")


_PATTERNS = {diet: _pattern(words) for diet, words in RULES.items()}
_SAFE = {diet: _pattern(words) for diet, words in SAFE_PHRASES.items()}
_SINGLE = {diet: {w for w in words if " " not in w} for diet, words in RULES.items()}
_WORD = re.compile(r"[a-z]+")
# Ordinary words that are one letter away from a word above
_NOT_TYPOS = {"baba", "batter", "better", "brand", "korang", "made", "mapo", "melt", "safe", "same",
              "whisk", "wide", "wins"}
# and the words of a whole line, like "2 sudu besar" ("susu" is milk)
_NOT_TYPOS |= {w for part in (UNITS, QUANTITY_WORDS, CUT_AT, PREP_PREFIXES, PREP_WORDS) for text in part for w in text.split()}


@lru_cache(maxsize=4096)
def _typo_of(word: str, diet: str):
    """The word of this diet that was probably meant: "prok" gives "pork"."""
    if word in single_words() or word in _NOT_TYPOS:
        return None
    # People almost never get the first letter wrong: "fork" is not "pork"
    found = closest(word, [w for w in _SINGLE[diet] if w[0] == word[0]], limit=1)
    return found[0][1] if found else None


# ── API ─────────────────────────────────────────────────────────────────────

def violations(ingredients: list, diet: str) -> list:
    """List of (ingredient, matched word) that break this diet."""
    diet = str(diet).strip().lower()
    pattern = _PATTERNS.get(diet)
    if pattern is None:
        return []
    found = []
    for ing in ingredients or []:
        text = re.sub(r"\s+", " ", str(ing).lower())
        safe = _SAFE.get(diet)
        if safe is not None:
            text = safe.sub(" ", text)
        m = pattern.search(text)
        word = m.group(1) if m else next(filter(None, (_typo_of(w, diet) for w in _WORD.findall(text))), None)
        if word:
            found.append((str(ing), word))
    return found


def passes_dietary_filter(ingredients: list, preferences: list) -> bool:
    """True if the recipe fits every dietary preference the user set."""
    if not preferences or not ingredients:
        return True
    if any(violations(ingredients, p) for p in preferences):
        return False
    # Diets this module has no word list for (gluten-free, keto, nut-free,
    # dairy-free, shellfish-free) use the canonical-ingredient rules in
    # services/dietary.py, the same ones Pantry matching uses, so a diet saved
    # on the profile filters browse and search too instead of being ignored.
    # halal, vegetarian and vegan above are unchanged.
    extra = [p for p in preferences if str(p).strip().lower() not in RULES]
    if extra:
        from app.services import canonical_ingredients, dietary  # lazy: avoids an import cycle
        rules = dietary.active_rules(extra)
        if rules and not dietary.recipe_ok(canonical_ingredients.recipe_ingredients(ingredients), rules):
            return False
    return True