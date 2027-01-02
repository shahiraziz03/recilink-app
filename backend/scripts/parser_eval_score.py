"""Steps 4-5 of the ingredient parser accuracy evaluation: score it.

Reads the hand-labelled CSV (rules: evaluation/LABELLING_RULES.md), runs the
parser on every raw_line and reports, per group and overall:
    name, amount, unit and whole-line accuracy, each with a 95% Wilson interval,
then lists every wrong line grouped by type of error.

Usage (from backend/):
    python -m scripts.parser_eval_score                        # evaluation/parser_eval_sample.csv
    python -m scripts.parser_eval_score path/to/labelled.csv
Writes evaluation/parser_eval_report.md and evaluation/parser_eval_errors.csv.

Comparison (after normalising both sides):
  name    lower case, single spaces, curly quotes and dashes made plain, outer
          punctuation removed; then must be equal. Label "-" (not an ingredient)
          counts as correct when the parser flags the line (needs_review) or
          returns no name.
  amount  parsed to (low, high): "1/2" = "0.5" = "½", "1 1/2" = "1.5",
          "5-6" = low 5 high 6, "setengah" = 0.5; equal within 0.01.
          Empty label = no amount.
  unit    mapped through UNIT_SYNONYMS below (this script's own table, taken
          from the labelling rules, not the parser's); counted-item units
          (biji, ekor, piece, whole) equal "no unit".
  whole   name, amount and unit all correct.
Label "?" leaves the line out of every score; "MULTI" leaves it out of the
amount, unit and whole-line scores (the name is still scored).
"""
import csv
import math
import re
import sys
from collections import defaultdict
from fractions import Fraction
from pathlib import Path

from app.services.ingredient_parser import needs_review, parse_line

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CSV = ROOT / "evaluation" / "parser_eval_sample.csv"
REPORT = ROOT / "evaluation" / "parser_eval_report.md"
ERRORS = ROOT / "evaluation" / "parser_eval_errors.csv"
GROUPS = ["amount", "name", "long"]

# Unit synonyms from LABELLING_RULES.md section 3 -> one key
UNIT_SYNONYMS = {
    "tbsp": ["tbsp", "tbs", "tbsps", "tablespoon", "tablespoons", "sudu besar", "sb", "sudu", "sudu makan"],
    "tsp": ["tsp", "tsps", "teaspoon", "teaspoons", "sudu kecil", "sudu teh", "sk"],
    "cup": ["cup", "cups", "cawan"],
    "clove": ["clove", "cloves", "ulas"],
    "leaf": ["leaf", "leaves", "helai"],
    "stalk": ["stalk", "stalks", "batang", "tangkai", "stem", "stems"],
    "slice": ["slice", "slices", "keping"],
    "inch": ["inch", "inches", "inci", "in"],
    "cm": ["cm"],
    "box": ["box", "boxes", "kotak"],
    "small box": ["small box", "kotak kecil"],
    "can": ["can", "cans", "tin", "tins"],
    "handful": ["handful", "handfuls", "genggam"],
    "packet": ["packet", "packets", "pack", "packs", "bungkus", "paket", "peket", "sachet", "sachets"],
    "bowl": ["bowl", "bowls", "mangkuk"],
    "small bowl": ["small bowl", "mangkuk kecil"],
    "pinch": ["pinch", "pinches", "secubit", "cubit"],
    "knob": ["knob", "knobs", "ruas"],
    "sprig": ["sprig", "sprigs"],
    "bunch": ["bunch", "bunches", "ikat"],
    "bottle": ["bottle", "bottles", "botol"],
    "block": ["block", "blocks", "blok"],
    "tube": ["tube", "tubes", "tiub"],
    "bulb": ["bulb", "bulbs", "labu"],
    "stick": ["stick", "sticks"],
    "sheet": ["sheet", "sheets"],
    "dash": ["dash", "dashes"],
    "g": ["g", "gm", "gram", "grams", "gr"],
    "kg": ["kg", "kilogram", "kilograms"],
    "ml": ["ml", "millilitre", "milliliter", "millilitres", "milliliters"],
    "l": ["l", "litre", "liter", "litres", "liters"],
    "oz": ["oz", "ounce", "ounces"],
    "lb": ["lb", "lbs", "pound", "pounds"],
    # counted items: the same as no unit (rules section 3)
    "": ["", "biji", "ekor", "piece", "pieces", "pcs", "pc", "whole", "item", "items"],
}
_UNIT_KEY = {syn: key for key, syns in UNIT_SYNONYMS.items() for syn in syns}

