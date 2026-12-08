import os
import sys
import re
import json
import random
import asyncio
import argparse
from datetime import datetime, timezone, timedelta
from pathlib import Path

# Setup paths and environment
BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select, delete, func
from app.db.session import SessionLocal, engine
from app.core.config import settings
from app.models.user import User, Profile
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


def video_thumbnail_url(video_url: str) -> str | None:
    """Derive .jpg video thumbnail from Cloudinary video URL."""
    if not video_url or "/video/upload/" not in video_url:
        return None
    return re.sub(r"\.[A-Za-z0-9]+$", ".jpg", video_url)


# ── User Personas & Keywords ─────────────────────────────────────────────────
USER_PERSONAS = {
    "testuser1": {
        "taste": "Malaysian",
        "keywords": ["malaysian", "rendang", "sambal", "lemak", "gulai", "nasi lemak", "asian", "ayam", "kembung", "ikan"],
    },
    "testuser2": {
        "taste": "Western",
        "keywords": ["western", "american", "british", "burger", "pasta", "butter", "cheese", "chips", "tenders", "steak", "bbq"],
    },
    "testuser3": {
        "taste": "Japanese",
        "keywords": ["japanese", "asian", "teriyaki", "ramen", "soup", "matcha", "siam", "egg roll", "mousse"],
    },
    "testuser4": {
        "taste": "Italian",
        "keywords": ["italian", "pasta", "pizza", "spaghetti", "macaroni", "cheese", "bolognese", "tiramisu", "cheesecake"],
    },
    "testuser5": {
        "taste": "Korean",
        "keywords": ["asian", "korean", "spicy", "chicken", "kimchi", "fusion", "paprik", "chilli", "hot"],
    },
    "testuser6": {
        "taste": "Vegetarian",
        "keywords": ["vegetarian", "tempeh", "tofu", "salad", "vegetable", "chia", "pudding", "slushie", "donat", "greens"],
    },
    "testuser7": {
        "taste": "Nusantara Halal",
        "keywords": ["malaysian", "indonesian", "gulai", "sambal", "ikan", "ayam", "padang", "laksa", "cuka", "merah"],
    },
    "testuser8": {
        "taste": "Dessert & Baking",
        "keywords": ["pudding", "cake", "dessert", "chocolate", "jelly", "sweet", "ice cream", "cornflakes", "aiskrim", "sarsi", "float", "shake", "bingsu", "caramel"],
    },
    "testuser9": {
        "taste": "Thai & Spicy",
        "keywords": ["thai", "asian", "tomyam", "spicy", "chilli", "soup", "siam", "pedas", "asam", "curry"],
    },
    "testuser10": {
        "taste": "Quick & Bujang",
        "keywords": ["malaysian", "asian", "egg", "fried rice", "goreng", "sardine", "noodles", "quick", "bujang", "telur", "mee"],
    },
}

