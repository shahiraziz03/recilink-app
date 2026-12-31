"""
Replace the photo of chosen recipes with local <recipe_id>.jpg files. Made for the
Khairul Aming recipes, plus the other recipes in ALSO_ALLOWED.

For every chosen recipe it:
  - uploads the photo to Cloudinary (folder "recilink")
  - sets recipes.image_url to the new photo
  - updates the cover of that recipe's photo posts made by test users
  - saves the old links in cover_backup.json, so --undo can restore them

Recipes with a video post are skipped. Safe to run again.

Usage (from the backend folder):
  python -m scripts.replace_ka_covers --covers-dir C:\\path\\to\\covers --dry-run
  python -m scripts.replace_ka_covers --covers-dir C:\\path\\to\\covers
  python -m scripts.replace_ka_covers --covers-dir C:\\path\\to\\covers --undo --dry-run
Add --ids 96 101 to work on only some recipes.
"""

import os
import re
import sys
import json
import asyncio
import argparse
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
START_DIR = Path.cwd()
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.db.session import SessionLocal, engine
from app.core.config import settings
from app.models.user import User
from app.models.post import Post
from app.models.recipe import Recipe

import cloudinary
import cloudinary.uploader

cloudinary.config(
    cloud_name=settings.CLOUDINARY_CLOUD_NAME,
    api_key=settings.CLOUDINARY_API_KEY,
    api_secret=settings.CLOUDINARY_API_SECRET,
    secure=True,
)

SOURCE = "khairulaming_tiktok"
ALSO_ALLOWED = {14}  # beef bulgogi: the link to its old photo is dead
TESTUSER = re.compile(r"^testuser[0-9]+$")
MAX_BYTES = 10 * 1024 * 1024
BACKUP_NAME = "cover_backup.json"
CHOSEN = [
    # no photo yet, or a blank one
    77, 78, 82, 84, 85, 86, 91, 103, 115, 118,
    # clearly better than the current photo
    96, 101, 102, 105, 109, 111, 113, 125, 132, 138, 145, 146, 148,
]


def parse_args():
    p = argparse.ArgumentParser(description="Replace recipe covers from <recipe_id>.jpg files.")
    p.add_argument("--covers-dir", type=Path, required=True, help="Folder holding <recipe_id>.jpg files")
    p.add_argument("--ids", type=int, nargs="+", help="Only these recipe ids")
    p.add_argument("--dry-run", action="store_true", help="Show the plan, change nothing")
    p.add_argument("--undo", action="store_true", help="Put the old links back")
    p.add_argument("-y", "--yes", action="store_true", help="Skip the confirmation prompt")
    return p.parse_args()


def load_backup(path: Path) -> dict:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def save_backup(path: Path, data: dict):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp.replace(path)


async def posts_of(db, recipe_id: int):
    return (await db.execute(
        select(Post, User.username)
        .join(User, Post.posted_by_id == User.id)
        .where(Post.recipe_id == recipe_id)
        .order_by(Post.id)
    )).all()


