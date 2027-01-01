"""Recipe-to-recipe similarity for "Find similar" / "More like this".

Before: Jaccard over raw ingredient text in Neo4j, so "3 cawan beras" and
"2 cups basmati rice" never matched, pantry staples (salt, water, oil) made
unrelated dishes look alike, and recipes sharing a title hid each other.

Now, for every pair of recipes:
  1. ingredients -> canonical names via the normalisation graph
     (Ingredient)-[:NORMALIZES_TO]->(CanonicalIngredient), staples removed
  2. light folding so near-duplicates meet: drop descriptors ("dried",
     "basmati", "fresh") and singularise ("pandan leaves" -> "pandan leaf")
  3. ingredient Jaccard on those sets
  4. title Jaccard on dish words ("nasi lemak" in both titles), ignoring
     filler words ("with", "the", "resepi")
  score = 0.7 * ingredient Jaccard + 0.3 * title Jaccard
"""

import re

from app.services import canonical_ingredients

INGREDIENT_WEIGHT = 0.7
TITLE_WEIGHT = 0.3

# Words that describe an ingredient without changing what it is
DESCRIPTORS = {
    "dried", "fresh", "basmati", "jasmine", "thick", "thin", "large", "small", "big",
    "red", "green", "fried", "toasted", "roasted", "ground", "whole", "chopped",
    "sliced", "minced", "crushed", "raw", "cooked", "boneless", "skinless", "kering",
}

# Title words that say nothing about the dish
TITLE_FILLER = {
    "with", "and", "the", "a", "an", "of", "in", "on", "for", "ala", "style", "my",
    "simple", "easy", "quick", "homemade", "recipe", "resepi", "cara", "sedap", "mudah",
    "dengan", "dan", "yang", "ini", "paling", "super", "best",
}


def _singular(word: str) -> str:
    if len(word) <= 3 or word.endswith("ss"):
        return word
    if word.endswith("ies"):
        return word[:-3] + "y"
    if word.endswith("ves"):
        return word[:-3] + "f"
    if word.endswith("oes"):
        return word[:-2]
    if word.endswith("s"):
        return word[:-1]
    return word


def fold(name: str) -> str:
    """'dried anchovies' -> 'anchovy', 'basmati rice' -> 'rice'."""
    words = [w for w in name.lower().split() if w not in DESCRIPTORS]
    return " ".join(_singular(w) for w in words) or name.lower()


def ingredient_set(raw_lines: list) -> set[str]:
    return {fold(c) for c in canonical_ingredients.recipe_ingredients(raw_lines or [])}


def title_words(title: str) -> set[str]:
    words = re.findall(r"[a-z]+", (title or "").lower())
    return {_singular(w) for w in words if w not in TITLE_FILLER and len(w) > 1}


def jaccard(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def rank_similar(target: dict, candidates: list[dict]) -> list[dict]:
    """target and candidates: {"id", "title", "ingredients"}. Returns candidates
    with score, ingredient_jaccard, title_similarity and shared, best first."""
    t_ing = ingredient_set(target["ingredients"])
    t_title = title_words(target["title"])
    out = []
    for c in candidates:
        if c["id"] == target["id"]:
            continue
        c_ing = ingredient_set(c["ingredients"])
        ing = jaccard(t_ing, c_ing)
        ttl = jaccard(t_title, title_words(c["title"]))
        score = INGREDIENT_WEIGHT * ing + TITLE_WEIGHT * ttl
        if score > 0:
            out.append({**c, "score": score, "ingredient_jaccard": ing,
                        "title_similarity": ttl, "shared": len(t_ing & c_ing)})
    out.sort(key=lambda x: (-x["score"], -x["shared"], x["id"]))
    return out
