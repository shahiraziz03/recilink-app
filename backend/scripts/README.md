# Scripts Overview

- `reset_all.py` — drops and recreates all tables (dev only, never run in production)
- `backfill_neo4j_social.py` — syncs existing PostgreSQL data into Neo4j (run once after deploy)
- `seed_jeremy.py` — seeds test user behavior for algorithm evaluation
- `sync_neo4j.py` — manual Neo4j sync utility
- `undo_jeremy.py` — reverses Jeremy test user seed and resets recipe ownership
- `clean_orphans.py` — cleans up orphaned user recipes across PostgreSQL and Neo4j
- `clean_data.py` — one approved list of data fixes (names, tags, cuisines, seeded accounts); dry run by default, with backup, undo and check
- `seed_dataset_posts.py` — makes testuser11 to testuser20 and gives the first dataset a post; dry run by default, with undo
- `add_recipes.py` — real cuisines for the "Asian" recipes and the 25 recipes of `new_recipes.json`; dry run by default, with a preview page, backup and undo
- `copy_to_online.py` — copies the database of this computer to an empty Supabase one; dry run by default, asks for passwords and never shows them
- `check_algorithms.py` — calculates every recommendation by hand and compares it with the app (read-only)
- `evaluate_recommenders.py` — compares the recommendation methods offline, and how different the feeds of two people are (read-only)
- `normalize_ingredients.py` — maps raw Malay/English ingredient text to canonical ingredients (see below)

## Ingredient normalisation

Scraped recipe ingredients are free text such as `"setengah kotak santan sambung masak ha dah siap kita"`.
`normalize_ingredients.py` maps each raw `Ingredient` node to a clean `CanonicalIngredient`
(`"coconut milk"`) in four stages. The rules live in `app/services/ingredient_normalizer.py`,
shared with the live API.

1. **Strip quantities**: numbers, fractions and units in both languages (`cawan`, `sudu`, `kotak`, `tbsp`, `g`).
2. **Cut chatter**: drop everything after words like `dan`, `lepas`, `kemudian`, `utk` (instructions, ads).
3. **Look up**: the longest known phrase wins. Malay dictionary keys may match anywhere (Malay puts the
   main noun first: *ayam peha*). English vocabulary terms must end the text (English puts it last:
   *rice vinegar* is a vinegar).
4. **Fuzzy match**: typos at ≥ 85% similarity, only if ≥ 4 letters, same first letter and, for
   multi-word names, a similar last word (stops *coconut oil → coconut milk*). Otherwise the cleaned
   text is kept (≤ 3 words) or flagged `review`.

```bash
cd backend
python scripts/normalize_ingredients.py           # dry run: stats + sample, writes scripts/ingredient_mapping.json
python scripts/normalize_ingredients.py --apply   # writes to Neo4j
```

`--apply` replaces any previous mapping and writes:
- `(:Ingredient)-[:NORMALIZES_TO]->(:CanonicalIngredient {name, aliases, recipe_count})`
- `(:CanonicalIngredient)-[:CO_OCCURS {frequency}]->(:CanonicalIngredient)`, both directions,
  frequency = recipes containing both

Only needed for a database with scraped recipes. In a database where it never ran, the recipes already
have one clean name per ingredient (the web form), and a whole line posted from the phone is linked to its
clean name when it is saved.

Raw `Ingredient` nodes are never modified. Re-run `--apply` after importing a batch of recipes so the
graph features (popular ingredients, co-occurrence, grocery suggestions) include them. Pantry matching
normalises unseen ingredients on the fly, so it works without a re-run.

Results on 21 Nov 2026 (556 recipes): 2,937 raw → 650 canonical ingredients; single-recipe
ingredients 75% → 52%; 10,840 co-occurring pairs; 53 entries flagged for review. Accuracy has
not been measured yet (planned: hand-label 50 random mappings).