async def replace(db, covers_dir: Path, ids: list, dry_run: bool):
    backup_path = covers_dir / BACKUP_NAME
    backup = load_backup(backup_path)
    done = skipped = post_count = 0

    for rid in ids:
        photo = covers_dir / f"{rid}.jpg"
        recipe = await db.get(Recipe, rid)
        entry = backup.get(str(rid))
        rows = await posts_of(db, rid) if recipe else []

        problem = None
        if recipe is None:
            problem = "no recipe with this id"
        elif recipe.source != SOURCE and rid not in ALSO_ALLOWED:
            problem = f"recipe source is '{recipe.source}', not {SOURCE}"
        elif entry and recipe.image_url == entry["new_url"]:
            problem = "already replaced"
        elif any(p.video_url for p, _ in rows):
            problem = "recipe has a video post"
        elif not photo.is_file():
            problem = f"{photo.name} not found"
        elif photo.stat().st_size > MAX_BYTES:
            problem = f"{photo.name} is over 10 MB"
        if problem:
            print(f"[SKIP] {rid}: {problem}")
            skipped += 1
            continue

        mine = [p for p, name in rows if TESTUSER.match(name)]
        others = [(p, name) for p, name in rows if not TESTUSER.match(name)]

        print(f"\n[{'DRY RUN' if dry_run else 'UPLOAD'}] {rid} '{recipe.title}'")
        print(f"  File:      {photo.name} ({photo.stat().st_size / 1024:.0f} KB)")
        print(f"  Old photo: {recipe.image_url or '(empty)'}")
        print(f"  Posts to update: {', '.join(str(p.id) for p in mine) or 'none'}")
        for post, name in others:
            print(f"  Left alone: post {post.id} by {name}")
        done += 1
        post_count += len(mine)
        if dry_run:
            continue

        result = await asyncio.to_thread(
            cloudinary.uploader.upload, str(photo), resource_type="image", folder="recilink"
        )
        new_url = result["secure_url"]

        # Save the old links before changing anything
        backup[str(rid)] = {
            "old_image_url": recipe.image_url,
            "new_url": new_url,
            "posts": {str(p.id): p.cover_photo_url for p in mine},
        }
        save_backup(backup_path, backup)

        recipe.image_url = new_url
        for post in mine:
            post.cover_photo_url = new_url
        await db.commit()
        print(f"  New photo: {new_url}")

    verb = "would be replaced" if dry_run else "replaced"
    print(f"\nTotal: {done} recipe photos and {post_count} post covers {verb}, {skipped} skipped.")
    if dry_run:
        print("DRY RUN: nothing was uploaded or written.")
    elif done:
        print(f"Old links saved in {backup_path}")


async def undo(db, covers_dir: Path, ids: list, dry_run: bool):
    backup_path = covers_dir / BACKUP_NAME
    backup = load_backup(backup_path)
    if not backup:
        print(f"No {BACKUP_NAME} in {covers_dir}. Nothing to undo.")
        return

    restored = 0
    for rid in ids:
        entry = backup.get(str(rid))
        if not entry:
            continue
        recipe = await db.get(Recipe, rid)
        if recipe is None:
            print(f"[SKIP] {rid}: no recipe with this id")
            continue

        print(f"\n[{'DRY RUN' if dry_run else 'RESTORE'}] {rid} '{recipe.title}'")
        if recipe.image_url == entry["new_url"]:
            print(f"  Photo back to: {entry['old_image_url'] or '(empty)'}")
            if not dry_run:
                recipe.image_url = entry["old_image_url"]
        else:
            print("  Photo was changed after the replace, left alone")

        for post_id, old_cover in entry["posts"].items():
            post = await db.get(Post, int(post_id))
            if post and post.cover_photo_url == entry["new_url"]:
                print(f"  Post {post_id} cover back to: {old_cover or '(empty)'}")
                if not dry_run:
                    post.cover_photo_url = old_cover

        restored += 1
        if not dry_run:
            await db.commit()
            del backup[str(rid)]
            save_backup(backup_path, backup)

    verb = "would be restored" if dry_run else "restored"
    print(f"\nTotal: {restored} recipes {verb}.")
    if dry_run:
        print("DRY RUN: nothing was written.")


async def main():
    args = parse_args()
    engine.echo = False

    covers_dir = (START_DIR / args.covers_dir).resolve()
    if not covers_dir.is_dir():
        sys.exit(f"Folder not found: {covers_dir}")
    ids = args.ids or CHOSEN

    mode = "UNDO" if args.undo else "REPLACE COVERS"
    print(f"Mode:     {mode}{' (DRY RUN)' if args.dry_run else ''}")
    print(f"Recipes:  {len(ids)} chosen")
    if not args.dry_run and not args.yes:
        if input("Type 'yes' to proceed: ").strip().lower() != "yes":
            print("Aborted.")
            return

    async with SessionLocal() as db:
        if args.undo:
            await undo(db, covers_dir, ids, args.dry_run)
        else:
            await replace(db, covers_dir, ids, args.dry_run)
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
