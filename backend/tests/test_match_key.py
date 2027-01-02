"""Tests for canonical_ingredients.match_key: which canonical names count as
the same ingredient when matching a pantry to recipes.

Run from backend/:  python tests/test_match_key.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services.canonical_ingredients import match_key  # noqa: E402

# Same ingredient for a cook: must share a key
SAME = [
    ("tomatoes", "tomato"), ("prawns", "prawn"), ("potatoes", "potato"),
    ("curry leaves", "curry leaf"), ("kaffir lime leaves", "kaffir lime leaf"),
    ("pandan leaves", "pandan leaf"), ("basmati rice", "rice"), ("cooked rice", "rice"),
    ("cold cooked rice", "rice"), ("boneless chicken thighs", "chicken"),
    ("chicken breast", "chicken"), ("chicken meat", "chicken"), ("chicken fillet", "chicken"),
    ("beef mince", "beef"), ("egg yolk", "egg"), ("medium eggs", "egg"), ("fried eggs", "egg"),
    ("large red chilli", "chilli"), ("red chilli", "chilli"), ("green chilli", "chilli"),
    ("red chillies", "chilli"), ("large shallot", "shallot"), ("fried shallots", "shallot"),
    ("small red shallot", "shallot"), ("handfuls dried chillies", "dried chilli"),
    ("fish fillet", "fish"), ("olives", "olive"), ("cloves", "clove"), ("radishes", "radish"),
]

# Different products: must keep different keys
DIFFERENT = [
    ("chicken stock cube", "chicken"), ("chicken stock powder", "chicken"),
    ("chilli sauce", "chilli"), ("chilli powder", "chilli"), ("chilli paste", "chilli"),
    ("dried chilli", "chilli"), ("rice flour", "rice"), ("rice noodles", "rice"),
    ("coconut milk", "milk"), ("evaporated milk", "milk"), ("spring onion", "onion"),
    ("onion powder", "onion"), ("fish sauce", "fish"), ("fish balls", "fish"),
    ("garlic powder", "garlic"), ("red curry paste", "green curry paste"),
    ("tomato sauce", "tomato"), ("salted egg powder", "egg"), ("quail eggs", "egg"),
    ("white pepper", "pepper"), ("bird's eye chilli", "chilli"), ("dried parsley", "parsley"),
]


def test_same():
    bad = [(a, b, match_key(a), match_key(b)) for a, b in SAME if match_key(a) != match_key(b)]
    assert not bad, bad


def test_different():
    bad = [(a, b, match_key(a)) for a, b in DIFFERENT if match_key(a) == match_key(b)]
    assert not bad, bad


if __name__ == "__main__":
    for name, pairs, want_same in (("same ingredient -> same key", SAME, True),
                                   ("different products -> different keys", DIFFERENT, False)):
        ok = sum((match_key(a) == match_key(b)) == want_same for a, b in pairs)
        print(f"{name}: {ok}/{len(pairs)}")
        for a, b in pairs:
            if (match_key(a) == match_key(b)) != want_same:
                print(f"   FAIL {a!r} -> {match_key(a)!r} vs {b!r} -> {match_key(b)!r}")
