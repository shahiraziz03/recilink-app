"""
Recipe search and ranking for GET /recipes/search (FR22, FR23).

A recipe matches when every word of the search is found in its title,
ingredients or description.
  - Title: anywhere in the title.
  - Ingredients and description: only from the start of a word, so "ayam" does
    not match "bayam". Words of 1 or 2 letters are looked up in the title only.

Order, best first:
  0  the title is exactly the search
  1  the title starts with the search
  2  the search is inside the title, from the start of a word
  3  every word starts a word in the title, in any order
  4  every word is somewhere in the title
  5  every word is in the title or ingredients
  6  the description was needed too
"""

import re

from app.core.ingredient_names import other_names

MIN_LETTERS_OUTSIDE_TITLE = 3


def words_of(text) -> list:
    """Lowercase words, without punctuation."""
    return re.findall(r"\w+", str(text or "").lower())


def _starts_a_word(word: str, text: str) -> bool:
    # text is words joined by single spaces
    return f" {word}" in f" {text}"


def search_rank(q_words: list, title, ingredients, description):
    """0 is best. None means the recipe does not match."""
    if not q_words:
        return None
    phrase = " ".join(q_words)
    title = " ".join(words_of(title))

    if title == phrase:
        return 0
    if title.startswith(phrase):
        return 1
    if _starts_a_word(phrase, title):
        return 2
    if all(_starts_a_word(w, title) for w in q_words):
        return 3
    if all(w in title for w in q_words):
        return 4

    # With their other names, so "tomatoes" still finds a recipe with "tomato"
    names = " ".join(w for item in (ingredients or [])
                     for name in [item, *other_names(item)] for w in words_of(name))
    about = " ".join(words_of(description))
    rank = 5
    for w in q_words:
        if w in title:
            continue
        if len(w) < MIN_LETTERS_OUTSIDE_TITLE:
            return None
        if _starts_a_word(w, names):
            continue
        if not _starts_a_word(w, about):
            return None
        rank = 6
    return rank
