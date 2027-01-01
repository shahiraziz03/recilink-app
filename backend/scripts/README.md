# Scripts Overview

- `reset_all.py` — drops and recreates all tables (dev only, never run in production)
- `backfill_neo4j_social.py` — syncs existing PostgreSQL data into Neo4j (run once after deploy)
- `seed_jeremy.py` — seeds test user behavior for algorithm evaluation
- `sync_neo4j.py` — manual Neo4j sync utility
- `undo_jeremy.py` — reverses Jeremy test user seed and resets recipe ownership
- `clean_orphans.py` — cleans up orphaned user recipes across PostgreSQL and Neo4j
- `clean_data.py` — one approved list of data fixes (names, tags, cuisines, seeded accounts); dry run by default, with backup, undo and check
- `seed_dataset_posts.py` — makes testuser11 to testuser20 and gives the first dataset a post; dry run by default, with undo
- `check_algorithms.py` — calculates every recommendation by hand and compares it with the app (read-only)
- `evaluate_recommenders.py` — compares the recommendation methods offline, and how different the feeds of two people are (read-only)