NUMBER_WORDS = {"setengah": 0.5, "separuh": 0.5, "suku": 0.25, "half": 0.5, "quarter": 0.25,
                "satu": 1, "one": 1, "a": 1, "an": 1, "dua": 2, "two": 2, "tiga": 3, "three": 3,
                "empat": 4, "four": 4, "lima": 5, "five": 5, "enam": 6, "six": 6}
FRACTION_CHARS = {"½": " 1/2", "¼": " 1/4", "¾": " 3/4", "⅓": " 1/3", "⅔": " 2/3", "⅛": " 1/8"}


# ── normalising ──────────────────────────────────────────────────────────────
def norm_text(s: str | None) -> str:
    s = (s or "").lower().replace("’", "'").replace("‘", "'").replace("–", "-").replace("—", "-")
    s = re.sub(r"\s+", " ", s).strip()
    return s.strip(" .,;:-")


def norm_unit(s: str | None) -> str:
    u = norm_text(s).rstrip(".")
    return _UNIT_KEY.get(u, u)


def _number(s: str) -> float:
    s = s.strip()
    for ch, rep in FRACTION_CHARS.items():
        s = s.replace(ch, rep)
    s = s.strip().replace(",", ".")
    if s in NUMBER_WORDS:
        return float(NUMBER_WORDS[s])
    parts = s.split()
    if len(parts) == 2:  # "1 1/2"
        return float(parts[0]) + float(Fraction(parts[1]))
    return float(Fraction(s))


def parse_amount_label(s: str | None) -> tuple[float, float | None] | None:
    """'' -> None; '2' -> (2, None); '1 1/2' -> (1.5, None); '5-6' -> (5, 6)."""
    t = norm_text(s)
    if not t:
        return None
    m = re.fullmatch(r"(.+?)\s*(?:-|to)\s*(.+)", t)
    if m and not re.fullmatch(r"\d+\s+\d+/\d+", t):
        return (_number(m.group(1)), _number(m.group(2)))
    return (_number(t), None)


def amounts_equal(a, b) -> bool:
    if a is None or b is None:
        return a is None and b is None
    close = lambda x, y: (x is None and y is None) or (x is not None and y is not None and abs(x - y) < 0.01)
    return close(a[0], b[0]) and close(a[1], b[1])


# ── statistics ───────────────────────────────────────────────────────────────
def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return (float("nan"), float("nan"))
    p = k / n
    d = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / d
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (max(0.0, centre - half), min(1.0, centre + half))


def fmt(k: int, n: int) -> str:
    if n == 0:
        return "–"
    lo, hi = wilson(k, n)
    return f"{100 * k / n:.1f}% ({k}/{n}), CI {100 * lo:.1f}–{100 * hi:.1f}%"


# ── error types ──────────────────────────────────────────────────────────────
def name_error(label: str, got: str, flagged: bool) -> str | None:
    if label == "-":
        return None if (flagged or not got) else "name: not an ingredient, but not flagged"
    if norm_text(label) == norm_text(got):
        return None
    if not got:
        return "name: empty"
    lw, gw = set(norm_text(label).split()), set(norm_text(got).split())
    if lw < gw:
        return "name: kept extra words"
    if gw < lw:
        return "name: dropped words"
    return "name: different words"


def amount_error(label, got) -> str | None:
    if amounts_equal(label, got):
        return None
    if label is None:
        return "amount: invented (label has none)"
    if got is None:
        return "amount: missed"
    if abs(label[0] - got[0]) < 0.01:
        return "amount: range wrong" if (label[1] is None) != (got[1] is None) else "amount: range end wrong"
    return "amount: wrong value"


def unit_error(label: str, got: str) -> str | None:
    if label == got:
        return None
    if not got:
        return "unit: missed"
    if not label:
        return "unit: invented (label has none)"
    return "unit: wrong"


