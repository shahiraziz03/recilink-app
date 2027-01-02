"""
What the ingredient boxes suggest while someone types.

Three answers:
  suggestions   names the recipes use, with the number of recipes
  did_you_mean  nothing matched, but a known name is a few letters away
  known         False when we have never seen the name: the app then asks the
                user to check it. It is never refused, no list has every food.

Anyone can post a recipe, so a new name is not suggested to everybody at once.
It is suggested when it is a food we know, when it comes from the recipe
dataset, or when two different people used it.
"""

import re
import time

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.food_words import closest, food_words, is_food_word, single_words, without_plural
from app.core.ingredient_names import SAME_INGREDIENT, ingredient_name
from app.models.recipe import Recipe
from app.services.canonical_ingredients import recipe_ingredients
from app.services.ingredient_normalizer import MALAY

# Other names people type: "shrimp" for prawns, "santan" for coconut milk
OTHER_NAMES = {name: list(others) for name, others in SAME_INGREDIENT.items()}
for _malay, _name in MALAY.items():
    if ingredient_name(_malay) != ingredient_name(_name):
        OTHER_NAMES.setdefault(ingredient_name(_name), []).append(_malay)
_NAME_OF = {other: name for name, others in OTHER_NAMES.items() for other in others}

LIMIT = 6
PEOPLE_NEEDED = 2
KEEP_SECONDS = 5  # one person typing asks many times in a row

_kept = {"at": 0.0, "names": {}}


async def recipe_names(db: AsyncSession) -> dict:
    """{name: {"recipes": number of recipes, "people": ids of who posted them,
    "dataset": one of the recipes is from the dataset}}"""
    if _kept["names"] and time.monotonic() - _kept["at"] < KEEP_SECONDS:
        return _kept["names"]
    names = {}
    rows = await db.execute(select(Recipe.ingredients, Recipe.contributor_id, Recipe.source))
    for ingredients, person, source in rows.all():
        for name in recipe_ingredients(ingredients, staples=()):
            entry = names.setdefault(name, {"recipes": 0, "people": set(), "dataset": False})
            entry["recipes"] += 1
            entry["people"].add(person)
            entry["dataset"] = entry["dataset"] or source != "user"
    _kept.update(at=time.monotonic(), names=names)
    return names


def _shown(names: dict, me) -> dict:
    """The names this user may see as a suggestion."""
    return {
        name: entry for name, entry in names.items()
        if entry["dataset"] or len(entry["people"]) >= PEOPLE_NEEDED or me in entry["people"] - {None}
        or is_food_word(name)
    }


def _row(name: str, names: dict, other=None) -> dict:
    # other: the name the user typed, when the recipes use another one
    return {"name": name, "recipes": names.get(name, {}).get("recipes", 0), "other_name": other}


def _clean(text) -> str:
    return " ".join(str(text or "").replace("\u2019", "'").lower().split())


def _place(text: str, name: str):
    """How well the name fits what is typed: 0 the same, 1 the start, 2 the
    start of another word. None: not at all ("table" is not "vegetable")."""
    if name == text:
        return 0
    if name.startswith(text):
        return 1
    return 2 if f" {text}" in re.sub(r"[^\w'-]+", " ", name) else None


def _same_food(name: str, shown: dict):
    """The name the recipes use for this one: "almonds" gives "almond"."""
    if name in shown:
        return name
    forms = [*without_plural(name), f"{name}s"]
    return next((f for f in forms if f in shown), None)


def _matches(text: str, names: dict, shown: dict, in_recipes: bool) -> list:
    found = {}
    for name in shown:
        place = _place(text, name)
        if place is not None:
            found[name] = (place, None)
    for name, others in OTHER_NAMES.items():
        places = [(p, o) for o in others if (p := _place(text, o)) is not None]
        if places and name in shown and name not in found:
            place, other = min(places)
            # "tomatoes" and "tomato" look the same, so only "shrimp" is worth showing
            found[name] = (place, None if other[:4] == name[:4] else other)
    exact = ingredient_name(text)
    same = exact if exact in names else _same_food(exact, shown)
    if same:
        found.setdefault(same, (0, None))  # the whole name was typed
    if not in_recipes and _NAME_OF.get(text, text) not in {text, *found}:
        found[_NAME_OF[text]] = (0, text)  # "kambing" is mutton, also before a recipe uses it
    ranked = sorted(found, key=lambda n: (found[n][0], -names.get(n, {}).get("recipes", 0), n))
    return [_row(n, names, found[n][1]) for n in ranked[:LIMIT]]


def _did_you_mean(text: str, names: dict, shown: dict, in_recipes: bool) -> list:
    """The known names that are the fewest letters away, at most two. Names the
    recipes use come first."""
    called = {name: name for name in shown}
    for name, others in OTHER_NAMES.items():
        if name in shown:
            called.update({o: name for o in others})
    close = closest(text, called, 1 if len(text) < 6 else 2)
    if close:
        best = [called[c] for mistakes, c in close if mistakes == close[0][0]]
        # People almost never get the first letter wrong
        best.sort(key=lambda n: (n[0] != text[0], -names[n]["recipes"], n))
        return [_row(n, names) for n in dict.fromkeys(best)][:2]

    # Word by word: "chiken" in "boneless chiken thigh"
    words = {word for name in shown for word in re.findall(r"[a-z'-]+", name)}
    fixed = ingredient_name(" ".join(_fix_word(w, words) for w in text.split()))
    if " " in text and fixed != text and (fixed in names or not in_recipes):
        return [_row(fixed, names)]
    if in_recipes:
        return []
    # Foods that no recipe uses yet. Fewer letters off, because many foods look alike
    close = closest(text, food_words(), 1 if len(text) < 8 else 2)
    return [_row(n, names) for mistakes, n in close if mistakes == close[0][0]][:2]


def _fix_word(word: str, words: set) -> str:
    if word in words or word in single_words():
        return word
    close = closest(word, [w for w in words if w and w[0] == word[0]], 1)
    return close[0][1] if close else word


def suggest_names(text: str, names: dict, me=None, in_recipes: bool = False) -> dict:
    """While the user types."""
    typed = _clean(text)
    answer = {"q": text, "suggestions": [], "did_you_mean": [], "known": True}
    if not typed:
        return answer
    shown = _shown(names, me)
    name = ingredient_name(typed)
    known = name in shown or name in food_words()
    answer["suggestions"] = _matches(typed, names, shown, in_recipes)
    if not answer["suggestions"] and not known:
        answer["did_you_mean"] = _did_you_mean(typed, names, shown, in_recipes)
    answer["known"] = known or (not answer["did_you_mean"] and is_food_word(name))
    return answer


def check_names(items: list, names: dict, me=None) -> list:
    """For names that are typed in full. known: nothing to ask. did_you_mean:
    probably a typo, or another word for a name the recipes use."""
    shown = _shown(names, me)
    checks = []
    for item in items:
        typed = _clean(item)
        name = ingredient_name(typed)
        same = _same_food(name, shown)
        if not typed or same == name or (not same and name in food_words()):
            checks.append({"name": item, "known": True, "did_you_mean": []})
            continue
        meant = [_row(same, names)] if same else _did_you_mean(typed, names, shown, False)
        checks.append({"name": item, "known": not meant and is_food_word(name), "did_you_mean": meant})
    return checks
