"""Step 1-2 of the ingredient parser accuracy evaluation: draw the sample.

Draws unique ingredient lines from all recipes with a fixed seed and writes
evaluation/parser_eval_sample.csv with EMPTY true_* columns for hand labelling
(rules: evaluation/LABELLING_RULES.md). It never calls the parser: groups are
chosen with the plain text rules below, so the sample cannot favour lines the
parser already handles.

Groups (disjoint, checked in this order):
  long    8+ words AND a cooking/usage word ("masukkan", "until", "for the", "plus", ...)
  amount  under 8 words AND an explicit amount: a digit, a fraction character,
          or a number word (setengah, separuh, suku, satu..enam, half, one..six, quarter)
  name    under 8 words, no explicit amount, no unit word (cup, sudu, biji, ...)
Lines that fit none (e.g. "a pinch of salt", long lines without talk words) are
not sampled. Lines appearing in tests/test_ingredient_parser.py are excluded.
Duplicates are removed case- and space-insensitively before sampling.

Usage (from backend/):  python -m scripts.parser_eval_sample
Re-running gives the same sample. It refuses to overwrite a CSV that already
has labels in it.
"""
import ast
import csv
import random
import re
import sys
from pathlib import Path

import psycopg2

from app.core.config import settings

SEED = 20270101
SIZES = {"amount": 200, "name": 50, "long": 30}
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "evaluation" / "parser_eval_sample.csv"
TEST_FILE = ROOT / "tests" / "test_ingredient_parser.py"

NUMBER_WORDS = r"setengah|separuh|suku|satu|dua|tiga|empat|lima|enam|half|quarter|one|two|three|four|five|six"
AMOUNT_RE = re.compile(rf"\d|[½¼¾⅓⅔⅛]|\b({NUMBER_WORDS})\b", re.IGNORECASE)
UNIT_RE = re.compile(
    r"\b(cups?|cawan|tbsp|tsp|tablespoons?|teaspoons?|sudu|sb|sk|g|gm|grams?|kg|ml|l|liters?|litres?|oz|lb|"
    r"biji|ulas|helai|batang|tangkai|keping|ekor|inci|inch(es)?|cm|kotak|tin|cans?|packs?|packets?|paket|peket|"
    r"bungkus|botol|bottles?|blok|tiub|mangkuk|bowls?|cloves?|pieces?|slices?|stalks?|sprigs?|bunch(es)?|"
    r"handfuls?|genggam|pinch|secubit|cubit|dash|sticks?|sheets?|knobs?|ruas|labu|bulbs?)\b",
    re.IGNORECASE,
)
TALK_RE = re.compile(
    r"\b(masukkan|tumis|kacau|goreng|rebus|lepas|sampai|hingga|kemudian|boleh|kalau|supaya|add|cook|until|"
    r"then|soak|soaked|stir|fry|boil|minutes?|overnight|set aside|to serve|for coating|for frying|for the|"
    r"plus|or|if|optional|according)\b",
    re.IGNORECASE,
)


def norm(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def test_lines() -> set[str]:
    """Every string literal in the parser test file (raw lines and expected values)."""
    tree = ast.parse(TEST_FILE.read_text(encoding="utf-8"))
    return {norm(n.value) for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str)}


def group_of(line: str) -> str | None:
    n_words = len(line.split())
    if n_words >= 8:
        return "long" if TALK_RE.search(line) else None
    if AMOUNT_RE.search(line):
        return "amount"
    if not UNIT_RE.search(line):
        return "name"
    return None


def main():
    if OUT.exists():
        with OUT.open(encoding="utf-8-sig", newline="") as f:
            if any(any((row.get(k) or "").strip() for k in ("true_name", "true_amount", "true_unit"))
                   for row in csv.DictReader(f)):
                sys.exit(f"{OUT.name} already has labels; not overwriting. Move it away to redraw.")

    conn = psycopg2.connect(
        host=settings.POSTGRES_SERVER, port=settings.POSTGRES_PORT, user=settings.POSTGRES_USER,
        password=settings.POSTGRES_PASSWORD, dbname=settings.POSTGRES_DB,
        sslmode="require" if settings.POSTGRES_SSL else "prefer", connect_timeout=30,
    )
    cur = conn.cursor()
    cur.execute("SELECT id, ingredients FROM recipes ORDER BY id")
    excluded = test_lines()
    unique: dict[str, str] = {}
    removed: set[str] = set()
    for _, ingredients in cur.fetchall():
        for line in ingredients or []:
            if not (isinstance(line, str) and line.strip()):
                continue
            if norm(line) in excluded:
                removed.add(norm(line))
            else:
                unique.setdefault(norm(line), line.strip())

    pools: dict[str, list[str]] = {g: [] for g in SIZES}
    for key in sorted(unique):  # sorted, so the seed alone decides the sample
        g = group_of(unique[key])
        if g:
            pools[g].append(unique[key])

    rng = random.Random(SEED)
    rows = []
    for g, size in SIZES.items():
        if len(pools[g]) < size:
            sys.exit(f"Group {g}: only {len(pools[g])} lines, need {size}")
        for line in rng.sample(pools[g], size):
            rows.append({"group": g, "raw_line": line})
    rng.shuffle(rows)  # mixed order, so labelling is not done group by group

    OUT.parent.mkdir(exist_ok=True)
    with OUT.open("w", encoding="utf-8-sig", newline="") as f:  # BOM so Excel shows Malay/– correctly
        w = csv.DictWriter(f, fieldnames=["id", "group", "raw_line", "true_name", "true_amount", "true_unit"])
        w.writeheader()
        for i, r in enumerate(rows, 1):
            w.writerow({"id": i, "group": r["group"], "raw_line": r["raw_line"],
                        "true_name": "", "true_amount": "", "true_unit": ""})

    print(f"Unique lines: {len(unique)} (excluded {len(removed)} that appear in the test file)")
    print("Pool sizes:", {g: len(p) for g, p in pools.items()})
    print(f"Wrote {len(rows)} lines to {OUT.relative_to(ROOT)} (seed {SEED})")


if __name__ == "__main__":
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8")
    main()
