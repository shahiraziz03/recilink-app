"""
Round 3 data cleaning: one list of approved changes to the recipes and the
seeded test accounts.

Run from the backend folder:
  python scripts/clean_data.py                  dry run: shows every change, writes nothing
  python scripts/clean_data.py --apply CODE     make the changes the dry run with this code showed
  python scripts/clean_data.py --check          compare PostgreSQL and Neo4j, writes nothing
  python scripts/clean_data.py --undo FILE               dry run of putting the old values back
  python scripts/clean_data.py --undo FILE --apply CODE  put them back
Add --save FILE to also write the output to a text file.

How it stays safe:
  - The dry run uses a READ ONLY transaction.
  - Every change first looks at the value that is there now. If it is not the
    expected one, that change is skipped and listed.
  - CODE belongs to one exact list of changes. If the data changed after the
    dry run, the code no longer fits and nothing is written.
  - The old values are saved to a file before anything is written.
  - PostgreSQL changes and the Neo4j jobs are one transaction: all or nothing.
"""

import argparse
import asyncio
import hashlib
import json
import os
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
os.chdir(BACKEND_DIR)  # .env is read from here
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import DateTime, delete, func, insert, select, text, update  # noqa: E402

from app.core.dietary import violations  # noqa: E402
from app.core.ingredient_names import ingredient_name, ingredient_names, with_names  # noqa: E402
from app.db.graph import GraphUnavailable, read_graph  # noqa: E402
from app.db.graph_sync import add_job, run_jobs  # noqa: E402
from app.db.neo4j import close_driver, normalize_title  # noqa: E402
from app.db.session import SessionLocal, engine  # noqa: E402
from app.models.graph_job import GraphJob  # noqa: E402
from app.models.post import Post  # noqa: E402
from app.models.recipe import Recipe  # noqa: E402
from app.models.social import Comment, PostLike, SavedRecipe  # noqa: E402
from app.models.user import Profile, User  # noqa: E402

BACKUP_DIR = Path.home() / "recilink-backups"  # outside the repo
TABLES = {m.__tablename__: m.__table__
          for m in (Recipe, Post, Profile, SavedRecipe, PostLike, Comment)}
INSERT_ORDER = ["recipes", "posts", "saved_recipes", "post_likes", "comments"]

# ── The approved list ───────────────────────────────────────────────────────

# recipe id: exact title. Its posts go too. Skipped if anybody saved, liked or commented.
TEST_RECIPES = {152: "test telur dadar bawang"}

# comment id: (username, recipe id, first words)
COMMENTS = {
    # "test" comments
    5: ("shahir03", 62, "test"), 6: ("shahir03", 62, "test2"), 25: ("checkuser1", 148, "test"),
    # seeded comments that do not fit the account's diet or the dish
    13: ("testuser4", 2, "Perfect recipe"), 15: ("testuser6", 146, "Kuah and texture"),
    20: ("testuser8", 10, "Great balance"), 22: ("testuser9", 3, "Super easy"),
    23: ("testuser9", 29, "Just made this"),
}

# username: (diet now, new diet)
DIETS = {
    "testuser6": (["vegetarian"], []),
    "testuser8": (["halal", "vegetarian"], ["halal"]),
}

# Saves and likes that break the account's own diet. id: (username, recipe id)
SAVES = {
    26: ("testuser1", 15), 34: ("testuser1", 36), 55: ("testuser4", 47), 56: ("testuser4", 128),
    58: ("testuser4", 53), 60: ("testuser4", 19), 61: ("testuser4", 34), 62: ("testuser4", 45),
    63: ("testuser4", 2), 73: ("testuser5", 47), 101: ("testuser8", 37), 107: ("testuser9", 29),
    112: ("testuser9", 3),
}
LIKES = {
    22: ("testuser4", 61), 23: ("testuser4", 62), 24: ("testuser4", 58), 62: ("testuser4", 95),
    70: ("testuser4", 97), 92: ("testuser4", 108), 118: ("testuser4", 132), 125: ("testuser4", 135),
    146: ("testuser4", 144), 177: ("testuser4", 80), 192: ("checkuser1", 150),
}

# post id: (recipe id, owner now, new owner)
MOVE_POSTS = {37: (128, "testuser4", "testuser2"), 56: (90, "testuser4", "testuser2")}

