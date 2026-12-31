import os
import sys
import re
import time
import asyncio
import argparse
from collections import Counter
from pathlib import Path
import requests
from bs4 import BeautifulSoup

# Setup paths and environment
BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select, or_
from app.db.session import SessionLocal, engine
from app.core.config import settings
from app.models.user import User, Profile
from app.models.post import Post
from app.models.recipe import Recipe

import cloudinary
import cloudinary.uploader
import yt_dlp

cloudinary.config(
    cloud_name=settings.CLOUDINARY_CLOUD_NAME,
    api_key=settings.CLOUDINARY_API_KEY,
    api_secret=settings.CLOUDINARY_API_SECRET,
    secure=True,
)

NORMAL_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
BOT_UA = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"


def parse_args():
    parser = argparse.ArgumentParser(
        description="Fetch and attach TikTok video covers to Khairul Aming recipes."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print which recipe would get which thumbnail URL, touch nothing.",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Maximum number of recipes to process.",
    )
    parser.add_argument(
        "--undo",
        action="store_true",
        help="Set image_url back to NULL for all recipes with source 'khairulaming_tiktok'.",
    )
    parser.add_argument(
        "--skip-shared",
        action="store_true",
        help="Only process recipes whose video is used by exactly one khairulaming_tiktok recipe.",
    )
    parser.add_argument(
        "-y",
        "--yes",
        action="store_true",
        help="Skip confirmation prompt and proceed immediately.",
    )
    return parser.parse_args()


def get_video_id(source_url: str | None) -> str | None:
    m = re.search(r"/video/(\d+)", source_url or "")
    return m.group(1) if m else None


