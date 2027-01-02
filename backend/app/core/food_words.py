"""
Spelling help for ingredient names.

Anyone can type an ingredient, so a name can be a typo ("chiken"), or a real
ingredient nobody used yet ("petai"). A list of food names helps to tell them
apart. No list has every food, so a name that is not in it is never refused:
the app only asks the user to check it.
"""

from functools import lru_cache
from pathlib import Path

from app.core.ingredient_names import SAME_INGREDIENT, ingredient_name
from app.services.ingredient_normalizer import MALAY

WORDS_FILE = Path(__file__).resolve().parent.parent / "data" / "food_words.txt"

# Common here, and missing in the file. A name without a good English word
# stays in Malay.
LOCAL_FOODS = {
    "asam gelugur", "asam keping", "bahulu", "bawang goreng", "belimbing buluh", "bihun",
    "budu", "bunga kantan", "bunga telang", "calamansi", "candlenut", "cekur", "cempedak",
    "char siu", "chee cheong fun", "chicken feet", "cili padi", "cincalok", "cincau", "dal",
    "daun kaduk", "daun kesum", "daun sup", "dragon fruit", "dumpling", "dumpling wrappers", "espresso",
    "fish ball", "fish cake", "gochujang", "grass jelly", "gula apong", "gula melaka",
    "hand-pulled noodles", "ikan bilis", "ikan keli", "ikan kembung", "ikan patin", "ikan pekasam",
    "instant noodles", "jering", "kacang botol", "kailan", "kangkung", "kerdas", "kerisik",
    "keropok", "keropok lekor", "kicap", "kicap manis", "koay teow", "kuey teow", "laksa leaves",
    "laksa noodles", "lala", "lemang", "maggi", "mee", "mee hoon", "mee kuning", "mee tarik", "milo", "mochi", "nasi", "nata de coco",
    "otak-otak", "pegaga", "petai", "petis", "pisang awak", "pucuk paku", "pulut", "ramen noodles", "rempah",
    "rice cakes", "rice vermicelli", "roti canai", "sambal", "sambal belacan", "sawi",
    "serunding", "taucu", "taugeh", "tauhu pok", "telur asin", "telur masin", "tempeh", "tempoyak", "terung pipit",
    "torch ginger", "ubi kayu", "ulam raja", "wonton wrappers", "yee mee", "yong tau foo",
}

MIN_LETTERS = 4  # shorter words are too close to each other: "ham" and "jam"


@lru_cache(maxsize=1)
def food_words() -> frozenset:
    """Every food name we know."""
    lines = WORDS_FILE.read_text(encoding="utf-8").splitlines()
    names = {line.strip() for line in lines if line.strip() and not line.startswith("#")}
    for name, others in SAME_INGREDIENT.items():
        names.update([name, *others])
    return frozenset(names | LOCAL_FOODS | set(MALAY) | set(MALAY.values()))


@lru_cache(maxsize=1)
def single_words() -> frozenset:
    """Every word used in those names: "coconut milk" gives "coconut" and "milk"."""
    return frozenset(word for name in food_words() for word in name.split())


def without_plural(name: str) -> set:
    """The name, and the name without a plural ending."""
    forms = {name}
    if name.endswith("ies"):
        forms.add(name[:-3] + "y")
    if name.endswith("s") and not name.endswith("ss"):
        forms.add(name[:-1])
    return forms


def is_food_word(text) -> bool:
    """True if this is a food name we know. Names of more words also count when
    we know each word: "dried petai"."""
    name = ingredient_name(text)
    many = "" if name.endswith("s") else f"{name}s"
    if name in food_words() or many in food_words() or without_plural(name) & food_words():
        return True
    words = name.split()
    return len(words) > 1 and all(without_plural(w) & single_words() for w in words)


def typing_mistakes(a: str, b: str, limit: int) -> int:
    """How many letters are wrong, missing, extra or swapped. Stops above the limit."""
    if abs(len(a) - len(b)) > limit:
        return limit + 1
    before, row = [], list(range(len(b) + 1))
    for i, letter in enumerate(a, 1):
        last, before, row = before, row, [i]
        for j, other in enumerate(b, 1):
            best = min(before[j] + 1, row[j - 1] + 1, before[j - 1] + (letter != other))
            if i > 1 and j > 1 and letter == b[j - 2] and a[i - 2] == other:
                best = min(best, last[j - 2] + 1)
            row.append(best)
        if min(row) > limit:
            return limit + 1
    return row[-1]


def closest(text: str, names, limit: int) -> list:
    """(mistakes, name) of the names with a few letters different, best first."""
    if len(text) < MIN_LETTERS:
        return []
    letters = set(text)
    found = []
    for name in names:
        # Two words with many different letters cannot be close
        if abs(len(name) - len(text)) > limit or len(letters - set(name)) > limit:
            continue
        mistakes = typing_mistakes(text, name, limit)
        if 0 < mistakes <= limit:
            found.append((mistakes, name))
    return sorted(found)
