import os
import sys
import re
import json
import random
import asyncio
import argparse
from pathlib import Path

# Setup paths and environment
BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select, delete, func
from app.db.session import SessionLocal, engine
from app.core.config import settings
from app.core.security import hash_password
from app.models.user import User, Profile
from app.models.post import Post
from app.models.recipe import Recipe
from app.models.social import SavedRecipe, Comment, Follow, PostLike
from app.db.neo4j import (
    sync_user_to_neo4j,
    sync_save_to_neo4j,
    sync_like_to_neo4j,
    sync_follow_to_neo4j,
    run_neo4j,
)

# ── User Profiles Template ───────────────────────────────────────────────────
USER_PROFILES = [
    {
        "taste": "Malaysian",
        "bio": "Passionate home cook exploring Malaysian heritage dishes, sambal & rendang. 🇲🇾",
        "dietary_preferences": ["halal"],
        "frequently_used_ingredients": ["shallot", "garlic", "lemongrass", "chilli", "coconut milk"],
        "cooking_streak": 5,
        "cuisine_keywords": ["malaysian", "rendang", "sambal", "lemak", "gulai", "nasi lemak", "asian"],
    },
    {
        "taste": "Western",
        "bio": "Steaks, burgers, creamy pastas & hearty comfort food. Butter makes everything better. 🥩🍔",
        "dietary_preferences": [],
        "frequently_used_ingredients": ["butter", "black pepper", "garlic", "olive oil", "cheese"],
        "cooking_streak": 3,
        "cuisine_keywords": ["western", "american", "british", "burger", "pasta", "chicken", "chips"],
    },
    {
        "taste": "Japanese",
        "bio": "Ramen enthusiast & matcha lover. Exploring delicate Japanese umami balance. 🍜🍣",
        "dietary_preferences": ["halal"],
        "frequently_used_ingredients": ["soy sauce", "mirin", "sesame oil", "ginger", "dashi"],
        "cooking_streak": 7,
        "cuisine_keywords": ["japanese", "asian", "teriyaki", "ramen", "soup", "matcha"],
    },
    {
        "taste": "Italian",
        "bio": "Al dente pasta, fresh basil & wood-fired pizza vibes. Homemade is always best. 🍝🍕",
        "dietary_preferences": ["vegetarian"],
        "frequently_used_ingredients": ["olive oil", "tomato", "basil", "garlic", "parmesan"],
        "cooking_streak": 4,
        "cuisine_keywords": ["italian", "pasta", "pizza", "spaghetti", "macaroni", "cheese"],
    },
    {
        "taste": "Korean",
        "bio": "K-drama binge watcher cooking street food, tteokbokki & spicy fried chicken! 🇰🇷🍗",
        "dietary_preferences": ["halal"],
        "frequently_used_ingredients": ["gochujang", "kimchi", "sesame oil", "garlic", "soy sauce"],
        "cooking_streak": 2,
        "cuisine_keywords": ["asian", "korean", "spicy", "chicken", "kimchi", "fusion"],
    },
    {
        "taste": "Vegetarian",
        "bio": "Plant-powered cooking! Clean greens, colorful bowls, tofu & vibrant salads. 🥗🌱",
        "dietary_preferences": ["vegetarian"],
        "frequently_used_ingredients": ["tofu", "tempeh", "spinach", "mushroom", "olive oil"],
        "cooking_streak": 12,
        "cuisine_keywords": ["vegetarian", "tempeh", "tofu", "salad", "vegetable", "pudding"],
    },
    {
        "taste": "Nusantara Halal",
        "bio": "Traditional village flavours, gulai kawah, and spicy sambal gesek. 🍲🌶️",
        "dietary_preferences": ["halal"],
        "frequently_used_ingredients": ["belacan", "coconut milk", "shallot", "tamarind", "ginger"],
        "cooking_streak": 8,
        "cuisine_keywords": ["malaysian", "indonesian", "gulai", "sambal", "ikan", "ayam"],
    },
    {
        "taste": "Dessert & Baking",
        "bio": "Sweet tooth baker. Always whipping up cakes, puddings, floats & iced treats. 🍰🍮",
        "dietary_preferences": ["halal", "vegetarian"],
        "frequently_used_ingredients": ["sugar", "evaporated milk", "flour", "butter", "vanilla"],
        "cooking_streak": 6,
        "cuisine_keywords": ["pudding", "cake", "dessert", "chocolate", "jelly", "sweet", "ice cream"],
    },
    {
        "taste": "Thai & Spicy",
        "bio": "Tom yum fanatic! Obsessed with sweet, sour, salty and extra fiery Thai street food. 🌶️🇹🇭",
        "dietary_preferences": ["halal"],
        "frequently_used_ingredients": ["fish sauce", "lime", "bird's eye chilli", "coriander", "galangal"],
        "cooking_streak": 9,
        "cuisine_keywords": ["thai", "asian", "tomyam", "spicy", "chilli", "soup"],
    },
    {
        "taste": "Quick & Bujang",
        "bio": "Student & bachelor meal hacks. Under 15-minute quick fried rice, eggs & noodles. 🍳⏱️",
        "dietary_preferences": ["halal"],
        "frequently_used_ingredients": ["egg", "soy sauce", "garlic", "onion", "chilli"],
        "cooking_streak": 1,
        "cuisine_keywords": ["malaysian", "asian", "egg", "fried rice", "goreng", "sardine", "general"],
    },
]