REMOVE_TAGS = {3: "halal", 35: "vegetarian", 108: "vegetarian"}
ADD_TAGS = {60: "chicken", 62: "chicken", 61: "beef",
            77: "seafood", 80: "seafood", 82: "seafood", 97: "seafood",
            113: "seafood", 118: "seafood", 137: "seafood"}

# "General" is not a cuisine. The tag "general" is removed as well.
CUISINES = {
    "Indian": [33, 48], "Asian": [35], "Middle Eastern": [44, 55],
    "Western": [34, 36, 38, 39, 42, 45, 53, 56], "American": [37, 40, 57],
}

# recipe id: {name now: right name}
WRONG_INGREDIENTS = {
    111: {"marshmallow": "halal marshmallow"},
    132: {"marshmallow": "halal marshmallow"},
    122: {"roselle syrup": "rose syrup"},
}
# recipe id: (text now, new text) in the steps
STEP_TEXT = {122: ("rose/roselle syrup", "rose syrup")}


# ── Plan ────────────────────────────────────────────────────────────────────

class Plan:
    def __init__(self):
        self.updates = {}   # (table, id): {column: [old, new]}
        self.deletes = []   # (table, row)
        self.jobs = []      # (kind, a_id, b_id, title)
        self.lines = defaultdict(list)  # section: what to print
        self.skipped = []

    def set(self, table, row, column, new):
        """Change one column. Returns False if it already has that value."""
        columns = self.updates.setdefault((table, row["id"]), {})
        old = columns[column][0] if column in columns else row[column]
        if new == row[column]:
            return False
        row[column] = new  # later steps see the new value
        columns[column] = [old, new]
        return True

    def drop(self, table, row):
        self.deletes.append((table, row))

    def job(self, kind, a_id, b_id=None, title=None):
        if (kind, a_id, b_id, title) not in self.jobs:
            self.jobs.append((kind, a_id, b_id, title))

    def finish(self):
        self.updates = {k: v for k, v in self.updates.items() if v}
        content = json.dumps(
            [sorted((t, i, c) for (t, i), c in self.updates.items()),
             [(t, r["id"]) for t, r in self.deletes], self.jobs],
            sort_keys=True, default=str)
        self.code = hashlib.sha256(content.encode()).hexdigest()[:8]

    @property
    def empty(self):
        return not (self.updates or self.deletes)


async def load(db, lock=False):
    rows = {}
    for name, table in TABLES.items():
        query = select(table).order_by(table.c.id)
        if lock:
            query = query.with_for_update()
        rows[name] = {r["id"]: dict(r) for r in (await db.execute(query)).mappings()}
    users = {u.id: u.username for u in await db.execute(select(User.id, User.username))}
    return rows, users


