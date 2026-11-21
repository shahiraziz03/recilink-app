"""
Ingredient normalisation pipeline (Malay + English social-media recipe text).

Turns raw ingredient strings scraped from creators' posts, e.g.
    "setengah kotak santan sambung masak ha dah siap kita"
    "2 sudu santan Sekarang beli masa 11.11 utk dapat best deal!"
into one canonical ingredient:  "coconut milk"

Four stages, each a small pure function so it can be explained and tested:
    1. strip_quantities  - remove numbers, fractions and units (Malay + English)
    2. cut_chatter       - cut off cooking instructions / ads after the ingredient
    3. lookup            - longest known phrase wins (Malay dictionary + English vocabulary)
    4. fuzzy_match       - typo tolerance (difflib ratio >= FUZZY_CUTOFF), else flag for review

Usage (from backend/):
    python scripts/normalize_ingredients.py            # dry run: stats + sample, writes mapping JSON
    python scripts/normalize_ingredients.py --apply    # also writes (:Ingredient)-[:NORMALIZES_TO]->(:CanonicalIngredient)

Raw Ingredient nodes are never modified or deleted.
"""
import sys
import json
import random
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services.ingredient_normalizer import (  # noqa: E402
    MALAY, build_vocabulary, normalize, strip_quantities, cut_chatter,
)


def load_rows() -> list[dict]:
    from app.db.neo4j import driver
    with driver.session() as s:
        return [dict(r) for r in s.run(
            "MATCH (i:Ingredient) OPTIONAL MATCH (r:Recipe)-[:CONTAINS]->(i) "
            "RETURN i.name AS name, count(r) AS n")]


def main():
    apply = "--apply" in sys.argv
    rows = load_rows()
    vocab = build_vocabulary(rows)

    mapping, methods = {}, Counter()
    for r in rows:
        canon, how = normalize(r["name"], vocab)
        mapping[r["name"]] = {"canonical": canon, "method": how, "recipes": r["n"]}
        methods[how] += 1

    canon_counts = Counter()
    for m in mapping.values():
        if m["canonical"]:
            canon_counts[m["canonical"]] += m["recipes"]

    raw_single = sum(1 for r in rows if r["n"] == 1)
    canon_single = sum(1 for c in canon_counts.values() if c == 1)
    print(f"raw ingredients        : {len(rows)}")
    print(f"canonical ingredients  : {len(canon_counts)}")
    print(f"used in only 1 recipe  : {raw_single} ({raw_single/len(rows):.0%}) -> "
          f"{canon_single} ({canon_single/max(len(canon_counts),1):.0%})")
    print(f"decided by stage       : {dict(methods)}")

    random.seed(7)
    print("\n--- sample (raw -> canonical  [stage]) ---")
    for name in random.sample(list(mapping), 30):
        m = mapping[name]
        print(f"{name[:60]:<60} -> {m['canonical'] or '??'}  [{m['method']}]")

    out = Path(__file__).parent / "ingredient_mapping.json"
    out.write_text(json.dumps(mapping, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\nfull mapping written to {out}")

    if not apply:
        print("dry run: Neo4j not modified (pass --apply to write NORMALIZES_TO edges)")
        return

    from app.db.neo4j import driver
    pairs = [{"raw": k, "canon": v["canonical"]} for k, v in mapping.items() if v["canonical"]]
    # aliases = short cleaned spellings (after stages 1-2) per canonical, e.g. coconut milk: santan
    aliases: dict[str, set] = {}
    for k, v in mapping.items():
        cleaned = cut_chatter(strip_quantities(k))
        if v["canonical"] and cleaned and len(cleaned.split()) <= 3:
            aliases.setdefault(v["canonical"], set()).add(cleaned)
    with driver.session() as s:
        s.run("CREATE CONSTRAINT canonical_name IF NOT EXISTS "
              "FOR (c:CanonicalIngredient) REQUIRE c.name IS UNIQUE").consume()
        # re-runs replace the previous mapping (only touches what this script created)
        s.run("MATCH (:Ingredient)-[x:NORMALIZES_TO]->(:CanonicalIngredient) DELETE x").consume()
        s.run("MATCH (c:CanonicalIngredient) DETACH DELETE c").consume()
        for i in range(0, len(pairs), 500):
            s.run("""UNWIND $pairs AS p
                     MATCH (i:Ingredient {name: p.raw})
                     MERGE (c:CanonicalIngredient {name: p.canon})
                     MERGE (i)-[:NORMALIZES_TO]->(c)""", pairs=pairs[i:i + 500]).consume()
        alias_rows = [{"canon": c, "aliases": sorted(al)} for c, al in aliases.items()]
        s.run("""UNWIND $rows AS r MATCH (c:CanonicalIngredient {name: r.canon})
                 SET c.aliases = r.aliases""", rows=alias_rows).consume()
    print(f"applied: {len(pairs)} NORMALIZES_TO edges, aliases on {len(alias_rows)} ingredients")

    # Rebuild "used together" links between canonical ingredients.
    # frequency = number of recipes that contain both. Stored in both directions.
    with driver.session() as s:
        s.run("MATCH (:CanonicalIngredient)-[x:CO_OCCURS]->(:CanonicalIngredient) DELETE x").consume()
        s.run("""MATCH (r:Recipe)-[:CONTAINS]->(:Ingredient)-[:NORMALIZES_TO]->(c:CanonicalIngredient)
                 WITH c, count(DISTINCT r) AS n SET c.recipe_count = n""").consume()
        res = s.run("""MATCH (r:Recipe)-[:CONTAINS]->(:Ingredient)-[:NORMALIZES_TO]->(c:CanonicalIngredient)
                       WITH r, collect(DISTINCT c) AS cs
                       UNWIND cs AS a UNWIND cs AS b
                       WITH a, b WHERE a.name < b.name
                       WITH a, b, count(*) AS f
                       MERGE (a)-[x:CO_OCCURS]->(b) SET x.frequency = f
                       MERGE (b)-[y:CO_OCCURS]->(a) SET y.frequency = f
                       RETURN count(*) AS pairs""").single()
    print(f"rebuilt: {res['pairs']} CO_OCCURS ingredient pairs")


if __name__ == "__main__":
    main()