# ── Realistic Comments Pool ──────────────────────────────────────────────────
COMMENTS_POOL = [
    "Tried this recipe today, absolutely loved it!",
    "Sedap gila! The family finished everything in 10 minutes.",
    "Super easy to follow. Will definitely make this again next week.",
    "Great balance of flavors. The sauce and seasoning were spot on.",
    "Simple ingredients but incredible depth of flavor.",
    "Perfect recipe for dinner!",
    "One of my go-to recipes now, thank you for sharing.",
    "Kuah and texture dia pekat and sedap, very authentic taste.",
    "Kids loved this so much, 10/10!",
    "Bikin terliur tengok recipe, terus try buat tadi. Menjadi!",
    "Just made this! Smells heavenly in the kitchen right now.",
    "Followed the steps exactly, turned out restaurant quality.",
    "Crispy and flavorful. Best version I've tried.",
    "Bookmarked! Making this again for our weekend gathering.",
    "Very satisfying and comforting dish. Highly recommended!"
]


def parse_args():
    parser = argparse.ArgumentParser(
        description="Seed deterministic test users (testuser1..N) and their social activity."
    )
    parser.add_argument(
        "--users",
        type=int,
        default=10,
        help="Number of test users to seed (default: 10)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print the seed plan, change nothing.",
    )
    parser.add_argument(
        "--undo",
        action="store_true",
        help="Delete ONLY users matching ^testuser[0-9]+$ and their activity, and clean Neo4j.",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Random seed for deterministic activity generation (default: 42)",
    )
    parser.add_argument(
        "-y",
        "--yes",
        action="store_true",
        help="Skip confirmation prompt and proceed immediately.",
    )
    return parser.parse_args()


def select_biased_recipes(all_recipes: list, profile: dict, rng: random.Random) -> list:
    """Select 5-12 recipes biased toward user's cuisine taste."""
    keywords = [k.lower() for k in profile["cuisine_keywords"]]
    target_count = rng.randint(5, 12)

    preferred = []
    other = []

    for r in all_recipes:
        r_cuisine = (r.cuisine or "").lower()
        r_title = (r.title or "").lower()
        r_tags = [t.lower() for t in (r.tags or [])]

        matches = (
            any(k in r_cuisine for k in keywords)
            or any(k in r_title for k in keywords)
            or any(k in r_tags for k in keywords)
        )
        if matches:
            preferred.append(r)
        else:
            other.append(r)

    rng.shuffle(preferred)
    rng.shuffle(other)

    # 70% from preferred pool, 30% from general pool
    preferred_take = min(len(preferred), max(1, int(target_count * 0.7)))
    other_take = target_count - preferred_take

    selected = preferred[:preferred_take] + other[:other_take]
    # If still below target_count, fill with remaining
    if len(selected) < target_count:
        remaining = [r for r in all_recipes if r not in selected]
        selected.extend(remaining[: target_count - len(selected)])

    return selected[:target_count]


