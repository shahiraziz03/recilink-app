"""Tests for app/services/ingredient_parser.py.

Run from backend/:  python -m pytest tests/test_ingredient_parser.py -q
        or simply:  python tests/test_ingredient_parser.py
Lines are taken from (or modelled on) real recipes in the database.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services.ingredient_parser import parse_line, needs_review  # noqa: E402

# raw line -> expected (name, quantity, quantity_max, unit, note)
CASES = [
    # English, amount first
    ("3 stalks lemongrass, cut", ("lemongrass", 3, None, "stalk", "cut")),
    ("2 cups basmati rice", ("basmati rice", 2, None, "cup", None)),
    ("1 1/2 tbsp sugar", ("sugar", 1.5, None, "tbsp", None)),
    ("½ tsp salt", ("salt", 0.5, None, "tsp", None)),
    ("500g chicken", ("chicken", 500, None, "g", None)),
    ("2 large red chillies", ("large red chillies", 2, None, None, None)),
    ("1 small bowl evaporated milk", ("evaporated milk", 1, None, "bowl", "small")),
    ("2 cups of flour", ("flour", 2, None, "cup", None)),
    ("a pinch of salt", ("salt", 1, None, "pinch", None)),
    ("1/2 tbsp slaked lime water (air kapur), optional", ("slaked lime water", 0.5, None, "tbsp", "air kapur; optional")),
    ("6 tbsp Sichuan mala spicy frying flour, plus extra for coating",
     ("Sichuan mala spicy frying flour", 6, None, "tbsp", "plus extra for coating")),
    ("1 handful spring onion, plus extra to garnish", ("spring onion", 1, None, "handful", "plus extra to garnish")),
    # Malay, amount first
    ("3 cawan beras", ("beras", 3, None, "cup", None)),
    ("1-2 inci halia", ("halia", 1, 2, "inch", None)),
    ("5–6 ulas bawang putih", ("bawang putih", 5, 6, "clove", None)),
    ("2 sudu besar gula", ("gula", 2, None, "tbsp", None)),
    ("setengah cawan santan", ("santan", 0.5, None, "cup", None)),
    ("2-5 helai daun pandan", ("daun pandan", 2, 5, "leaf", None)),
    # amount after the name
    ("santan 1 kotak", ("santan", 1, None, "box", None)),
    ("ayam 500g", ("ayam", 500, None, "g", None)),
    # no amount
    ("garam secukup rasa", ("garam", None, None, None, "to taste")),
    ("black pepper", ("black pepper", None, None, None, None)),
    ("garam", ("garam", None, None, None, None)),
    ("an egg", ("an egg", None, None, None, None)),
    # bullets and numbering
    ("- 2 biji telur", ("telur", 2, None, "piece", None)),
    ("4 1/2 santan + air", ("santan + air", 4.5, None, None, None)),
]


def test_cases():
    failures = []
    for raw, (name, q, qmax, unit, note) in CASES:
        got = parse_line(raw)
        want = {"name": name, "quantity": q, "quantity_max": qmax, "unit": unit, "note": note}
        diff = {k: (got[k], v) for k, v in want.items() if got[k] != v}
        if diff:
            failures.append(f"{raw!r}: {diff}")
    assert not failures, "\n".join(failures)


# Sub-recipe headings, approximate amounts and "juice of"
GROUP_CASES = [
    ("For the sambal: 4 large red chillies", ("large red chillies", 4, None, None, None, "sambal")),
    ("For the chilli sauce: 3–4 dried chillies", ("dried chillies", 3, 4, None, None, "chilli sauce")),
    ("For the topping: 1/3 cup sugar", ("sugar", 0.333, None, "cup", None, "topping")),
    ("About 500 g squid", ("squid", 500, None, "g", "about", None)),
    ("Juice of 3 limes", ("limes", 3, None, None, "juice", None)),
    ("Juice of 1/2 lime or calamansi", ("lime", 0.5, None, None, "juice", None)),
]


def test_group_cases():
    failures = []
    for raw, (name, q, qmax, unit, note, group) in GROUP_CASES:
        got = parse_line(raw)
        want = {"name": name, "quantity": q, "quantity_max": qmax, "unit": unit, "note": note, "group": group}
        diff = {k: (got[k], v) for k, v in want.items() if got[k] != v}
        if diff:
            failures.append(f"{raw!r}: {diff}")
    assert not failures, "\n".join(failures)


def test_review_flag():
    assert needs_review(parse_line("lepas tu masukkan sikit air dan kacau sampai pekat ya korang"))
    assert not needs_review(parse_line("2 cups basmati rice"))


if __name__ == "__main__":
    fields = ("name", "quantity", "quantity_max", "unit", "note", "group")
    rows = [(raw, exp + (None,)) for raw, exp in CASES] + GROUP_CASES
    ok = 0
    for raw, exp in rows:
        got = parse_line(raw)
        g = tuple(got[f] for f in fields)
        passed = g == exp
        ok += passed
        print(("PASS " if passed else "FAIL ") + f"{raw!r:58}" + ("" if passed else f"\n     got  {g}\n     want {exp}"))
    print(f"{ok}/{len(rows)} passed")
    test_review_flag()
    print("review flag: PASS")


# "X or Y": only the first option is kept (one exact ingredient)
OR_CASES = [
    ("1 shallot or red onion", "shallot"),
    ("2 large shallots or red onions", "large shallots"),
    ("2 tbsp salted butter or margarine", "salted butter"),
    ("6 onions or shallots (3 blended, 3 sliced)", "onions"),
    ("Parsley or coriander leaves", "Parsley"),
    ("1 biji bawang merah atau bawang besar", "bawang merah"),
    ("1 orange", "orange"),                 # "or" inside a word is not an alternative
    ("2 tbsp oyster sauce", "oyster sauce"),
]


def test_or_cases():
    bad = [(raw, parse_line(raw)["name"], want) for raw, want in OR_CASES if parse_line(raw)["name"] != want]
    assert not bad, bad


def test_edge_cases():
    assert parse_line("3 cloves")["name"] == "cloves" and parse_line("3 cloves")["unit"] is None
    assert parse_line("3 cloves garlic")["unit"] == "clove"
    p = parse_line("2 packs instant noodles")
    assert (p["quantity"], p["unit"], p["name"]) == (2, "packet", "instant noodles")
    p = parse_line("Up to 4 chicken thighs")
    assert (p["quantity"], p["name"], p["note"]) == (4, "chicken thighs", "up to")