# ── main ─────────────────────────────────────────────────────────────────────
def main(path: Path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    missing = [r["id"] for r in rows if not (r.get("true_name") or "").strip()]
    if missing:
        sys.exit(f"{len(missing)} rows have no true_name (ids {', '.join(missing[:20])}"
                 f"{' ...' if len(missing) > 20 else ''}). Label them, or use '-' or '?'.")

    tally = defaultdict(lambda: defaultdict(lambda: [0, 0]))  # group -> metric -> [correct, n]
    errors = []
    skipped_unsure = multi = 0
    bad_labels = []
    unknown_units = set()

    for r in rows:
        name_l = r["true_name"].strip()
        if name_l == "?":
            skipped_unsure += 1
            continue
        g = r["group"]
        p = parse_line(r["raw_line"])
        flagged = needs_review(p)
        is_multi = norm_text(r.get("true_amount")).upper() == "MULTI"
        multi += is_multi
        try:
            amt_l = None if is_multi else parse_amount_label(r.get("true_amount"))
        except (ValueError, ZeroDivisionError):
            bad_labels.append(f"id {r['id']}: true_amount {r.get('true_amount')!r} is not a number, range or MULTI")
            continue
        unit_raw = norm_text(r.get("true_unit"))
        if unit_raw and unit_raw not in _UNIT_KEY:
            unknown_units.add(unit_raw)
        unit_l = norm_unit(r.get("true_unit"))
        amt_p = None if p["quantity"] is None else (float(p["quantity"]), None if p["quantity_max"] is None else float(p["quantity_max"]))
        unit_p = norm_unit(p["unit"])

        errs = [e for e in [name_error(name_l, p["name"], flagged),
                            None if is_multi else amount_error(amt_l, amt_p),
                            None if is_multi else unit_error(unit_l, unit_p)] if e]
        checks = {"name": not errs or not any(e.startswith("name") for e in errs)}
        if not is_multi:
            checks["amount"] = not any(e.startswith("amount") for e in errs)
            checks["unit"] = not any(e.startswith("unit") for e in errs)
            checks["whole line"] = not errs
        for metric, ok in checks.items():
            for grp in (g, "all"):
                tally[grp][metric][0] += ok
                tally[grp][metric][1] += 1

        def show_amt(a):
            return "" if a is None else (f"{a[0]:g}" if a[1] is None else f"{a[0]:g}-{a[1]:g}")
        for e in errs:
            errors.append({"error": e, "id": r["id"], "group": g, "raw_line": r["raw_line"],
                           "true_name": name_l, "got_name": p["name"],
                           "true_amount": "MULTI" if is_multi else show_amt(amt_l), "got_amount": show_amt(amt_p),
                           "true_unit": unit_l, "got_unit": unit_p, "flagged": flagged})

    if bad_labels:
        sys.exit("Fix these labels first:\n  " + "\n  ".join(bad_labels))

    metrics = ["name", "amount", "unit", "whole line"]
    out = ["# Ingredient parser accuracy", "",
           f"Labelled file: `{path.name}` · {len(rows)} lines · unsure (`?`, left out): {skipped_unsure} · "
           f"`MULTI` (amount/unit/whole left out): {multi}", "",
           "Accuracy with 95% Wilson confidence intervals.", "",
           "| group | " + " | ".join(metrics) + " |", "|---|" + "---|" * len(metrics)]
    for grp in GROUPS + ["all"]:
        if grp in tally:
            out.append(f"| **{grp}** | " + " | ".join(fmt(*tally[grp][m]) for m in metrics) + " |")
    if unknown_units:
        out += ["", f"Units in labels not in the synonym table (compared as written): {', '.join(sorted(unknown_units))}"]

    by_type = defaultdict(list)
    for e in errors:
        by_type[e["error"]].append(e)
    out += ["", f"## Wrong lines by type of error ({len({e['id'] for e in errors})} lines, {len(errors)} errors)", ""]
    for etype in sorted(by_type, key=lambda t: (-len(by_type[t]), t)):
        items = by_type[etype]
        out += [f"### {etype} ({len(items)})", "", "| id | group | raw_line | expected | parser |", "|---|---|---|---|---|"]
        for e in sorted(items, key=lambda x: int(x["id"])):
            field = etype.split(":")[0]
            exp, got = {"name": (e["true_name"], e["got_name"] + (" [flagged]" if e["flagged"] else "")),
                        "amount": (e["true_amount"] or "∅", e["got_amount"] or "∅"),
                        "unit": (e["true_unit"] or "∅", e["got_unit"] or "∅")}[field]
            raw = e["raw_line"].replace("|", "\\|")
            out.append(f"| {e['id']} | {e['group']} | {raw} | {exp} | {got} |")
        out.append("")

    REPORT.write_text("\n".join(out), encoding="utf-8")
    with ERRORS.open("w", encoding="utf-8-sig", newline="") as f:
        fields = ["error", "id", "group", "raw_line", "true_name", "got_name", "true_amount", "got_amount",
                  "true_unit", "got_unit", "flagged"]
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(sorted(errors, key=lambda e: (e["error"], int(e["id"]))))
    print("\n".join(out))
    print(f"\nReport: {REPORT.relative_to(ROOT)} · errors: {ERRORS.relative_to(ROOT)}")


if __name__ == "__main__":
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8")
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_CSV)