async def handle_undo(db, dry_run: bool):
    testuser_pattern = re.compile(r"^testuser[0-9]+$")

    result = await db.execute(select(User))
    all_users = result.scalars().all()
    target_users = [u for u in all_users if testuser_pattern.match(u.username)]

    print(f"\nFound {len(target_users)} users in PostgreSQL matching regex '^testuser[0-9]+$'.")
    if not target_users:
        print("No test users found to undo.")
        return

    print("Target accounts to remove:")
    for u in target_users:
        print(f"  - ID={u.id} Username='{u.username}' Email='{u.email}'")

    target_ids = [u.id for u in target_users]

    # Pre-count associated records
    saved_cnt = (
        await db.execute(
            select(func.count(SavedRecipe.id)).where(SavedRecipe.user_id.in_(target_ids))
        )
    ).scalar_one()

    comments_cnt = (
        await db.execute(
            select(func.count(Comment.id)).where(Comment.user_id.in_(target_ids))
        )
    ).scalar_one()

    likes_cnt = (
        await db.execute(
            select(func.count(PostLike.id)).where(PostLike.user_id.in_(target_ids))
        )
    ).scalar_one()

    follows_cnt = (
        await db.execute(
            select(func.count(Follow.id)).where(
                (Follow.follower_id.in_(target_ids)) | (Follow.following_id.in_(target_ids))
            )
        )
    ).scalar_one()

    profiles_cnt = (
        await db.execute(
            select(func.count(Profile.id)).where(Profile.user_id.in_(target_ids))
        )
    ).scalar_one()

    if dry_run:
        print("\n[DRY RUN] Would delete from PostgreSQL:")
        print(f"  - Users (users):                {len(target_users)}")
        print(f"  - Profiles (profiles):          {profiles_cnt}")
        print(f"  - Saved Recipes (saved_recipes): {saved_cnt}")
        print(f"  - Follows (follows):            {follows_cnt}")
        print(f"  - Comments (comments):          {comments_cnt}")
        print(f"  - Post Likes (post_likes):      {likes_cnt}")
        print("\n[DRY RUN] Would clean from Neo4j:")
        for u in target_users:
            print(f"  - DETACH DELETE (:User {{id: {u.id}, username: '{u.username}'}})")
        print("\n[DRY RUN] Completed. No changes made.")
        return

    # Real deletions
    print("\nExecuting deletions in PostgreSQL...")
    await db.execute(
        delete(Follow).where(
            (Follow.follower_id.in_(target_ids)) | (Follow.following_id.in_(target_ids))
        )
    )
    await db.execute(delete(Comment).where(Comment.user_id.in_(target_ids)))
    await db.execute(delete(PostLike).where(PostLike.user_id.in_(target_ids)))
    await db.execute(delete(SavedRecipe).where(SavedRecipe.user_id.in_(target_ids)))
    await db.execute(delete(Profile).where(Profile.user_id.in_(target_ids)))
    await db.execute(delete(User).where(User.id.in_(target_ids)))
    await db.commit()

    print("Cleaning Neo4j user nodes and relationships...")
    neo4j_deleted = 0
    for u in target_users:
        try:
            run_neo4j("MATCH (u:User {id: $id}) DETACH DELETE u", id=u.id)
            run_neo4j("MATCH (u:User {username: $username}) DETACH DELETE u", username=u.username)
            neo4j_deleted += 1
        except Exception as e:
            print(f"  Warning: Neo4j delete failed for {u.username}: {e}")

    print("\n" + "=" * 60)
    print("UNDO TOTALS PER TABLE:")
    print("=" * 60)
    print(f"  Users (users):                {len(target_users)} deleted")
    print(f"  Profiles (profiles):          {profiles_cnt} deleted")
    print(f"  Saved Recipes (saved_recipes): {saved_cnt} deleted")
    print(f"  Follows (follows):            {follows_cnt} deleted")
    print(f"  Comments (comments):          {comments_cnt} deleted")
    print(f"  Post Likes (post_likes):      {likes_cnt} deleted")
    print(f"  Neo4j User nodes:             {neo4j_deleted} cleaned")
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
        print("  Mode:     UNDO (Delete testuser1..N only)")
    else:
        print(f"  Mode:     SEED ({args.users} test users)")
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

        # Load available recipes and posts
        recipes_res = await db.execute(select(Recipe))
        all_recipes = recipes_res.scalars().all()
        if not all_recipes:
            print("Error: No recipes found in recipes table. Please populate recipes first.")
            sys.exit(1)

        posts_res = await db.execute(
            select(Post.id, Post.recipe_id, Recipe.title)
            .join(Recipe, Post.recipe_id == Recipe.id)
        )
        existing_posts = posts_res.all()  # list of (post_id, recipe_id, recipe_title)

        num_users = max(1, args.users)
        target_usernames = [f"testuser{i}" for i in range(1, num_users + 1)]

        # Fetch existing users
        existing_users_res = await db.execute(
            select(User).where(User.username.in_(target_usernames))
        )
        existing_users_map = {u.username: u for u in existing_users_res.scalars().all()}

        # Counters for summary
        stats = {
            "users_created": 0,
            "users_skipped": 0,
            "profiles_created": 0,
            "profiles_skipped": 0,
            "saves_created": 0,
            "saves_skipped": 0,
            "follows_created": 0,
            "follows_skipped": 0,
            "comments_created": 0,
            "comments_skipped": 0,
            "likes_created": 0,
            "likes_skipped": 0,
        }

        print(f"\nProcessing {num_users} test users (deterministic seed = {args.seed})...\n")

        # Step 1: Prepare users & profiles
        user_objects = {}  # username -> User ORM object
        for idx in range(1, num_users + 1):
            username = f"testuser{idx}"
            email = f"testuser{idx}@example.com"
            profile_template = USER_PROFILES[(idx - 1) % len(USER_PROFILES)]

            if username in existing_users_map:
                u = existing_users_map[username]
                user_objects[username] = u
                stats["users_skipped"] += 1
                stats["profiles_skipped"] += 1
                print(f"User '{username}' already exists (ID={u.id}). Skipping user creation.")
            else:
                u = User(
                    username=username,
                    email=email,
                    hashed_password=hash_password(username),
                    is_active=True,
                )
                if not args.dry_run:
                    db.add(u)
                    await db.flush()  # populate u.id
                    prof = Profile(
                        user_id=u.id,
                        bio=profile_template["bio"],
                        dietary_preferences=profile_template["dietary_preferences"],
                        frequently_used_ingredients=profile_template["frequently_used_ingredients"],
                        cooking_streak=profile_template["cooking_streak"],
                    )
                    db.add(prof)
                    await db.commit()
                    sync_user_to_neo4j(u.id, u.username)
                    user_objects[username] = u
                    stats["users_created"] += 1
                    stats["profiles_created"] += 1
                    print(f"Created User & Profile: '{username}' (ID={u.id}, taste='{profile_template['taste']}')")
                else:
                    # Dry-run placeholder with synthetic id
                    u.id = 1000 + idx
                    user_objects[username] = u
                    stats["users_created"] += 1
                    stats["profiles_created"] += 1
                    print(f"[DRY RUN] Would create User & Profile: '{username}' (taste='{profile_template['taste']}')")

        # Step 2: Seed Activity per user
        for idx in range(1, num_users + 1):
            username = f"testuser{idx}"
            u = user_objects[username]
            profile_template = USER_PROFILES[(idx - 1) % len(USER_PROFILES)]
            # Deterministic RNG per user based on global seed
            user_rng = random.Random(args.seed + idx * 100)

            print(f"\n--- Activity for {username} ({profile_template['taste']}) ---")

            # A. Saves (5-12 recipes biased toward cuisine taste)
            chosen_recipes = select_biased_recipes(all_recipes, profile_template, user_rng)
            user_saved_recipes = []

            # Check existing saves in DB
            existing_saved_ids = set()
            if not args.dry_run and u.id < 1000:
                s_res = await db.execute(
                    select(SavedRecipe.recipe_id).where(SavedRecipe.user_id == u.id)
                )
                existing_saved_ids = set(s_res.scalars().all())

            for r in chosen_recipes:
                if r.id in existing_saved_ids:
                    stats["saves_skipped"] += 1
                    user_saved_recipes.append(r)
                    continue

                if args.dry_run:
                    stats["saves_created"] += 1
                    user_saved_recipes.append(r)
                else:
                    try:
                        db.add(SavedRecipe(user_id=u.id, recipe_id=r.id))
                        await db.commit()
                        sync_save_to_neo4j(u.id, r.title, saved=True)
                        stats["saves_created"] += 1
                        user_saved_recipes.append(r)
                    except Exception as e:
                        await db.rollback()
                        stats["saves_skipped"] += 1

            saved_titles_preview = ", ".join([f"'{r.title}'" for r in user_saved_recipes[:3]])
            more_str = f" and {len(user_saved_recipes) - 3} more" if len(user_saved_recipes) > 3 else ""
            dry_str = "[DRY RUN] Would save" if args.dry_run else "Saved"
            print(f"  {dry_str} {len(user_saved_recipes)} recipes: {saved_titles_preview}{more_str}")

            # B. Follows (2-5 other test users, real users NOT touched)
            other_usernames = [f"testuser{j}" for j in range(1, num_users + 1) if j != idx]
            num_follows = user_rng.randint(2, min(5, len(other_usernames)))
            followed_usernames = user_rng.sample(other_usernames, num_follows)

            existing_following_ids = set()
            if not args.dry_run and u.id < 1000:
                f_res = await db.execute(
                    select(Follow.following_id).where(Follow.follower_id == u.id)
                )
                existing_following_ids = set(f_res.scalars().all())

            for target_name in followed_usernames:
                target_u = user_objects[target_name]
                if target_u.id in existing_following_ids:
                    stats["follows_skipped"] += 1
                    continue

                if args.dry_run:
                    stats["follows_created"] += 1
                else:
                    try:
                        db.add(Follow(follower_id=u.id, following_id=target_u.id))
                        await db.commit()
                        sync_follow_to_neo4j(u.id, target_u.id, following=True)
                        stats["follows_created"] += 1
                    except Exception as e:
                        await db.rollback()
                        stats["follows_skipped"] += 1

            dry_str = "[DRY RUN] Would follow" if args.dry_run else "Follows"
            print(f"  {dry_str} {len(followed_usernames)} test users: {', '.join(followed_usernames)}")

            # C. Comments (1-3 comments on recipes they saved)
            if user_saved_recipes:
                num_comments = user_rng.randint(1, min(3, len(user_saved_recipes)))
                comment_recipes = user_rng.sample(user_saved_recipes, num_comments)

                existing_comment_pairs = set()
                if not args.dry_run and u.id < 1000:
                    c_res = await db.execute(
                        select(Comment.recipe_id, Comment.content).where(Comment.user_id == u.id)
                    )
                    existing_comment_pairs = set(c_res.all())

                for r in comment_recipes:
                    comment_text = user_rng.choice(COMMENTS_POOL)
                    if (r.id, comment_text) in existing_comment_pairs:
                        stats["comments_skipped"] += 1
                        continue

                    if args.dry_run:
                        stats["comments_created"] += 1
                        print(f"    - [DRY RUN Comment] on '{r.title}': \"{comment_text}\"")
                    else:
                        try:
                            db.add(Comment(user_id=u.id, recipe_id=r.id, content=comment_text))
                            await db.commit()
                            stats["comments_created"] += 1
                            print(f"    - Commented on '{r.title}': \"{comment_text}\"")
                        except Exception as e:
                            await db.rollback()
                            stats["comments_skipped"] += 1

            # D. Likes (2-6 existing posts)
            if existing_posts:
                num_likes = user_rng.randint(2, min(6, len(existing_posts)))
                liked_posts = user_rng.sample(existing_posts, num_likes)

                existing_liked_post_ids = set()
                if not args.dry_run and u.id < 1000:
                    l_res = await db.execute(
                        select(PostLike.post_id).where(PostLike.user_id == u.id)
                    )
                    existing_liked_post_ids = set(l_res.scalars().all())

                for post_id, r_id, r_title in liked_posts:
                    if post_id in existing_liked_post_ids:
                        stats["likes_skipped"] += 1
                        continue

                    if args.dry_run:
                        stats["likes_created"] += 1
                        print(f"    - [DRY RUN Like] Post #{post_id} ('{r_title}')")
                    else:
                        try:
                            db.add(PostLike(user_id=u.id, post_id=post_id))
                            await db.commit()
                            sync_like_to_neo4j(u.id, r_title, liked=True)
                            stats["likes_created"] += 1
                            print(f"    - Liked Post #{post_id} ('{r_title}')")
                        except Exception as e:
                            await db.rollback()
                            stats["likes_skipped"] += 1

        # Final Totals per table
        print("\n" + "=" * 60)
        mode_str = "SEED TOTALS PER TABLE (DRY RUN - TOUCHED NOTHING)" if args.dry_run else "SEED TOTALS PER TABLE"
        print(mode_str)
        print("=" * 60)
        verb_created = "would be created" if args.dry_run else "created"
        verb_skipped = "existing" if args.dry_run else "skipped"
        print(f"  Users (users):                {stats['users_created']} {verb_created}, {stats['users_skipped']} {verb_skipped}")
        print(f"  Profiles (profiles):          {stats['profiles_created']} {verb_created}, {stats['profiles_skipped']} {verb_skipped}")
        print(f"  Saved Recipes (saved_recipes): {stats['saves_created']} {verb_created}, {stats['saves_skipped']} {verb_skipped}")
        print(f"  Follows (follows):            {stats['follows_created']} {verb_created}, {stats['follows_skipped']} {verb_skipped}")
        print(f"  Comments (comments):          {stats['comments_created']} {verb_created}, {stats['comments_skipped']} {verb_skipped}")
        print(f"  Post Likes (post_likes):      {stats['likes_created']} {verb_created}, {stats['likes_skipped']} {verb_skipped}")
        print("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
