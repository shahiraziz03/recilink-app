"""Split one free-text ingredient line into its parts.

An ingredient line mixes two facts: WHAT the ingredient is and HOW MUCH of it.
Creators and users write them as one string, inconsistently (53% of lines are
a bare name, 46% carry an amount, 300 of 534 recipes mix both styles), in
English and Malay. This parser separates them once, when a recipe is saved:

    "3 stalks lemongrass, cut"   -> quantity 3,   unit "stalk", name "lemongrass", note "cut"
    "1 1/2 cawan santan"         -> quantity 1.5, unit "cup",   name "santan"
    "1 shallot or red onion"     -> quantity 1,   unit None,    name "shallot" (first option only)
    "garam secukup rasa"         -> quantity None, unit None,   name "garam", note "to taste"
    "5-6 ulas bawang putih"      -> quantity 5, quantity_max 6, unit "clove", name "bawang putih"

The output matches the web app's ingredient_details format (name, quantity,
unit, note) plus raw (the original line) and quantity_max (ranges). It is a
pure function: which canonical ingredient the name means is a separate step
(services/canonical_ingredients.py).

Unit and quantity vocabulary comes from ingredient_normalizer (stage 1), so
both agree on what counts as an amount.
"""

import re
from fractions import Fraction

from app.services.ingredient_normalizer import UNITS

# Unit as written -> one short English name, so "sudu besar", "tbsp" and
# "tablespoons" are the same unit (needed for scaling by servings).
UNIT_NAMES = {
    "sudu besar": "tbsp", "sb": "tbsp", "sudu": "tbsp", "tablespoons": "tbsp", "tablespoon": "tbsp", "tbsp": "tbsp",
    "sudu kecil": "tsp", "sudu teh": "tsp", "sk": "tsp", "teaspoons": "tsp", "teaspoon": "tsp", "tsp": "tsp",
    "cawan": "cup", "cups": "cup", "cup": "cup",
    "ulas": "clove", "cloves": "clove", "clove": "clove",
    "biji": "piece", "pieces": "piece", "piece": "piece", "pcs": "piece", "ekor": "whole",
    "keping": "slice", "slices": "slice", "slice": "slice",
    "batang": "stalk", "tangkai": "stalk", "stalks": "stalk", "stalk": "stalk",
    "helai": "leaf", "sprigs": "sprig", "sprig": "sprig", "bunch": "bunch", "bunches": "bunch",
    "inci": "inch", "inch": "inch", "inches": "inch", "cm": "cm", "ruas": "knob", "knob": "knob",
    "genggam": "handful", "handful": "handful", "handfuls": "handful",
    "secubit": "pinch", "cubit": "pinch", "pinch": "pinch", "dash": "dash",
    "kotak kecil": "small box", "kotak": "box", "box": "box", "boxes": "box",
    "paket": "packet", "peket": "packet", "bungkus": "packet", "packet": "packet", "packets": "packet",
    "pack": "packet", "packs": "packet",
    "tin": "can", "cans": "can", "can": "can", "botol": "bottle", "bottle": "bottle",
    "tiub kecil": "small tube", "tiub": "tube", "tube": "tube", "blok": "block", "block": "block",
    "mangkuk kecil": "small bowl", "mangkuk": "bowl", "bowl": "bowl", "bowls": "bowl", "labu": "bulb", "bulb": "bulb",
    "stick": "stick", "sticks": "stick", "sheet": "sheet", "sheets": "sheet",
    "kg": "kg", "g": "g", "gm": "g", "gram": "g", "grams": "g", "ml": "ml", "l": "l", "liter": "l",
    "litre": "l", "liters": "l", "litres": "l", "oz": "oz", "lb": "lb",
}
# Every unit the normaliser knows must have a short name here
_ALL_UNITS = sorted(set(UNITS) | set(UNIT_NAMES), key=len, reverse=True)

# Sizes that come before a unit: "1 small bowl", "2 large boxes"
SIZES = {"small", "medium", "large", "big", "kecil", "besar", "sederhana", "heaped", "level"}