def make_plan(rows, users) -> Plan:
    plan = Plan()
    recipes, posts = rows["recipes"], rows["posts"]
    ids = {name: i for i, name in users.items()}

    def title(recipe_id):
        return recipes[recipe_id]["title"] if recipe_id in recipes else "?"

    def skip(what, why):
        plan.skipped.append(f"{what}: {why}")

    # 1. Test recipe and its post
    for rid, name in TEST_RECIPES.items():
        recipe = recipes.get(rid)
        if recipe is None or recipe["title"] != name:
            skip(f"delete recipe {rid}", "not there" if recipe is None else f"title is {recipe['title']!r}")
            continue
        its_posts = [p for p in posts.values() if p["recipe_id"] == rid]
        its_ids = {p["id"] for p in its_posts}
        used = (sum(s["recipe_id"] == rid for s in rows["saved_recipes"].values())
                + sum(c["recipe_id"] == rid for c in rows["comments"].values())
                + sum(x["post_id"] in its_ids for x in rows["post_likes"].values()))
        if used:
            skip(f"delete recipe {rid} {name!r}", f"it has {used} saves, likes or comments now")
            continue
        for p in its_posts:
            plan.drop("posts", p)
            plan.lines["1. Delete the test recipe"].append(f"post {p['id']} by {users[p['posted_by_id']]}: {p['caption']!r}")
        plan.drop("recipes", recipe)
        plan.job("recipe_deleted", rid, title=name)
        plan.lines["1. Delete the test recipe"].append(f"recipe {rid} {name!r}")

    # 2. Comments
    for cid, (who, rid, words) in COMMENTS.items():
        c = rows["comments"].get(cid)
        if c is None or users.get(c["user_id"]) != who or c["recipe_id"] != rid or not c["content"].startswith(words):
            skip(f"delete comment {cid}", "not there" if c is None else "it is a different comment")
            continue
        plan.drop("comments", c)
        plan.lines["2. Delete comments"].append(f"comment {cid} by {who} on {title(rid)}: {c['content']!r}")

    # 3. Diets of test accounts
    for who, (now, new) in DIETS.items():
        profile = next((p for p in rows["profiles"].values() if p["user_id"] == ids.get(who)), None)
        old = profile and profile["dietary_preferences"]
        if not isinstance(old, list) or sorted(old) != sorted(now):
            skip(f"diet of {who}", f"it is {old} now")
            continue
        plan.set("profiles", profile, "dietary_preferences", new)
        plan.lines["3. Diet of test accounts"].append(f"{who}: {old} -> {new}")

    # 4. Saves and likes that break the account's own diet
    for sid, (who, rid) in SAVES.items():
        s = rows["saved_recipes"].get(sid)
        if s is None or users.get(s["user_id"]) != who or s["recipe_id"] != rid:
            skip(f"remove save {sid}", "not there" if s is None else "it is a different save")
            continue
        plan.drop("saved_recipes", s)
        plan.job("save", s["user_id"], rid)
        plan.lines["4. Remove saves of test accounts"].append(f"save {sid}: {who}, {title(rid)}")
    for lid, (who, rid) in LIKES.items():
        like = rows["post_likes"].get(lid)
        post = like and posts.get(like["post_id"])
        if not post or users.get(like["user_id"]) != who or post["recipe_id"] != rid:
            skip(f"remove like {lid}", "not there" if like is None else "it is a different like")
            continue
        plan.drop("post_likes", like)
        plan.job("like", like["user_id"], rid)
        plan.lines["5. Remove likes of test accounts"].append(f"like {lid}: {who}, {title(rid)}")

    # 5. Posts that move to another test account
    for pid, (rid, now, new) in MOVE_POSTS.items():
        post = posts.get(pid)
        if post is None or post["recipe_id"] != rid or users.get(post["posted_by_id"]) != now or new not in ids:
            skip(f"move post {pid}", "not there" if post is None else "it is a different post or owner")
            continue
        plan.set("posts", post, "posted_by_id", ids[new])
        plan.lines["6. Move posts to another test account"].append(f"post {pid} {title(rid)}: {now} -> {new}")

    # 6. Recipes: tags, cuisine, wrong names, then one name per ingredient
    dropped = {row["id"] for table, row in plan.deletes if table == "recipes"}
    new_cuisine = {rid: cuisine for cuisine, rids in CUISINES.items() for rid in rids}
    for rid in {*REMOVE_TAGS, *ADD_TAGS, *new_cuisine, *WRONG_INGREDIENTS} - set(recipes):
        skip(f"recipe {rid}", "not there")

    renamed = defaultdict(list)  # (old name, new name): recipe ids
    for rid, r in recipes.items():
        if rid in dropped:
            continue
        before = {c: r[c] for c in ("ingredients", "cuisine")}

        tags = list(r["tags"] or [])
        if rid in new_cuisine:
            if r["cuisine"] == "General":
                plan.set("recipes", r, "cuisine", new_cuisine[rid])
                plan.lines["7. Cuisine"].append(f"{rid} {r['title']}: General -> {new_cuisine[rid]}")
                tags = [t for t in tags if t.lower() != "general"]
            else:
                skip(f"cuisine of {rid} {r['title']}", f"it is {r['cuisine']} now")
        if rid in REMOVE_TAGS:
            if REMOVE_TAGS[rid] in tags:
                tags.remove(REMOVE_TAGS[rid])
            else:
                skip(f"tag of {rid} {r['title']}", f"{REMOVE_TAGS[rid]!r} is not there")
        if rid in ADD_TAGS and ADD_TAGS[rid] not in tags:
            tags.append(ADD_TAGS[rid])
        old_tags = list(r["tags"] or [])
        if tags != old_tags:
            plan.set("recipes", r, "tags", tags)
            changes = [f"remove {t!r}" for t in old_tags if t not in tags]
            changes += [f"add {t!r}" for t in tags if t not in old_tags]
            plan.lines["8. Tags"].append(f"{rid} {r['title']}: {', '.join(changes)}")

        # Names in the ingredient list, and the same names in the amounts
        fix = WRONG_INGREDIENTS.get(rid, {})
        for wrong in fix:
            if wrong not in r["ingredients"]:
                skip(f"ingredient of {rid} {r['title']}", f"{wrong!r} is not there")
        old_names = r["ingredients"]
        fixed = [fix.get(i, i) for i in old_names]
        plan.set("recipes", r, "ingredients", ingredient_names(fixed))
        if r["ingredient_details"]:
            plan.set("recipes", r, "ingredient_details",
                     with_names([{**d, "name": fix.get(ingredient_name(d.get("name")), d.get("name"))}
                                 for d in r["ingredient_details"]]))
        for old, new in zip(old_names, map(ingredient_name, fixed)):
            if old != new:
                renamed[(old, new)].append(rid)
        if len(r["ingredients"]) < len(old_names):
            plan.lines["10. Two names in one recipe become one (check these)"].append(
                f"{rid} {r['title']}: {len(old_names)} -> {len(r['ingredients'])} ingredients: {r['ingredients']}")

        if rid in STEP_TEXT:
            old, new = STEP_TEXT[rid]
            if any(old in s for s in r["steps"]):
                plan.set("recipes", r, "steps", [s.replace(old, new) for s in r["steps"]])
                plan.lines["11. Step text"].append(f"{rid} {r['title']}: {old!r} -> {new!r}")
            else:
                skip(f"step text of {rid} {r['title']}", f"{old!r} is not there")

        if before != {c: r[c] for c in before}:
            plan.job("recipe", rid)

    for (old, new), rids in sorted(renamed.items(), key=lambda x: (x[0][1], x[0][0])):
        where = ", ".join(map(str, rids)) if len(rids) <= 12 else f"{len(rids)} recipes"
        plan.lines["9. Ingredient names"].append(f"{old} -> {new}   ({where})")

    plan.finish()
    return plan