def fetch_ytdlp_thumbnail(source_url: str) -> tuple[str | None, str | None]:
    """
    Get the cover URL with yt-dlp. Returns (url, thumbnail id).
    Prefers originCover, then the best other thumbnail (animated covers last).
    """
    opts = {
        "skip_download": True,
        "quiet": True,
        "no_warnings": True,
        "ignore_no_formats_error": True,
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(source_url, download=False)

    thumbs = [t for t in (info or {}).get("thumbnails") or [] if t.get("url")]
    if not thumbs:
        return None, None
    # yt-dlp sorts thumbnails worst to best and max() keeps the first tie, so reverse
    best = max(
        reversed(thumbs),
        key=lambda t: (t.get("id") == "originCover", t.get("id") != "dynamicCover"),
    )
    return best["url"], best.get("id") or "unnamed"


def fetch_cover(source_url: str, session: requests.Session) -> tuple[str | None, str | None, str | None]:
    """
    Fetch the cover URL: yt-dlp first (one retry), then the old oEmbed / og:image logic.
    Returns (url, where it came from, error reason).
    """
    ytdlp_error = None
    for attempt in range(2):
        if attempt:
            time.sleep(1.0)
        try:
            url, thumb_id = fetch_ytdlp_thumbnail(source_url)
            if url:
                return url, f"yt-dlp {thumb_id}", None
            ytdlp_error = "yt-dlp found no thumbnails"
        except Exception as e:
            ytdlp_error = f"yt-dlp: {e}"

    url, error = fetch_tiktok_thumbnail(source_url, session)
    if url:
        return url, f"FALLBACK oEmbed/og:image ({ytdlp_error})", None
    return None, None, f"{ytdlp_error}; {error}"


def download_image(url: str, session: requests.Session) -> bytes:
    """Download the image bytes as they are, with one retry."""
    for attempt in range(2):
        if attempt:
            time.sleep(1.0)
        try:
            r = session.get(url, headers={"User-Agent": NORMAL_UA}, timeout=15)
            r.raise_for_status()
            return r.content
        except requests.RequestException:
            if attempt:
                raise


def fetch_tiktok_thumbnail(source_url: str, session: requests.Session) -> tuple[str | None, str | None]:
    """
    Fetch thumbnail URL for a TikTok video.
    1. Try oembed endpoint.
    2. Fall back to video page with social preview UA to extract og:image.
    """
    # 1. Try oembed endpoint
    oembed_url = f"https://www.tiktok.com/oembed?url={source_url}"
    try:
        r = session.get(oembed_url, headers={"User-Agent": NORMAL_UA}, timeout=10)
        if r.status_code == 200:
            data = r.json()
            thumb = data.get("thumbnail_url")
            if thumb:
                return thumb, None
    except Exception:
        pass

    # 2. Fall back to video page fetching og:image
    try:
        # First try normal user agent
        r = session.get(source_url, headers={"User-Agent": NORMAL_UA}, timeout=10)
        if r.status_code == 200:
            soup = BeautifulSoup(r.text, "html.parser")
            og = soup.find("meta", property="og:image")
            if og and og.get("content"):
                return og["content"], None

        # Fallback to social bot user agent
        r = session.get(source_url, headers={"User-Agent": BOT_UA}, timeout=10)
        if r.status_code == 200:
            soup = BeautifulSoup(r.text, "html.parser")
            og = soup.find("meta", property="og:image")
            if og and og.get("content"):
                return og["content"], None
            return None, "No og:image meta tag found in page"
        else:
            return None, f"Video page returned HTTP {r.status_code}"
    except Exception as e:
        return None, str(e)


async def handle_undo(db, dry_run: bool):
    stmt = (
        select(Recipe)
        .where(
            Recipe.source == "khairulaming_tiktok",
            Recipe.image_url.isnot(None),
        )
        .order_by(Recipe.id)
    )
    res = await db.execute(stmt)
    recipes = res.scalars().all()

    print(f"\nFound {len(recipes)} recipes with source 'khairulaming_tiktok' having non-null image_url.")
    if not recipes:
        print("Nothing to undo.")
        return

    if dry_run:
        print(f"\n[DRY RUN] Would reset image_url to NULL for {len(recipes)} recipes:")
        for r in recipes[:10]:
            print(f"  - Would reset ID={r.id} '{r.title}' (current: {r.image_url})")
        if len(recipes) > 10:
            print(f"  ... and {len(recipes) - 10} more recipes.")
        print("\n[DRY RUN] Completed. No changes made.")
        return

    for r in recipes:
        r.image_url = None
    await db.commit()
    print(f"\nSuccessfully reset image_url to NULL for {len(recipes)} recipes.")


async def main():
    args = parse_args()
    engine.echo = False

    # 1. Print DB connection details
    print("=" * 60)
    print("DATABASE CONNECTION:")
    print(f"  Host:     {settings.POSTGRES_SERVER}")
    print(f"  Port:     {settings.POSTGRES_PORT}")
    print(f"  Database: {settings.POSTGRES_DB}")
    if args.dry_run:
        print("  Mode:     DRY RUN (Touch nothing)")
    elif args.undo:
        print("  Mode:     UNDO (Reset image_url to NULL for khairulaming_tiktok)")
    else:
        print("  Mode:     ATTACH COVERS (Fetch & Upload to Cloudinary)")
    print("=" * 60)

    # 2. Confirmation prompt (skipped if dry-run or -y)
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
        if args.undo:
            await handle_undo(db, args.dry_run)
            return

        # Query khairulaming_tiktok recipes with empty image_url
        stmt = (
            select(Recipe)
            .where(
                Recipe.source == "khairulaming_tiktok",
                or_(Recipe.image_url == None, Recipe.image_url == ""),
            )
            .order_by(Recipe.id)
        )
        res = await db.execute(stmt)
        recipes = res.scalars().all()

        if not recipes:
            print("No recipes found with source 'khairulaming_tiktok' and empty image_url.")
            return

        if args.skip_shared:
            # Count over ALL KA recipes, including ones that already have an image
            all_urls = await db.execute(
                select(Recipe.source_url).where(Recipe.source == "khairulaming_tiktok")
            )
            video_counts = Counter(get_video_id(u) for u in all_urls.scalars())
            kept = []
            for r in recipes:
                video_id = get_video_id(r.source_url)
                if video_id and video_counts[video_id] > 1:
                    print(f"SKIPPED (shared video, needs manual photo): Recipe ID={r.id} '{r.title}' (Video {video_id})")
                else:
                    kept.append(r)
            recipes = kept

        if args.limit:
            recipes = recipes[: args.limit]

        total_recipes = len(recipes)
        print(f"\nFound {total_recipes} recipes to process.\n")

        session = requests.Session()
        # video_id -> (url, is_cloudinary)
        video_cache: dict[str, str] = {}

        updated_count = 0
        shared_cover_count = 0
        failed_items: list[tuple[int, str, str]] = []

        for idx, recipe in enumerate(recipes, 1):
            source_url = recipe.source_url or ""
            video_id = get_video_id(source_url)
            if not video_id:
                print(f"[{idx}/{total_recipes}] [FAILED] Recipe ID={recipe.id} '{recipe.title}': No video id in '{source_url}'")
                failed_items.append((recipe.id, recipe.title, "No video ID in source_url"))
                continue

            # Check if video was already fetched/uploaded in this run
            if video_id in video_cache:
                cached_url = video_cache[video_id]
                shared_cover_count += 1
                if args.dry_run:
                    print(f"[{idx}/{total_recipes}] [DRY RUN - SHARED COVER] Recipe ID={recipe.id} '{recipe.title}' (Video {video_id})")
                    print(f"       -> Reusing cover: {cached_url[:65]}...")
                    updated_count += 1
                else:
                    recipe.image_url = cached_url
                    await db.commit()
                    print(f"[{idx}/{total_recipes}] [REUSED COVER] Recipe ID={recipe.id} '{recipe.title}' (Video {video_id}) -> {cached_url}")
                    updated_count += 1
                continue

            # Polite 1.0s delay between live network requests to TikTok
            time.sleep(1.0)

            thumb_url, cover_source, error_reason = fetch_cover(source_url, session)
            if not thumb_url:
                print(f"[{idx}/{total_recipes}] [FAILED] Recipe ID={recipe.id} '{recipe.title}' (Video {video_id}): {error_reason}")
                failed_items.append((recipe.id, recipe.title, error_reason or "Unknown error"))
                continue

            if args.dry_run:
                video_cache[video_id] = thumb_url
                print(f"[{idx}/{total_recipes}] [DRY RUN - FETCHED] Recipe ID={recipe.id} '{recipe.title}' (Video {video_id})")
                print(f"       -> Cover source: {cover_source}")
                print(f"       -> Would download & upload thumbnail: {thumb_url[:65]}...")
                updated_count += 1
            else:
                try:
                    # Download signed TikTok image immediately
                    try:
                        img_bytes = download_image(thumb_url, session)
                    except requests.RequestException as e:
                        err_msg = f"Failed to download image ({e})"
                        print(f"[{idx}/{total_recipes}] [FAILED] Recipe ID={recipe.id} '{recipe.title}': {err_msg}")
                        failed_items.append((recipe.id, recipe.title, err_msg))
                        continue

                    # Upload to Cloudinary folder 'recilink'
                    upload_res = await asyncio.to_thread(
                        cloudinary.uploader.upload,
                        img_bytes,
                        resource_type="image",
                        folder="recilink",
                    )
                    cloud_url = upload_res.get("secure_url")
                    video_cache[video_id] = cloud_url
                    recipe.image_url = cloud_url
                    await db.commit()
                    print(f"[{idx}/{total_recipes}] [UPLOADED] Recipe ID={recipe.id} '{recipe.title}' (Video {video_id}) -> {cloud_url}")
                    print(f"       -> Cover source: {cover_source}")
                    updated_count += 1
                except Exception as e:
                    print(f"[{idx}/{total_recipes}] [FAILED] Recipe ID={recipe.id} '{recipe.title}': Cloudinary upload error: {e}")
                    failed_items.append((recipe.id, recipe.title, f"Cloudinary error: {e}"))

        # Summary
        print("\n" + "=" * 60)
        mode_str = "ATTACH COVERS TOTALS (DRY RUN - TOUCHED NOTHING)" if args.dry_run else "ATTACH COVERS TOTALS"
        print(mode_str)
        print("=" * 60)
        verb = "would be updated" if args.dry_run else "updated"
        print(f"  Recipes updated:       {updated_count} {verb}")
        print(f"  Shared-cover recipes:  {shared_cover_count}")
        print(f"  Failed:                {len(failed_items)}")
        if failed_items:
            print("\n  Failed Breakdown:")
            for r_id, title, reason in failed_items:
                print(f"    - Recipe #{r_id} '{title}': {reason}")
        print("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