NUMBER_WORDS = {
    "a": 1, "an": 1, "one": 1, "satu": 1, "two": 2, "dua": 2, "three": 3, "tiga": 3,
    "four": 4, "empat": 4, "five": 5, "lima": 5, "six": 6, "enam": 6, "tujuh": 7, "lapan": 8,
    "half": 0.5, "setengah": 0.5, "separuh": 0.5, "quarter": 0.25, "suku": 0.25,
}
UNICODE_FRACTIONS = {"½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8"}

# Phrases that are about amount or use, not the ingredient itself -> note
NOTE_PHRASES = {
    "secukup rasa": "to taste", "secukupnya": "to taste", "to taste": "to taste",
    "optional": "optional", "jika suka": "optional", "kalau suka": "optional", "ikut suka": "optional",
    "for garnish": "for garnish", "untuk hiasan": "for garnish", "as needed": "as needed",
    "sedikit": "a little", "sikit": "a little", "a little": "a little", "some": "some", "a few": "a few",
}

_NUM = r"\d+(?:[.,]\d+)?"
_QTY = rf"(?:{_NUM}\s+\d+/\d+|\d+/\d+|{_NUM})"  # "1 1/2", "1/2", "1.5", "2"
_RANGE_SEP = r"\s*(?:-|–|—|to|hingga|ke|�)\s*"
_unit_alt = "|".join(re.escape(u) for u in _ALL_UNITS)
_size_alt = "|".join(SIZES)
_lead_re = re.compile(
    rf"^(?P<q>{_QTY})(?:{_RANGE_SEP}(?P<q2>{_QTY}))?\s*"
    rf"(?:(?P<size>{_size_alt})\s+)?(?:(?P<unit>{_unit_alt})\b\.?)?\s*(?:of\s+)?",
    re.IGNORECASE,
)
_word_lead_re = re.compile(
    rf"^(?P<w>{'|'.join(sorted(NUMBER_WORDS, key=len, reverse=True))})\s+"
    rf"(?:(?P<size>{_size_alt})\s+)?(?:(?P<unit>{_unit_alt})\b\.?)?\s*(?:of\s+)?",
    re.IGNORECASE,
)
# "santan 1 kotak", "ayam 500g", "gula 2 sudu besar" (amount written after the name)
_trail_re = re.compile(
    rf"\s+(?P<q>{_QTY})(?:{_RANGE_SEP}(?P<q2>{_QTY}))?\s*(?P<unit>{_unit_alt})?\s*$",
    re.IGNORECASE,
)
_bullet_re = re.compile(r"^\s*(?:[-*•·]+|\d{1,2}[.)](?=\s))\s*")
_group_re = re.compile(r"^(?:for the|for|untuk|bahan(?:-bahan)?)\s+(?P<g>[^:]{1,40}):\s*(?P<rest>.*)$", re.IGNORECASE)
_about_re = re.compile(r"^(?P<w>about|around|approximately|approx\.?|roughly|up to|lebih kurang|kira-kira|dalam)\s+(?=\d|½|¼|¾)", re.IGNORECASE)
_of_re = re.compile(r"^(?P<what>juice|zest|flesh|isi|jus)\s+(?:of|dari)\s+(?=\d|½|¼|¾|a\b|an\b)", re.IGNORECASE)


def _to_number(text: str | None) -> float | None:
    if not text:
        return None
    t = text.strip().replace(",", ".")
    try:
        if " " in t:  # "1 1/2"
            whole, frac = t.split(None, 1)
            return float(whole) + float(Fraction(frac))
        return float(Fraction(t))
    except (ValueError, ZeroDivisionError):
        return None


def _tidy_number(x: float | None) -> float | int | None:
    if x is None:
        return None
    x = round(x, 3)
    return int(x) if x == int(x) else x


def _unit_name(unit: str | None) -> str | None:
    return UNIT_NAMES.get(unit.lower(), unit.lower()) if unit else None