# ── Natural First-Person Captions in User's Style ────────────────────────────
USER_CAPTIONS = {
    "testuser1": [
        "Masak menu kegemaran harini! Memang padu rasa dia, makan bertambah. 🇲🇾",
        "Rasa macam masakan mak kat kampung. Sedap sangat!",
        "Puas hati dapat masak sendiri harini. Lauk simple tapi mantap!",
        "Menu makan tengah hari paling menyelerakan! Kuah dia cukup rasa.",
    ],
    "testuser2": [
        "Cooked this up for dinner tonight. Juicy, flavorful, and hits the spot every time! 🥩",
        "Weekend cooking done right! The butter and garlic aroma was incredible.",
        "Pure comfort food on a plate. Definitely putting this into regular rotation.",
        "Turned out super tender and delicious. Restaurant quality at home!",
    ],
    "testuser3": [
        "Craving satisfied! Delicate, balanced flavors and super comforting. 🍜",
        "Tried making this Asian comfort dish at home, turned out so delicious!",
        "The umami in this recipe is next level. Loved every single bite.",
        "Subtle seasoning, clean flavors, and amazing presentation.",
    ],
    "testuser4": [
        "Made this classic dish tonight! Fresh ingredients make all the difference. 🍝",
        "Nothing beats a homemade dinner like this. Delizioso!",
        "Cooked slowly to perfection. The aroma in the kitchen was unreal.",
        "Simple, authentic, and bursting with flavor. 10/10 comfort food.",
    ],
    "testuser5": [
        "Street food cravings sorted! Spicy, savory, and so addictive. 🔥",
        "Made this while binge-watching my favorite K-drama tonight! 🇰🇷",
        "The kick of spice in this recipe is unreal. Highly recommend trying it!",
        "Crispy, spicy, and packed with flavor. Could eat this every day.",
    ],
    "testuser6": [
        "Nourishing, fresh and plant-powered meal today! Loved the textures. 🥗🌱",
        "Clean eating doesn't have to be boring! Super flavorful and wholesome.",
        "Quick, light and refreshing dish for lunch. Feeling energized!",
        "Plant-based deliciousness! Packed with goodness and great taste.",
    ],
    "testuser7": [
        "Alhamdulillah, siap hidangan lauk tradisi untuk keluarga harini. 🍲",
        "Aroma rempah ratus dia semerbak satu rumah. Resipi warisan memang tak pernah mengecewakan.",
        "Makan panas-panas dengan nasi putih, memang licin pinggan!",
        "Resipi tradisi yang tak lapuk dek zaman. Rasa gulai dia pekat and padu.",
    ],
    "testuser8": [
        "Something sweet to brighten up the day! Soft, creamy and delicious. 🍰🍮",
        "Baking therapy at its best! The whole house smells like a dessert cafe.",
        "Satisfied my sweet tooth with this quick homemade treat! ✨",
        "The perfect sweet ending to our family meal. Highly recommended!",
    ],
    "testuser9": [
        "Masam, manis, pedas berapi! Cukup rasa sebijik macam street food Bangkok. 🌶️🇹🇭",
        "Spicy food lovers must try this! Extra cili padi for that ultimate kick.",
        "Kuah dia pedas menyengat tapi sedap gila. Terus berpeluh makan!",
        "Kombinasi rasa pedas dan masam yang sangat seimbang. Padu teruk!",
    ],
    "testuser10": [
        "Menu bujang terpantas tapi paling sedap! Siap masak dalam 15 minit je. 🍳",
        "Bila lapar malam-malam, menu ni lah penyelamat. Mudah and jimat!",
        "Tak payah pening kepala fikir nak makan apa, campak-campak siap terus makan.",
        "Sedap, murah dan kenyang. Resipi wajib tahu untuk semua student!",
    ],
}

MEDIA_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".mp4", ".mov", ".webm"]


def find_media_file(media_dir: Path | None, recipe_id: int) -> Path | None:
    if not media_dir or not media_dir.exists():
        return None
    for ext in MEDIA_EXTENSIONS:
        candidate = media_dir / f"{recipe_id}{ext}"
        if candidate.exists():
            return candidate
    return None


async def upload_media_file(media_path: Path) -> tuple[str | None, str | None]:
    """Upload image or video file to Cloudinary under folder 'recilink'."""
    ext = media_path.suffix.lower()
    resource_type = "video" if ext in [".mp4", ".mov", ".webm"] else "image"
    with open(media_path, "rb") as f:
        data = f.read()

    result = await asyncio.to_thread(
        cloudinary.uploader.upload,
        data,
        resource_type=resource_type,
        folder="recilink",
    )
    secure_url = result.get("secure_url")
    if resource_type == "video":
        cover_url = video_thumbnail_url(secure_url)
        return cover_url, secure_url
    else:
        return secure_url, None


def parse_args():
    parser = argparse.ArgumentParser(
        description="Seed posts from test users for imported Khairul Aming TikTok recipes."
    )
    parser.add_argument(
        "--count",
        type=int,
        default=30,
        help="Number of recipes to post (default: 30)",
    )
    parser.add_argument(
        "--media-dir",
        type=Path,
        default=None,
        help="Optional directory containing <recipe_id>.jpg/.png/.mp4 media files",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print the seed plan, change nothing.",
    )
    parser.add_argument(
        "--undo",
        action="store_true",
        help="Delete ONLY posts whose author matches ^testuser[0-9]+$ AND whose recipe has source 'khairulaming_tiktok', plus their likes.",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Random seed for deterministic recipe and like selections (default: 42)",
    )
    parser.add_argument(
        "-y",
        "--yes",
        action="store_true",
        help="Skip confirmation prompt and proceed immediately.",
    )
    return parser.parse_args()