def make_undo_plan(backup, rows, users) -> Plan:
    """Put the old values back, only where the value is still the one this script wrote."""
    plan = Plan()
    plan.inserts = []
    post_recipe = {p["id"]: p["recipe_id"] for p in rows["posts"].values()}
    exists = {"recipe_id": set(rows["recipes"]), "post_id": set(rows["posts"]),
              "user_id": set(users), "posted_by_id": set(users), "contributor_id": set(users)}
    taken = {("saved_recipes", s["user_id"], s["recipe_id"]) for s in rows["saved_recipes"].values()}
    taken |= {("post_likes", x["user_id"], x["post_id"]) for x in rows["post_likes"].values()}
    for table, saved in sorted(backup["deleted"], key=lambda x: INSERT_ORDER.index(x[0])):
        what = f"{table} {saved['id']}"
        gone = [c for c, ids in exists.items() if saved.get(c) is not None and saved[c] not in ids]
        if saved["id"] in rows[table]:
            plan.skipped.append(f"{what}: already there")
            continue
        if gone:
            plan.skipped.append(f"{what}: its {gone[0]} {saved[gone[0]]} does not exist any more")
            continue
        if (table, saved.get("user_id"), saved.get("recipe_id") or saved.get("post_id")) in taken:
            plan.skipped.append(f"{what}: the user saved or liked it again since")
            continue
        dates = {c.name for c in TABLES[table].c if isinstance(c.type, DateTime)}
        row = {k: datetime.fromisoformat(v) if k in dates and v else v for k, v in saved.items()}
        plan.inserts.append((table, row))
        plan.lines["Put back"].append(what)
        if table == "recipes":
            exists["recipe_id"].add(row["id"])
            plan.job("recipe", row["id"])
        elif table == "posts":
            exists["post_id"].add(row["id"])
            post_recipe[row["id"]] = row["recipe_id"]
        elif table == "saved_recipes":
            plan.job("save", row["user_id"], row["recipe_id"])
        elif table == "post_likes":
            plan.job("like", row["user_id"], post_recipe[row["post_id"]])
    for table, row_id, columns in backup["updated"]:
        row = rows[table].get(row_id)
        for column, (old, new) in columns.items():
            if row is None or row[column] != new:
                plan.skipped.append(f"{table} {row_id} {column}: changed since, left as it is")
                continue
            plan.set(table, row, column, old)
            plan.lines["Old value back"].append(f"{table} {row_id} {column}")
            if table == "recipes" and column in ("ingredients", "cuisine"):
                plan.job("recipe", row_id)
    plan.finish()
    plan.code = hashlib.sha256((plan.code + repr([(t, r["id"]) for t, r in plan.inserts])).encode()).hexdigest()[:8]
    return plan


