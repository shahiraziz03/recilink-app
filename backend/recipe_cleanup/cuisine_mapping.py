"""
Cuisine clean-up: collapse 22 inconsistent cuisine labels into a small set of
groups, and fix recipes whose label is clearly wrong.

Dry run by default (prints the plan, changes nothing):
    cd backend
    python -m recipe_cleanup.cuisine_mapping
Write to Postgres:            python -m recipe_cleanup.cuisine_mapping --apply
Also update Neo4j Recipe nodes: python -m recipe_cleanup.cuisine_mapping --apply --neo4j
"""
import asyncio
import sys
from collections import Counter

from sqlalchemy import select

from app.db.session import SessionLocal, engine
from app.models import user as _user, social as _social, post as _post  # noqa: F401  (register mappers)
from app.models.recipe import Recipe

GROUPS = ["Malaysian", "Chinese", "Indian", "Thai", "Indonesian",
          "Japanese & Korean", "Western", "Middle Eastern", "Vietnamese"]

# 1) Old label -> group
LABEL_MAP = {
    "Malaysian": "Malaysian",
    "Malaysian-fusion": "Malaysian",
    "Malaysian-Indian": "Malaysian",      # samosa from frozen paratha
    "Malaysian/Thai": "Malaysian",        # Laksa Siam, a northern Malaysian dish
    "Chinese": "Chinese",
    "Chinese-Malaysian": "Chinese",
    "Indian": "Indian",
    "Thai": "Thai",
    "Thai-inspired": "Thai",
    "Indonesian": "Indonesian",
    "Indonesian/Padang": "Indonesian",
    "Japanese": "Japanese & Korean",
    "Korean": "Japanese & Korean",
    "Western": "Western",
    "Western-inspired": "Western",
    "Western-fusion": "Western",
    "American": "Western",
    "Italian": "Western",
    "Fusion": "Western",
    "Middle Eastern": "Middle Eastern",
    # "Asian" and "General" have no sensible default: every recipe is set below
}

# 2) Per-recipe fixes, applied after LABEL_MAP. id: (new group, reason)
OVERRIDES = {
    # "Asian" (AP1 seed data)
    11: ("Thai", "Pad Thai"), 12: ("Thai", "Tom Yum Goong"), 16: ("Thai", "Green Curry"),
    54: ("Thai", "Tom Kha Gai"), 13: ("Chinese", "Hainanese Chicken Rice"),
    17: ("Chinese", "Har Gow"), 14: ("Japanese & Korean", "Bulgogi"),
    15: ("Japanese & Korean", "Miso Ramen"), 18: ("Japanese & Korean", "Bibimbap"),
    49: ("Japanese & Korean", "Sushi"), 52: ("Indonesian", "Gado Gado"),
    43: ("Vietnamese", "Pho"),
    # "General" (AP1 seed data)
    33: ("Indian", "Tikka Masala"), 48: ("Indian", "Vegetable Curry"),
    35: ("Chinese", "Vegetable Stir Fry"), 44: ("Middle Eastern", "Shakshuka"),
    55: ("Middle Eastern", "Beef Kebab"),
    34: ("Western", "Tacos"), 36: ("Western", "French Onion Soup"), 37: ("Western", "Eggs Benedict"),
    38: ("Western", "Omelette"), 39: ("Western", "Grilled Salmon"), 40: ("Western", "Caesar Wrap"),
    42: ("Western", "Lava Cake"), 45: ("Western", "Beef Stew"), 53: ("Western", "Quesadilla"),
    56: ("Western", "Pumpkin Soup"), 57: ("Western", "Banana Bread"),
    # Labelled Malaysian, but not
    286: ("Chinese", "Mapo Tofu"), 231: ("Chinese", "Cantonese fried noodles"),
    272: ("Chinese", "wontons"), 238: ("Chinese", "dim sum"), 172: ("Chinese", "mock shark fin soup"),
    531: ("Chinese", "sweet and sour"), 513: ("Chinese", "sweet and sour"), 356: ("Chinese", "egg tarts"),
    372: ("Japanese & Korean", "Gyudon"), 205: ("Japanese & Korean", "Tteokbokki"),
    474: ("Japanese & Korean", "gochujang"),
    366: ("Thai", "Tom Kha Gai"), 382: ("Thai", "Phad Phet"), 176: ("Thai", "Kaeng Som"),
    166: ("Thai", "Thai-style noodle salad"),
    208: ("Middle Eastern", "Nasi Kabsa"),
    401: ("Western", "Big Mac spring rolls"), 473: ("Western", "Big Mac tortilla"),
    259: ("Western", "lasagna"), 445: ("Western", "burnt cheesecake"), 340: ("Western", "cookie"),
    404: ("Western", "nuggets"), 469: ("Western", "chicken sandwich"), 387: ("Western", "sausage fries"),
    480: ("Western", "mushroom soup"), 415: ("Western", "bread pudding"), 184: ("Western", "bread pudding"),
    462: ("Western", "chicken chop"), 430: ("Western", "chicken chop"),
    # Labelled Western/Italian/Fusion/Thai/Indian/Chinese, but local
    519: ("Malaysian", "Kuey Teow Goreng"), 518: ("Malaysian", "Mee Goreng Basah"),
    421: ("Malaysian", "Mee Kari"), 556: ("Malaysian", "Kek Batik"), 320: ("Malaysian", "Kek Batik"),
    437: ("Malaysian", "Kek Batik"), 375: ("Malaysian", "kopitiam polo bun"),
    237: ("Malaysian", "kaya toast"), 546: ("Malaysian", "Kacang Pool Johor"),
    436: ("Malaysian", "Makaroni Goreng"), 535: ("Malaysian", "Siakap buttermilk"),
    148: ("Malaysian", "Pasta Cili Kering"), 164: ("Malaysian", "seafood shell out"),
    507: ("Malaysian", "Ayam Paprik"), 500: ("Malaysian", "Ayam Paprik"),
    558: ("Malaysian", "sambal hijau"), 549: ("Malaysian", "Ayam Masak Kurma"),
    177: ("Malaysian", "Ayam Masak Kurma"), 484: ("Malaysian", "Char Kuey Teow"),
    486: ("Malaysian", "Char Kuey Teow"),
    # Other wrong labels
    379: ("Japanese & Korean", "Tamago sandwich"), 409: ("Japanese & Korean", "Korean popcorn chicken"),
    511: ("Western", "overnight oats"), 523: ("Western", "chicken tenders"),
    536: ("Western", "crab rangoon"),
}


