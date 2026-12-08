"""
Upload local clips named <recipe_id>.mp4 and create a video post for each.

For every clip it:
  - uploads the video to Cloudinary (folder "recilink")
  - sets recipes.image_url to a frame near the end of the clip
  - creates one post by a test user, with a few likes from other test users

Recipes that already have a post are skipped, so it is safe to run again.

Usage (from the backend folder):
  python -m scripts.attach_ka_videos --media-dir C:\\path\\to\\clips --dry-run
  python -m scripts.attach_ka_videos --media-dir C:\\path\\to\\clips
  python -m scripts.attach_ka_videos --undo --dry-run
"""

import os
import re
import sys
import random
import asyncio
import argparse
from datetime import datetime, timezone, timedelta
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
START_DIR = Path.cwd()
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select, delete

from app.db.session import SessionLocal, engine
from app.core.config import settings
from app.models.user import User
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import PostLike
from app.db.neo4j import sync_like_to_neo4j

import cloudinary
import cloudinary.uploader

cloudinary.config(
    cloud_name=settings.CLOUDINARY_CLOUD_NAME,
    api_key=settings.CLOUDINARY_API_KEY,
    api_secret=settings.CLOUDINARY_API_SECRET,
    secure=True,
)

SOURCE = "khairulaming_tiktok"
CREDIT = "Video: @khairulaming (TikTok)"
TESTUSER = re.compile(r"^testuser([0-9]+)$")
MAX_BYTES = 50 * 1024 * 1024
# Planned order. It decides the author and where each video sits in the feed.
PLANNED = [81, 80, 79, 90, 119, 83, 104, 124]
GAP = 5  # about one video for every few photo posts


def parse_args():
    p = argparse.ArgumentParser(description="Create video posts from <recipe_id>.mp4 clips.")
    p.add_argument("--media-dir", type=Path, help="Folder holding <recipe_id>.mp4 files")
    p.add_argument("--dry-run", action="store_true", help="Show the plan, change nothing")
    p.add_argument("--undo", action="store_true", help="Delete the video posts this script made")
    p.add_argument("-y", "--yes", action="store_true", help="Skip the confirmation prompt")
    return p.parse_args()


def cover_from_video(video_url: str) -> str:
    """Cloudinary image of the frame 85% into the video."""
    url = video_url.replace("/video/upload/", "/video/upload/so_85p/", 1)
    return re.sub(r"\.[A-Za-z0-9]+$", ".jpg", url)


def slot_time(photo_times: list, slot: int) -> datetime:
    """A time that places the video between photo posts (newest first)."""
    if not photo_times:
        return datetime.now(timezone.utc) - timedelta(hours=slot + 1)
    pos = slot * GAP + 1
    if pos < len(photo_times):
        newer, older = photo_times[pos - 1], photo_times[pos]
        return older + (newer - older) / 2
    return photo_times[-1] - timedelta(hours=slot + 1)


async def get_testusers(db):
    users = (await db.execute(select(User))).scalars().all()
    found = [u for u in users if TESTUSER.match(u.username)]
    return sorted(found, key=lambda u: int(TESTUSER.match(u.username).group(1)))


async def undo(db, dry_run: bool):
    rows = (await db.execute(
        select(Post, Recipe, User.username)
        .join(Recipe, Post.recipe_id == Recipe.id)
        .join(User, Post.posted_by_id == User.id)
        .where(Recipe.source == SOURCE, Post.video_url.isnot(None))
    )).all()
    mine = [(p, r) for p, r, name in rows
            if TESTUSER.match(name) and (p.caption or "").endswith(CREDIT)]

    print(f"\nFound {len(mine)} video posts made by this script.")
    for post, recipe in mine:
        print(f"  - post {post.id}: recipe {recipe.id} '{recipe.title}'")
    if dry_run or not mine:
        print("\nNothing changed.")
        return

    unliked = []
    for post, recipe in mine:
        likers = (await db.execute(
            select(PostLike.user_id).where(PostLike.post_id == post.id)
        )).scalars().all()
        unliked += [(uid, recipe.title) for uid in likers]
        if recipe.image_url == post.cover_photo_url:
            recipe.image_url = None
        await db.execute(delete(PostLike).where(PostLike.post_id == post.id))
        await db.delete(post)
    await db.commit()
    for uid, title in unliked:
        sync_like_to_neo4j(uid, title, liked=False)
    print(f"\nDeleted {len(mine)} posts. The uploaded files are still on Cloudinary.")