# ── Output ──────────────────────────────────────────────────────────────────

class Tee:
    """Print to the screen and to a file."""
    def __init__(self, *files):
        self.files = files

    def write(self, value):
        for f in self.files:
            f.write(value)
            f.flush()

    def flush(self):
        pass


def section_number(name):
    head = name.split(".")[0]
    return int(head) if head.isdigit() else 0


def show(plan):
    for name in sorted(plan.lines, key=section_number):
        print(f"\n{name}: {len(plan.lines[name])}")
        for line in plan.lines[name]:
            print(f"  {line}")
    if plan.skipped:
        print(f"\nSKIPPED, not as expected: {len(plan.skipped)}")
        for line in plan.skipped:
            print(f"  {line}")
    per_table = defaultdict(int)
    for table, _ in plan.updates:
        per_table[table] += 1
    print("\nTotals")
    print(f"  rows to change: {dict(per_table) or 0}")
    if plan.deletes:
        gone = defaultdict(int)
        for table, _ in plan.deletes:
            gone[table] += 1
        print(f"  rows to delete: {dict(gone)}")
    if getattr(plan, "inserts", None):
        print(f"  rows to put back: {len(plan.inserts)}")
    print(f"  Neo4j updates after that: {len(plan.jobs)}")


def write_backup(plan) -> Path:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    path = BACKUP_DIR / f"clean_data_{datetime.now():%Y%m%d_%H%M%S}.json"
    data = {
        "code": plan.code,
        "deleted": [[t, r] for t, r in plan.deletes],
        "updated": [[t, i, c] for (t, i), c in plan.updates.items()],
    }
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1,
                               default=lambda v: v.isoformat()), encoding="utf-8")
    json.loads(path.read_text(encoding="utf-8"))  # it can be read back
    return path


# ── Write ───────────────────────────────────────────────────────────────────

async def write(db, plan):
    for table, row in getattr(plan, "inserts", []):
        await db.execute(insert(TABLES[table]).values(**row))
    for (table, row_id), columns in plan.updates.items():
        t = TABLES[table]
        await db.execute(update(t).where(t.c.id == row_id).values({c: new for c, (_, new) in columns.items()}))
    for table, row in plan.deletes:  # a post comes before its recipe in the list
        t = TABLES[table]
        await db.execute(delete(t).where(t.c.id == row["id"]))
    for kind, a_id, b_id, title in plan.jobs:
        add_job(db, kind, a_id, b_id, title)


async def jobs_left():
    async with SessionLocal() as db:
        return await db.scalar(select(func.count()).select_from(GraphJob))


async def update_graph():
    print(f"\nUpdating Neo4j: {await jobs_left()} updates")
    task = asyncio.create_task(run_jobs())
    while not task.done():
        await asyncio.wait([task], timeout=15)
        if not task.done():
            print(f"  {await jobs_left()} left")
    left = await jobs_left()
    if task.result() and not left:
        print("Neo4j is up to date.")
    else:
        print(f"Neo4j did not answer. {left} updates wait in graph_jobs and run when the backend starts.")


# ── Check ───────────────────────────────────────────────────────────────────