def target(rid: int, label: str | None) -> str | None:
    if rid in OVERRIDES:
        return OVERRIDES[rid][0]
    return LABEL_MAP.get((label or "").strip())


async def main(apply: bool, neo4j: bool):
    engine.echo = False
    async with SessionLocal() as s:
        recipes = (await s.scalars(select(Recipe))).all()
        changes, unmapped = [], []
        for r in recipes:
            new = target(r.id, r.cuisine)
            if new is None:
                unmapped.append((r.id, r.cuisine, r.title))
            elif new != r.cuisine:
                changes.append((r, r.cuisine, new))

        before = Counter(r.cuisine for r in recipes)
        after = Counter(target(r.id, r.cuisine) or r.cuisine for r in recipes)
        print(f"{len(recipes)} recipes, {len(changes)} to change, {len(unmapped)} unmapped")
        print(f"labels before: {len(before)}  after: {len(after)}")
        for g, n in after.most_common():
            print(f"  {g:<20}{n:>4}")
        print("\nPer-recipe fixes (beyond renaming a label):")
        for r, old, new in changes:
            if r.id in OVERRIDES:
                print(f"  {r.id:>4}  {old:<18} -> {new:<18} {r.title[:60]}")
        for u in unmapped:
            print("  UNMAPPED", u)

        if unmapped:
            print("\nNot applying: fix unmapped recipes first.")
            return
        if not apply:
            print("\nDry run. Nothing changed. Add --apply to write.")
            return
        pairs = [(r.title, new) for r, _, new in changes]  # read before commit expires them
        for r, _, new in changes:
            r.cuisine = new
        await s.commit()
        print(f"\nPostgres: updated {len(changes)} recipes.")

    if neo4j:
        sync_neo4j(pairs)


def sync_neo4j(pairs: list[tuple[str, str]]):
    """Set cuisine on Recipe nodes. Their name is the recipe title; compare case-insensitively."""
    from app.db.neo4j import driver, normalize_title  # imported only when asked (shared database)
    rows = [{"name": normalize_title(t), "cuisine": c} for t, c in pairs]
    with driver.session() as ns:
        res = ns.run("""
                UNWIND $rows AS x
                MATCH (n:Recipe) WHERE toLower(trim(n.name)) = x.name
                SET n.cuisine = x.cuisine
                RETURN count(n) AS n
            """, rows=rows).single()
        print(f"Neo4j: updated {res['n']} Recipe nodes.")


if __name__ == "__main__":
    asyncio.run(main("--apply" in sys.argv, "--neo4j" in sys.argv))