async def create(db, media_dir: Path, dry_run: bool):
    clips = sorted(
        (f for f in media_dir.glob("*.mp4") if f.stem.isdigit()),
        key=lambda f: int(f.stem),
    )
    if not clips:
        print(f"No <recipe_id>.mp4 files in {media_dir}")
        return

    testusers = await get_testusers(db)
    if len(testusers) < 3:
        print("Need at least 3 test users. Run seed_testusers.py first.")
        return

    # Read the photo post times once, before adding anything
    photo_times = list((await db.execute(
        select(Post.created_at).where(Post.video_url.is_(None)).order_by(Post.created_at.desc())
    )).scalars().all())

    made = skipped = 0
    extra_slot = len(PLANNED)
    for clip in clips:
        rid = int(clip.stem)
        if rid in PLANNED:
            slot = PLANNED.index(rid)
        else:
            slot, extra_slot = extra_slot, extra_slot + 1

        recipe = await db.get(Recipe, rid)
        size = clip.stat().st_size
        problem = None
        if recipe is None:
            problem = "no recipe with this id"
        elif recipe.source != SOURCE:
            problem = f"recipe source is '{recipe.source}', not {SOURCE}"
        elif size > MAX_BYTES:
            problem = "file is over 50 MB"
        elif (await db.execute(select(Post.id).where(Post.recipe_id == rid))).first():
            problem = "recipe already has a post"
        if problem:
            print(f"[SKIP] {clip.name}: {problem}")
            skipped += 1
            continue

        author = testusers[slot % len(testusers)]
        rng = random.Random(rid)
        others = [u for u in testusers if u.id != author.id]
        likers = rng.sample(others, rng.randint(2, min(6, len(others))))
        caption = f"{recipe.title}. {CREDIT}"
        created_at = slot_time(photo_times, slot)

        print(f"\n[{'DRY RUN' if dry_run else 'UPLOAD'}] {clip.name} ({size / 1024 / 1024:.1f} MB)")
        print(f"  Recipe:    {rid} '{recipe.title}'")
        print(f"  Author:    {author.username}")
        print(f"  Caption:   {caption}")
        print(f"  Posted at: {created_at:%Y-%m-%d %H:%M}")
        print(f"  Likes ({len(likers)}): {', '.join(u.username for u in likers)}")
        print(f"  image_url: {recipe.image_url or '(empty)'} -> video frame")
        made += 1
        if dry_run:
            continue

        result = await asyncio.to_thread(
            cloudinary.uploader.upload, str(clip), resource_type="video", folder="recilink"
        )
        video_url = result["secure_url"]
        cover_url = cover_from_video(video_url)

        recipe.image_url = cover_url
        post = Post(
            recipe_id=rid,
            posted_by_id=author.id,
            caption=caption,
            cover_photo_url=cover_url,
            video_url=video_url,
            created_at=created_at,
        )
        db.add(post)
        await db.flush()
        for liker in likers:
            db.add(PostLike(user_id=liker.id, post_id=post.id))
        title = recipe.title
        await db.commit()
        for liker in likers:
            sync_like_to_neo4j(liker.id, title, liked=True)
        print(f"  Created post {post.id}")
        print(f"  Video:     {video_url}")
        print(f"  Cover:     {cover_url}")

    verb = "would be created" if dry_run else "created"
    print(f"\nTotal: {made} video posts {verb}, {skipped} clips skipped.")
    if dry_run:
        print("DRY RUN: nothing was uploaded or written.")


async def main():
    args = parse_args()
    engine.echo = False

    media_dir = None
    if not args.undo:
        if not args.media_dir:
            sys.exit("Give --media-dir <folder with the clips>")
        media_dir = (START_DIR / args.media_dir).resolve()
        if not media_dir.is_dir():
            sys.exit(f"Folder not found: {media_dir}")

    mode = "UNDO" if args.undo else "CREATE VIDEO POSTS"
    print(f"Database: {settings.POSTGRES_DB} on {settings.POSTGRES_SERVER}:{settings.POSTGRES_PORT}")
    print(f"Mode:     {mode}{' (DRY RUN)' if args.dry_run else ''}")
    if not args.dry_run and not args.yes:
        if input("Type 'yes' to proceed: ").strip().lower() != "yes":
            print("Aborted.")
            return

    async with SessionLocal() as db:
        if args.undo:
            await undo(db, args.dry_run)
        else:
            await create(db, media_dir, args.dry_run)
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