async def handle_undo(db, dry_run: bool):
    testuser_pattern = re.compile(r"^testuser[0-9]+$")

    stmt = (
        select(Post, User.username, Recipe.title)
        .join(User, Post.posted_by_id == User.id)
        .join(Recipe, Post.recipe_id == Recipe.id)
        .where(Recipe.source == "khairulaming_tiktok")
    )
    res = await db.execute(stmt)
    rows = res.all()

    posts_to_delete = [
        (post, uname, title)
        for post, uname, title in rows
        if testuser_pattern.match(uname)
    ]

    print(f"\nFound {len(posts_to_delete)} posts in PostgreSQL matching ^testuser[0-9]+$ for 'khairulaming_tiktok' recipes.")
    if not posts_to_delete:
        print("No test user posts to undo.")
        return

    post_ids = [p.id for p, _, _ in posts_to_delete]
    likes_cnt = (
        await db.execute(
            select(func.count(PostLike.id)).where(PostLike.post_id.in_(post_ids))
        )
    ).scalar_one()

    if dry_run:
        print("\n[DRY RUN] Would delete from PostgreSQL:")
        print(f"  - Posts:      {len(posts_to_delete)}")
        print(f"  - Post likes: {likes_cnt}")
        print("\n[DRY RUN] Target posts to remove:")
        for p, uname, title in posts_to_delete[:10]:
            print(f"  - Post ID={p.id} Author={uname} Recipe='{title}'")
        if len(posts_to_delete) > 10:
            print(f"  ... and {len(posts_to_delete) - 10} more posts")
        print("\n[DRY RUN] Completed. No changes made.")
        return

    # Real deletion
    print("\nCleaning up likes and syncing to Neo4j...")
    neo4j_likes_cleaned = 0
    for p, _, title in posts_to_delete:
        p_likes = (
            await db.execute(select(PostLike).where(PostLike.post_id == p.id))
        ).scalars().all()
        for like in p_likes:
            try:
                sync_like_to_neo4j(like.user_id, title, liked=False)
                neo4j_likes_cleaned += 1
            except Exception:
                pass

    await db.execute(delete(PostLike).where(PostLike.post_id.in_(post_ids)))
    for p, _, _ in posts_to_delete:
        await db.delete(p)
    await db.commit()

    print("\n" + "=" * 60)
    print("UNDO SUMMARY:")
    print("=" * 60)
    print(f"  Posts deleted:            {len(posts_to_delete)}")
    print(f"  Post likes deleted:       {likes_cnt}")
    print(f"  Neo4j like edges cleaned: {neo4j_likes_cleaned}")
    print("=" * 60)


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
        print("  Mode:     UNDO (Delete KA posts by testuser1..N)")
    else:
        print(f"  Mode:     SEED POSTS (Target: {args.count} posts)")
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
        if args.undo:
            await handle_undo(db, args.dry_run)
            return

        # Fetch test users (testuser1..testuser10)
        user_res = await db.execute(select(User).order_by(User.id))
        all_users = user_res.scalars().all()
        testuser_pat = re.compile(r"^testuser[0-9]+$")
        testusers = [u for u in all_users if testuser_pat.match(u.username)]
        if not testusers:
            print("Error: No test users (testuser1..testuser10) found. Please run seed_testusers.py first.")
            sys.exit(1)

        testusers.sort(key=lambda u: u.id)
        testusers_map = {u.username: u for u in testusers}

        # Fetch Khairul Aming TikTok recipes that have a cover image
        recipe_res = await db.execute(
            select(Recipe)
            .where(
                Recipe.source == "khairulaming_tiktok",
                Recipe.image_url.isnot(None),
                Recipe.image_url != "",
            )
            .order_by(Recipe.id)
        )
        ka_recipes = recipe_res.scalars().all()
        if not ka_recipes:
            print("Error: No 'khairulaming_tiktok' recipes with a cover image found. Please run import_khairulaming.py and attach_ka_covers.py first.")
            sys.exit(1)

        # Check existing posts for idempotency
        existing_posts_res = await db.execute(
            select(Post)
            .join(Recipe, Post.recipe_id == Recipe.id)
            .join(User, Post.posted_by_id == User.id)
            .where(Recipe.source == "khairulaming_tiktok")
        )
        existing_posts = existing_posts_res.scalars().all()
        existing_post_by_recipe = {p.recipe_id: p for p in existing_posts}

        # Deterministic selection of recipes
        rng = random.Random(args.seed)
        selected_count = min(args.count, len(ka_recipes))
        selected_recipes = rng.sample(ka_recipes, selected_count)
        # Sort recipes by id for deterministic processing order
        selected_recipes.sort(key=lambda r: r.id)

        print(f"\nProcessing {selected_count} recipes for test user posting (seed = {args.seed})...\n")

        # Track post count per user to ensure balanced spread
        user_post_counts = {u.username: 0 for u in testusers}
        # Pre-seed counts from existing posts if any
        for p in existing_posts:
            author_u = next((u for u in testusers if u.id == p.posted_by_id), None)
            if author_u:
                user_post_counts[author_u.username] += 1

        posts_created = 0
        posts_skipped = 0
        likes_created = 0
        media_attached = 0

        now = datetime.now(timezone.utc)
        total_selected = len(selected_recipes)

        for idx, recipe in enumerate(selected_recipes):
            c_str = (recipe.cuisine or "").lower()
            t_str = (recipe.title or "").lower()
            tags_list = [t.lower() for t in (recipe.tags or [])]

            # Score each testuser against this recipe
            def score_user(u):
                pinfo = USER_PERSONAS.get(u.username, {"keywords": []})
                kw_list = pinfo["keywords"]
                match_pts = (
                    sum(3 for kw in kw_list if kw in c_str)
                    + sum(2 for kw in kw_list if kw in t_str)
                    + sum(2 for kw in kw_list if any(kw in tag for tag in tags_list))
                )
                # Penalty to balance distribution across all 10 users
                penalty = user_post_counts[u.username] * 2.5
                return match_pts - penalty

            best_user = max(testusers, key=score_user)

            # Check if this recipe already has a post by a test user
            existing_p = existing_post_by_recipe.get(recipe.id)
            media_file = find_media_file(args.media_dir, recipe.id)

            if existing_p:
                # If post exists without media, and media file exists, update media
                if media_file and existing_p.cover_photo_url is None and existing_p.video_url is None:
                    if args.dry_run:
                        print(f"[{idx+1}/{total_selected}] [DRY RUN UPDATE MEDIA] Post ID={existing_p.id} '{recipe.title}' with {media_file.name}")
                        media_attached += 1
                    else:
                        cover_url, vid_url = await upload_media_file(media_file)
                        existing_p.cover_photo_url = cover_url
                        existing_p.video_url = vid_url
                        await db.commit()
                        print(f"[{idx+1}/{total_selected}] [UPDATED MEDIA] Post ID={existing_p.id} '{recipe.title}' with {media_file.name}")
                        media_attached += 1
                else:
                    print(f"[{idx+1}/{total_selected}] [SKIP - ALREADY POSTED] Post ID={existing_p.id} already exists for '{recipe.title}'")
                    posts_skipped += 1
                continue

            # Pick caption
            user_captions = USER_CAPTIONS.get(best_user.username, [f"Cooked {recipe.title}! Delicious!"])
            caption = rng.choice(user_captions)

            # Spread created_at over the last 14 days deterministically
            day_offset = 13.5 * (1.0 - (idx / max(1, total_selected - 1)))
            jitter_hours = (rng.random() - 0.5) * 3.0
            total_hours = max(1.0, day_offset * 24.0 + jitter_hours)
            post_created_at = now - timedelta(hours=total_hours)

            # If recipe already has image_url, use it as default cover_photo_url
            cover_photo_url = recipe.image_url if recipe.image_url else None
            video_url = None

            if media_file:
                if args.dry_run:
                    media_attached += 1
                else:
                    cover_photo_url, video_url = await upload_media_file(media_file)
                    media_attached += 1

            if args.dry_run:
                media_info = f" | Media: {media_file.name}" if media_file else (f" | Photo Cover: {recipe.image_url[:45]}..." if recipe.image_url else " | Media: None")
                print(f"[{idx+1}/{total_selected}] [DRY RUN POST] '{recipe.title}' (ID={recipe.id})")
                print(f"       Author:     {best_user.username} ({USER_PERSONAS[best_user.username]['taste']})")
                print(f"       Caption:    \"{caption}\"")
                print(f"       Created At: {post_created_at.strftime('%Y-%m-%d %H:%M:%S UTC')}{media_info}")

                # Calculate likes for dry-run
                candidate_likers = [u for u in testusers if u.id != best_user.id]

                def liker_weight(u):
                    kw_list = USER_PERSONAS.get(u.username, {}).get("keywords", [])
                    pts = (
                        sum(3 for kw in kw_list if kw in c_str)
                        + sum(2 for kw in kw_list if kw in t_str)
                        + sum(2 for kw in kw_list if any(kw in tag for tag in tags_list))
                    )
                    return 1.0 + max(0.0, pts * 1.5)

                num_likes = rng.randint(2, min(6, len(candidate_likers)))
                # Weighted sampling without replacement
                chosen_likers = []
                pool = list(candidate_likers)
                pool_weights = [liker_weight(u) for u in pool]
                for _ in range(num_likes):
                    if not pool:
                        break
                    tot_w = sum(pool_weights)
                    r_pick = rng.random() * tot_w
                    acc = 0.0
                    pick_idx = 0
                    for p_i, w in enumerate(pool_weights):
                        acc += w
                        if r_pick <= acc:
                            pick_idx = p_i
                            break
                    chosen_likers.append(pool.pop(pick_idx))
                    pool_weights.pop(pick_idx)

                liker_names = ", ".join([u.username for u in chosen_likers])
                print(f"       Likes ({num_likes}): {liker_names}")
                posts_created += 1
                likes_created += num_likes
                user_post_counts[best_user.username] += 1
            else:
                # Real database write
                new_post = Post(
                    recipe_id=recipe.id,
                    posted_by_id=best_user.id,
                    caption=caption,
                    cover_photo_url=cover_photo_url,
                    video_url=video_url,
                    created_at=post_created_at,
                )
                db.add(new_post)
                await db.flush()  # populate new_post.id

                # Add likes from other test users
                candidate_likers = [u for u in testusers if u.id != best_user.id]

                def liker_weight(u):
                    kw_list = USER_PERSONAS.get(u.username, {}).get("keywords", [])
                    pts = (
                        sum(3 for kw in kw_list if kw in c_str)
                        + sum(2 for kw in kw_list if kw in t_str)
                        + sum(2 for kw in kw_list if any(kw in tag for tag in tags_list))
                    )
                    return 1.0 + max(0.0, pts * 1.5)

                num_likes = rng.randint(2, min(6, len(candidate_likers)))
                chosen_likers = []
                pool = list(candidate_likers)
                pool_weights = [liker_weight(u) for u in pool]
                for _ in range(num_likes):
                    if not pool:
                        break
                    tot_w = sum(pool_weights)
                    r_pick = rng.random() * tot_w
                    acc = 0.0
                    pick_idx = 0
                    for p_i, w in enumerate(pool_weights):
                        acc += w
                        if r_pick <= acc:
                            pick_idx = p_i
                            break
                    chosen_likers.append(pool.pop(pick_idx))
                    pool_weights.pop(pick_idx)

                for liker in chosen_likers:
                    db.add(PostLike(user_id=liker.id, post_id=new_post.id))
                    try:
                        sync_like_to_neo4j(liker.id, recipe.title, liked=True)
                    except Exception:
                        pass

                await db.commit()
                posts_created += 1
                likes_created += len(chosen_likers)
                user_post_counts[best_user.username] += 1
                liker_names = ", ".join([u.username for u in chosen_likers])
                print(f"[{idx+1}/{total_selected}] [CREATED POST] ID={new_post.id} Author={best_user.username} Recipe='{recipe.title}' ({len(chosen_likers)} likes: {liker_names})")

        # Summary
        print("\n" + "=" * 60)
        mode_str = "SEED POSTS TOTALS (DRY RUN - TOUCHED NOTHING)" if args.dry_run else "SEED POSTS TOTALS"
        print(mode_str)
        print("=" * 60)
        created_verb = "would be created" if args.dry_run else "created"
        skipped_verb = "existing" if args.dry_run else "skipped"
        attached_verb = "would be attached" if args.dry_run else "attached"
        print(f"  Posts:         {posts_created} {created_verb}, {posts_skipped} {skipped_verb}")
        print(f"  Post likes:    {likes_created} {created_verb}")
        print(f"  Media files:   {media_attached} {attached_verb}")
        print("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
