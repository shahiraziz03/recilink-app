import os
import sys
import asyncio
import argparse
from pathlib import Path

# Ensure backend root is in sys.path and is current working directory (for .env loading)
BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select
from app.db.session import SessionLocal, engine
from app.core.config import settings
from app.models.user import User, Profile
from app.models.post import Post
from app.models.social import SavedRecipe, Comment
from app.models.recipe import Recipe
from app.routers.recipes import sync_recipe_to_neo4j
from app.db.neo4j import normalize_title

SOURCE_NAME = "khairulaming_tiktok"

RENAME_MAP = {
    "77": "Ikan Kembung Goreng Cili Padi",
    "78": "Telur Bungkus",
    "79": "Ayam Masak Kicap",
    "80": "Nasi Goreng Butter",
    "81": "Ayam Paprik",
    "82": "Telur Dadar Sardin",
    "84": "Teh Bunga Zapple",
    "86": "Kopi Santan Vietnam",
    "88": "Asam Pedas Ayam",
    "90": "Sup Ayam Siam",
    "91": "Sup Ikan Siam",
    "92": "Mee Goreng Basah Extra Pedas",
    "93": "Pandan Burnt Cheesecake",
    "95": "Ayam Kukus Sambal Embe",
    "96": "Roti Khurasan",
    "97": "Kuey Teow Goreng Kerang",
    "99": "Sambal Taun",
    "101": "Crispy Banana Egg Pancake",
    "102": "Ayam Goreng Sambal Kantan",
    "103": "Jeli Ros Laici",
    "105": "Crispy Samosa",
    "106": "Cheesy Garlic Bread",
    "107": "Mee Kari",
    "108": "Cucur with Thai Dipping Sauce",
    "110": "Ayam Goreng Masak Lemak Cili Api",
    "113": "Laksa Siam",
    "114": "Nasi Tomato & Ayam Masak Merah",
    "115": "Daging Belenggas",
    "117": "Ayam Sos Plum",
    "118": "Sardin Bersantan",
    "119": "Nasi Goreng Cili Kering",
    "126": "Ayam Pop",
    "127": "Cantonese Yee Mee",
    "130": "Pisang Sagu Gula Melaka",
    "136": "Cekodok Donat",
    "137": "Tenggiri Masak Cuka",
    "138": "Aiskrim Goreng",
    "139": "Gulai Ayam Padang",
    "141": "Sup Ikan Merah",
    "142": "Instant Chocolate Mousse",
    "144": "Macaroni Goreng",
    "147": "Bihun Goreng",
    "148": "Kuah Kacang",
    "149": "Puding Buah Naga",
    "150": "Mee Goreng Basah Pedas Sambal",
}


def parse_args():
    parser = argparse.ArgumentParser(
        description="Retitle Khairul Aming TikTok recipes in PostgreSQL and Neo4j."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print id | old title -> new title for every recipe in the map, change nothing.",
    )
    parser.add_argument(
        "-y",
        "--yes",
        action="store_true",
        help="Skip confirmation prompt and proceed immediately.",
    )
    return parser.parse_args()


async def main():
    args = parse_args()
    engine.echo = False  # Suppress raw SQL statements for clean CLI output

    # 1. Print DB connection details
    print("=" * 60)
    print("DATABASE CONNECTION:")
    print(f"  Host:     {settings.POSTGRES_SERVER}")
    print(f"  Port:     {settings.POSTGRES_PORT}")
    print(f"  Database: {settings.POSTGRES_DB}")
    if args.dry_run:
        print("  Mode:     DRY RUN (Touch nothing)")
    else:
        print("  Mode:     RETITLE")
    print("=" * 60)

    # 2. Confirmation prompt (skipped if dry-run or --yes)
    if not args.dry_run and not args.yes:
        try:
            confirm = input("Type 'yes' to proceed: ").strip().lower()
        except (EOFError, KeyboardInterrupt):
            print("\nAborted.")
            sys.exit(0)

        if confirm != "yes":
            print("Aborted by user.")
            sys.exit(0)

    async with SessionLocal() as db:
        # Load all recipes in database to check collisions and fetch targets
        stmt = select(Recipe)
        res = await db.execute(stmt)
        all_recipes = res.scalars().all()
        recipes_by_id = {r.id: r for r in all_recipes}

        # 3. Collision check: Refuse if two recipes would end up with the same title (normalized)
        projected_titles = {}
        collisions = {}
        for r in all_recipes:
            if str(r.id) in RENAME_MAP and r.source == SOURCE_NAME:
                proj = normalize_title(RENAME_MAP[str(r.id)])
            else:
                proj = normalize_title(r.title)

            proj_key = proj
            if proj_key in projected_titles:
                collisions.setdefault(proj_key, [projected_titles[proj_key]]).append(r.id)
            else:
                projected_titles[proj_key] = r.id

        if collisions:
            print("\n[ERROR] Refusing to proceed: title collision detected!")
            for title_k, ids in collisions.items():
                print(f"  Title '{title_k}' would belong to multiple recipes: IDs {ids}")
            print("Exiting before writing anything.")
            sys.exit(1)

        renamed_count = 0
        skipped_count = 0
        warnings_count = 0

        print(f"\nProcessing {len(RENAME_MAP)} recipe retitle mappings...\n")

        # Process in numeric order of ID
        sorted_map_keys = sorted(RENAME_MAP.keys(), key=lambda x: int(x))

        for id_str in sorted_map_keys:
            recipe_id = int(id_str)
            new_title = RENAME_MAP[id_str].strip()

            # Check if recipe exists
            if recipe_id not in recipes_by_id:
                print(f"ID {recipe_id} | [WARNING] Recipe ID {recipe_id} not found in database. Skipping.")
                warnings_count += 1
                skipped_count += 1
                continue

            recipe = recipes_by_id[recipe_id]

            # Check if source is khairulaming_tiktok
            if recipe.source != SOURCE_NAME:
                print(
                    f"ID {recipe_id} | [WARNING] Recipe has source '{recipe.source}' "
                    f"(expected '{SOURCE_NAME}'). Skipping."
                )
                warnings_count += 1
                skipped_count += 1
                continue

            old_title = recipe.title

            # Check if title already equals new title
            if old_title == new_title:
                print(f"ID {recipe_id} | [NOTE] Title already equals '{new_title}'. Skipping.")
                skipped_count += 1
                continue

            if args.dry_run:
                print(f"ID {recipe_id} | '{old_title}' -> '{new_title}'")
                renamed_count += 1
            else:
                try:
                    recipe.title = new_title
                    await db.flush()
                    await sync_recipe_to_neo4j(recipe, db, old_title=old_title)
                    await db.commit()
                    print(f"ID {recipe_id} | [RENAMED] '{old_title}' -> '{new_title}'")
                    renamed_count += 1
                except Exception as e:
                    await db.rollback()
                    print(f"ID {recipe_id} | [ERROR] Failed to rename: {e}")
                    warnings_count += 1

        # Summary totals
        print("\n" + "=" * 60)
        mode_str = "RETITLE TOTALS (DRY RUN - TOUCHED NOTHING)" if args.dry_run else "RETITLE TOTALS"
        print(mode_str)
        print("=" * 60)
        verb = "would be renamed" if args.dry_run else "renamed"
        print(f"  Renamed:   {renamed_count} {verb}")
        print(f"  Skipped:   {skipped_count}")
        print(f"  Warnings:  {warnings_count}")
        print("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
