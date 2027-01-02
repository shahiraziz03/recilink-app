# Labelling rules: ingredient parser evaluation

You label `parser_eval_sample.csv` by hand: **280 lines** (200 `amount`, 50 `name`, 30 `long`). Fill in `true_name`, `true_amount` and `true_unit` only. Leave `id`, `group` and `raw_line` unchanged.

Label what **a careful person** would write for each line, not what you think the parser will do. The rules below were fixed before any parser output was looked at. Where a rule is a convention, it is marked *(convention)*, and the scorer treats the alternatives as equal where that is fair.

The question behind every label: **"What ingredient do I need, and how much of it?"**

---

## 1. `true_name`: the ingredient

**Copy words from the line. Only remove words, never add, translate, reorder, singularise or fix spelling.** Case and spacing don't matter.

| Keep | Remove |
|---|---|
| Words that change **what you buy**: colour, variety, state, product type (`red chillies`, `basmati rice`, `dried anchovies`, `fresh coriander`, `ground cumin`, `frozen peas`, `thick coconut milk`) | the amount and unit (`2 cups`) |
| Brand or product names (`Maggi seasoning`) | **preparation done in the kitchen** (`chopped`, `sliced`, `diced`, `minced`, `crushed`, `grated`, `cut into pieces`, `peeled`, `beaten`, `soaked`, `melted`, `finely`, `roughly`, `dihiris`, `dicincang`, `ditumbuk`, `dikisar`, `dipotong`) |
| Words that are part of a Malay name (`bawang besar`, `bawang merah`, `cili api`, `daun pandan`) | **size words** that describe the amount (`small`, `medium`, `large`, `big`, `kecil`, `besar` *when it means size*) *(convention)* |
| Both sides of an alternative: `shallots or red onions` | notes: text in **parentheses**, text **after the first comma**, `plus extra ...`, `for garnish`, `optional`, `to taste`, `secukup rasa` |
| Both ingredients when one line lists two: `salt and pepper` | **section headers** before a colon: `For the sambal:`, `Untuk kuah:` |
| | leading articles: `an egg` → `egg` |
| | `juice of` / `zest of`: `Juice of 1 lime` → `lime` *(convention: the thing you buy)* |

**Not an ingredient at all** (a heading or an instruction with no ingredient, e.g. `Sambal tumis:` or `masak sampai pekat`): write **`-`** in `true_name` and leave amount and unit empty.

**Unsure:** write **`?`** in `true_name`. The line is left out of every score and counted separately, so a doubtful label never counts for or against the parser.

## 2. `true_amount`: how much

**Empty = the line gives no amount.** Never write 0.

| The line says | Write |
|---|---|
| `2`, `500` | `2`, `500` |
| **Fractions** `1/2`, `½`, `0.5` | any of `1/2`, `0.5` (all are the same number to the scorer) |
| **Mixed** `1 1/2`, `1½` | `1 1/2` or `1.5` |
| **Ranges** `1-2`, `1–2`, `1 to 2`, `5-6 ulas` | `1-2` (low, hyphen, high) |
| **Malay / English number words** `setengah`, `separuh`, `suku`, `dua`, `half` | the number: `0.5`, `0.5`, `0.25`, `2`, `0.5` |
| **`a` / `an` as a count** (`a pinch of salt`, `an egg`) | `1` |
| **`secukup rasa`, `secukupnya`, `to taste`, `as needed`, `sedikit`, `a little`, `some`, `a few`** | empty (no amount) |
| **Two amounts in one line**: a count of packages plus their size, `1 400g can tomatoes`, `2 (200 g) packs noodles` | the **count**: `1`, `2`. The package size is a note *(convention: how many you use)* |
| Two amounts that aren't a package size, `500 g (about 2 pieces) chicken` | the **first** amount: `500` |
| **Approximate**: `about 500 g`, `up to 4`, `lebih kurang 2 cawan` | the number: `500`, `4`, `2` |
| Amount **only inside parentheses**: `Chicken (500 g)` | use it: `500` (rule 1's "parentheses are notes" is for when there's an amount outside too) |
| **Two ingredients with their own amounts**: `1 red and 1 green chilli` | **`MULTI`**. The name is still scored; amount, unit and whole line are left out for this line |
| Numbers that are **not** an amount (`soak 5 minutes`, `7-Up`) | ignore them |

## 3. `true_unit`: the unit of that amount

**Empty = no unit**, either because there's no amount, or because items are simply counted (`2 eggs`, `3 red chillies`).

- **Write the unit as it appears**, in any form: `cawan`, `cups`, `sudu besar`, `tbsp`, `g`, `grams`. The scorer maps synonyms. You don't need to translate.
- A **size before a unit** is not part of it: `1 small bowl evaporated milk` → unit `bowl`.
- For two amounts (above), use the unit of the amount you chose: `1 400g can` → `can`.
- **Malay units**, for reference (the scorer knows all of these):

| Malay | Same as | Malay | Same as |
|---|---|---|---|
| `sudu besar`, `sb`, and `sudu` on its own | tbsp *(convention)* | `sudu kecil`, `sudu teh`, `sk` | tsp |
| `cawan` | cup | `ulas` | clove |
| `helai` | leaf | `batang`, `tangkai` | stalk |
| `keping` | slice | `inci` | inch |
| `kotak` | box | `tin` | can |
| `genggam` | handful | `bungkus`, `paket`, `peket` | packet |
| `mangkuk` | bowl | `secubit`, `cubit` | pinch |
| `biji`, `ekor` | a counted item (see below) | `ruas` | knob |

- **Counted items** *(convention)*: `biji`, `ekor`, `piece(s)`, `pcs`, `whole` and **an empty unit** all mean "a number of items". The scorer treats them as **the same**, so `2 biji telur` labelled `biji` and `2 eggs` labelled empty are scored consistently.

## 4. Worked examples (not taken from the sample)

| raw_line | true_name | true_amount | true_unit |
|---|---|---|---|
| `2 cups basmati rice, washed` | basmati rice | 2 | cups |
| `1½ sudu besar gula` | gula | 1 1/2 | sudu besar |
| `5–6 ulas bawang putih, dititik` | bawang putih | 5-6 | ulas |
| `garam secukup rasa` | garam | | |
| `1 400g can chickpeas, drained` | chickpeas | 1 | can |
| `For the sambal: 10 dried chillies (soaked)` | dried chillies | 10 | |
| `2 large onions, sliced` | onions | 2 | |
| `setengah cawan santan pekat` | santan pekat | 0.5 | cawan |
| `a pinch of salt` | salt | 1 | pinch |
| `1 red and 1 green chilli` | red and green chilli | MULTI | |
| `Masak sehingga pekat` | - | | |

## 5. Saving

- **Save as CSV in UTF-8** and keep the file name. In Excel, use *Save As → CSV UTF-8 (Comma delimited)*.
- Every row needs a `true_name`: a name, `-` or `?`. The scorer stops and lists any row left empty.