async def check():
    """Read only. Are the names clean, and does Neo4j have the same recipes?"""
    async with SessionLocal() as db:
        await db.execute(text("SET TRANSACTION READ ONLY"))
        rows, users = await load(db)
        await db.rollback()
    recipes, posts = rows["recipes"], rows["posts"]
    print("\nCheck")

    other = [r["id"] for r in recipes.values() if r["ingredients"] != ingredient_names(r["ingredients"])]
    print(f"  recipes with another name for an ingredient: {other or 0}")
    lost = [r["id"] for r in recipes.values() for d in r["ingredient_details"] or []
            if d.get("name") not in r["ingredients"]]
    print(f"  recipes with an amount that belongs to no ingredient: {sorted(set(lost)) or 0}")

    diets = {p["user_id"]: p["dietary_preferences"] or [] for p in rows["profiles"].values()}
    acts = [(s["user_id"], s["recipe_id"]) for s in rows["saved_recipes"].values()]
    acts += [(x["user_id"], posts[x["post_id"]]["recipe_id"]) for x in rows["post_likes"].values()]
    acts += [(p["posted_by_id"], p["recipe_id"]) for p in posts.values()]
    breaks = [(users[u], recipes[r]["title"]) for u, r in acts
              for d in diets.get(u, []) if violations(recipes[r]["ingredients"], d)]
    print(f"  saves, likes and posts that break the user's own diet: {breaks or 0}")

    want, cuisine = defaultdict(set), {}
    for r in recipes.values():
        name = normalize_title(r["title"])
        want[name] |= set(ingredient_names(r["ingredients"]))
        cuisine.setdefault(name, set()).add(r["cuisine"])
    try:
        found = {x["name"]: x for x in await read_graph(
            "MATCH (c:DishConcept) OPTIONAL MATCH (c)-[:CONTAINS]->(i:Ingredient) "
            "RETURN c.name AS name, c.cuisine AS cuisine, collect(i.name) AS ingredients")}
        names = {x["name"] for x in await read_graph("MATCH (i:Ingredient) RETURN i.name AS name")}
    except GraphUnavailable:
        print("  Neo4j did not answer")
        return
    print(f"  dishes in PostgreSQL {len(want)}, in Neo4j {len(found)}")
    print(f"  only in Neo4j: {sorted(set(found) - set(want)) or 0}")
    print(f"  only in PostgreSQL: {sorted(set(want) - set(found)) or 0}")
    both = set(want) & set(found)
    print(f"  different ingredients: {sorted(n for n in both if want[n] != set(found[n]['ingredients'])) or 0}")
    print(f"  different cuisine: {sorted(n for n in both if found[n]['cuisine'] not in cuisine[n]) or 0}")
    print(f"  ingredient names in Neo4j: {len(names)}, not used by any recipe: "
          f"{sorted(names - set().union(*want.values())) or 0}")
    print(f"  graph_jobs waiting: {await jobs_left()}")


# ── Main ────────────────────────────────────────────────────────────────────

async def main():
    parser = argparse.ArgumentParser(description="Round 3 data cleaning. Dry run unless --apply CODE is given.")
    parser.add_argument("--apply", metavar="CODE", help="the code printed by the dry run")
    parser.add_argument("--undo", metavar="FILE", help="a backup file written by --apply")
    parser.add_argument("--check", action="store_true", help="only compare PostgreSQL and Neo4j")
    parser.add_argument("--save", metavar="FILE", help="also write the output to this text file")
    args = parser.parse_args()
    engine.echo = False
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if args.save:
        sys.stdout = Tee(sys.stdout, open(args.save, "w", encoding="utf-8"))

    if args.check:
        return await check()

    backup = json.loads(Path(args.undo).read_text(encoding="utf-8")) if args.undo else None
    print("APPLY" if args.apply else "DRY RUN: nothing is written")

    async with SessionLocal() as db:
        if not args.apply:
            await db.execute(text("SET TRANSACTION READ ONLY"))
        rows, users = await load(db, lock=bool(args.apply))
        plan = make_undo_plan(backup, rows, users) if backup else make_plan(rows, users)
        show(plan)
        if plan.empty and not getattr(plan, "inserts", None):
            await db.rollback()
            print("\nNothing to do.")
            return
        if not args.apply:
            await db.rollback()
            print(f"\nDRY RUN finished. Nothing was written.\nCode for this exact list: {plan.code}")
            return
        if args.apply != plan.code:
            await db.rollback()
            sys.exit(f"\nSTOPPED, nothing was written. This list has the code {plan.code}, not {args.apply}.\n"
                     "The data changed after the dry run. Look at the new list first.")
        if not backup:
            print(f"\nOld values saved to {write_backup(plan)}")
        await write(db, plan)
        await db.commit()
        print("PostgreSQL is updated.")

    await update_graph()
    await check()


async def run():
    try:
        await main()
    finally:
        await engine.dispose()
        close_driver()


if __name__ == "__main__":
    asyncio.run(run())