def parse_line(raw: str) -> dict:
    """One ingredient line -> {raw, name, quantity, quantity_max, unit, note}."""
    text = str(raw or "").strip()
    for sym, frac in UNICODE_FRACTIONS.items():
        text = text.replace(sym, f" {frac}")
    text = re.sub(r"(\d)\s+(?=\d+/\d+)", r"\1 ", text)   # keep "1 1/2" together
    text = re.sub(r"(\d)([a-zA-Z])", r"\1 \2", text)      # "500g" -> "500 g"
    text = _bullet_re.sub("", text).strip()

    notes: list[str] = []
    # "For the sambal: 4 red chillies" -> group "sambal" (sub-recipe heading)
    group = None
    g = _group_re.match(text)
    if g and g.group("rest").strip():
        group, text = g.group("g").strip(), g.group("rest").strip()
    # "About 500 g squid", "lebih kurang 2 cawan" -> amount is approximate
    a = _about_re.match(text)
    if a:
        text = text[a.end():]
        notes.append("up to" if a.group("w").lower() == "up to" else "about")
    # "Juice of 3 limes" -> 3 limes, note "juice"
    j = _of_re.match(text)
    if j:
        notes.append(j.group("what").lower())
        text = text[j.end():]
    # Brackets and the part after the first comma are notes: "(air kapur)", ", cut"
    for bracket in re.findall(r"\(([^)]*)\)", text):
        if bracket.strip():
            notes.append(bracket.strip())
    text = re.sub(r"\([^)]*\)", " ", text)
    if "," in text:
        text, after = text.split(",", 1)
        if after.strip():
            notes.append(after.strip())

    quantity = quantity_max = None
    unit = None
    m = _lead_re.match(text)
    if m:
        quantity, quantity_max = _to_number(m.group("q")), _to_number(m.group("q2"))
        unit = m.group("unit")
        if m.group("size") and unit:
            notes.insert(0, m.group("size").lower())
        elif m.group("size"):  # "2 large red chillies": size belongs to the name
            text = m.group("size") + " " + text[m.end():]
            m = None
        text = text[m.end():] if m else text
    else:
        w = _word_lead_re.match(text)
        # "a"/"an" only count when a unit follows ("a pinch of salt", not "an egg")
        if w and (w.group("unit") or w.group("w").lower() not in ("a", "an")):
            quantity = float(NUMBER_WORDS[w.group("w").lower()])
            unit = w.group("unit")
            if w.group("size") and unit:
                notes.insert(0, w.group("size").lower())
            text = text[w.end():]
        else:
            t = _trail_re.search(text)
            if t:
                quantity, quantity_max = _to_number(t.group("q")), _to_number(t.group("q2"))
                unit = t.group("unit")
                text = text[: t.start()]

    # Amount phrases left in the name ("garam secukup rasa") move to the note
    low = text.lower()
    for phrase, meaning in sorted(NOTE_PHRASES.items(), key=lambda kv: -len(kv[0])):
        if re.search(rf"\b{re.escape(phrase)}\b", low):
            text = re.sub(rf"\b{re.escape(phrase)}\b", " ", text, flags=re.IGNORECASE)
            low = text.lower()
            if meaning not in notes:
                notes.append(meaning)

    # "shallot or red onion" -> "shallot": one exact ingredient, the first option
    # (decided by Qam, 2027-01-02); matching already uses the first option too
    text = re.split(r"\s+(?:or|atau)\s+", text, maxsplit=1, flags=re.IGNORECASE)[0]
    name = re.sub(r"\s+", " ", text).strip(" .;:-+").strip()
    # "3 cloves" with nothing after it: the unit word is the ingredient (the spice)
    if not name and unit:
        name, unit = unit, None
    if quantity_max is not None and quantity is not None and quantity_max <= quantity:
        quantity_max = None
    return {
        "raw": str(raw or ""),
        "name": name,
        "quantity": _tidy_number(quantity),
        "quantity_max": _tidy_number(quantity_max),
        "unit": _unit_name(unit),
        "note": "; ".join(notes) or None,
        "group": group,
    }


def needs_review(part: dict) -> bool:
    """Lines the parser is not confident about: no name left, or a name so long
    it is probably cooking talk mixed into the ingredient list."""
    return not part["name"] or len(part["name"].split()) > 6


def parse_ingredients(lines: list) -> list[dict]:
    return [parse_line(line) for line in (lines or []) if isinstance(line, str) and line.strip()]
