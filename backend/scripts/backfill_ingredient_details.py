"""Fill recipes.ingredient_details for existing recipes by parsing their
free-text ingredient lines (app/services/ingredient_parser.py).

New and edited recipes are parsed automatically by the API; this script does
the one-off run for recipes saved before the parser existed.

Usage (from backend/):
    python -m scripts.backfill_ingredient_details            # dry run: coverage report, changes nothing
    python -m scripts.backfill_ingredient_details --apply    # write ingredient_details
    python -m scripts.backfill_ingredient_details --undo     # clear what this script wrote

Safe to re-run. Details a user entered in the web form (with amounts) are never
overwritten; only empty or amount-less details are filled. Lines the parser is
unsure about are written to scripts/ingredient_parse_review.json for checking.
"""
import argparse
import asyncio
import json
import sys
from collections import Counter
from pathlib import Path

from sqlalchemy import select

import app.models  # noqa: F401  (registers every model)
from app.db.session import SessionLocal
from app.models.post import Post  # noqa: F401
from app.models.social import SavedRecipe  # noqa: F401
from app.models.user import User  # noqa: F401
from app.models.recipe import Recipe
from app.services.ingredient_parser import needs_review, parse_ingredients

REVIEW_FILE = Path(__file__).parent / "ingredient_parse_review.json"


def _written_by_parser(details) -> bool:
    # Parsed rows carry the original line in "raw"; the web form's rows do not
    return bool(details) and all(isinstance(d, dict) and d.get("raw") is not None for d in details)


def _has_user_amounts(details) -> bool:
    return bool(details) and any(isinstance(d, dict) and d.get("quantity") is not None and d.get("raw") is None
                                 for d in details)


async def main(apply: bool, undo: bool):
    async with SessionLocal() as db:
        recipes = (await db.execute(select(Recipe))).scalars().all()

        if undo:
            mine = [r for r in recipes if _written_by_parser(r.ingredient_details)]
            print(f"{len(mine)} recipes have parser-written details.")
            for r in mine:
                r.ingredient_details = None
            await db.commit()
            print(f"Cleared {len(mine)}.")
            return

        todo = [r for r in recipes if not _has_user_amounts(r.ingredient_details)]
        kept = len(recipes) - len(todo)
        lines = qty = unit = 0
        units: Counter = Counter()
        review = []
        for r in todo:
            parts = parse_ingredients(r.ingredients)
            for p in parts:
                lines += 1
                qty += p["quantity"] is not None
                if p["unit"]:
                    unit += 1
                    units[p["unit"]] += 1
                if needs_review(p):
                    review.append({"recipe_id": r.id, "title": r.title, **p})
            if apply:
                r.ingredient_details = parts or None

        print(f"Recipes: {len(recipes)} | to parse: {len(todo)} | kept (amounts entered by a user): {kept}")
        if lines:
            print(f"Lines: {lines} | with quantity: {qty} ({100 * qty / lines:.1f}%) | with unit: {unit} "
                  f"({100 * unit / lines:.1f}%) | needs review: {len(review)} ({100 * len(review) / lines:.2f}%)")
        print("Most common units:", ", ".join(f"{u} {n}" for u, n in units.most_common(10)))
        REVIEW_FILE.write_text(json.dumps(review, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"Review list: {REVIEW_FILE.name} ({len(review)} lines)")

        if apply:
            await db.commit()
            print(f"Wrote ingredient_details for {len(todo)} recipes.")
        else:
            print("Dry run: nothing written. Add --apply to save.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--undo", action="store_true")
    a = ap.parse_args()
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8")
    asyncio.run(main(a.apply, a.undo))
