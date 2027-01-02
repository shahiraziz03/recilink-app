"""
Ingredient normalisation rules, shared by the offline pipeline
(scripts/normalize_ingredients.py) and the live API (pantry matching).

Four stages, each a small pure function:
    1. strip_quantities  - remove numbers, fractions and units (Malay + English)
    2. cut_chatter       - cut off cooking instructions / ads after the ingredient
    3. lookup            - longest known phrase wins (Malay dictionary + English vocabulary)
    4. fuzzy_match       - typo tolerance (difflib ratio >= FUZZY_CUTOFF), else flag for review
"""
import re
import difflib

FUZZY_CUTOFF = 0.85
MAX_WORDS_UNMATCHED = 3  # an unmatched leftover longer than this is flagged, not trusted

# ---------------------------------------------------------------- stage 1
UNITS = [
    # Malay
    "sudu besar", "sudu kecil", "sudu teh", "sudu", "sb", "sk", "cawan", "kotak kecil", "kotak",
    "ulas", "biji", "batang", "tangkai", "helai", "keping", "ekor", "inci", "genggam", "paket",
    "peket", "tin", "tiub kecil", "tiub", "blok", "mangkuk kecil", "mangkuk", "secubit", "cubit",
    "ruas", "labu", "bungkus", "botol", "liter",
    # English
    "tablespoons", "tablespoon", "tbsp", "teaspoons", "teaspoon", "tsp", "cups", "cup", "pinch",
    "cloves", "clove", "pieces", "piece", "slices", "slice", "cans", "can", "packet", "inch",
    "kg", "gm", "g", "ml", "l", "oz", "lb",
]
QUANTITY_WORDS = [
    "setengah", "separuh", "suku", "sedikit", "sikit", "secukupnya", "secukup rasa", "satu", "dua",
    "tiga", "empat", "lima", "enam", "a few", "some", "to taste", "half", "a little",
    "heaped", "heaping", "level",
]
_unit_re = re.compile(r"\b(" + "|".join(map(re.escape, UNITS)) + r")\b")
_qty_re = re.compile(r"\b(" + "|".join(map(re.escape, QUANTITY_WORDS)) + r")\b")
_num_re = re.compile(r"\d+([./-]\d+)?")


def strip_quantities(text: str) -> str:
    t = text.lower()
    t = _num_re.sub(" ", t)          # "1/2", "230", "1-2"
    t = _unit_re.sub(" ", t)         # "cawan", "tbsp", "g"
    t = _qty_re.sub(" ", t)          # "setengah", "secukupnya"
    return re.sub(r"\s+", " ", t).strip()


# ---------------------------------------------------------------- stage 2
# Anything after one of these is instructions, notes, section headers or ads.
CUT_AT = [
    " dan juga", " dan ", " dengan", " yang", " lepas", " masukkan", " kemudian", " tambahkan",
    " kalau", " atau", " sambung", " nota", " untuk", " bahan", " rempah", " sekarang", " utk",
    " boleh", " kita", " korang", " buang", " supaya", " sampai", " hingga", " sehingga",
    " for ", " to ", " or ", ":", "(", "&", "/", ",",
]
PREP_PREFIXES = ["hirisan", "potongan", "isi", "campuran", "cincang", "hiris"]
PREP_WORDS = ["dihiris", "dicincang", "dikisar", "direndam", "dibakar", "dipotong", "hiris", "kisar",
              "halus", "chopped", "sliced", "minced", "diced", "fresh", "segar"]
_prep_re = re.compile(r"\b(" + "|".join(PREP_WORDS) + r")\b")


def cut_chatter(text: str) -> str:
    t = " " + text + " "
    cut = len(t)
    for marker in CUT_AT:
        i = t.find(marker, 1)   # ignore a marker at the very start
        if i != -1:
            cut = min(cut, i)
    t = t[:cut].strip()
    for p in PREP_PREFIXES:
        if t.startswith(p + " "):
            t = t[len(p) + 1:]
    t = _prep_re.sub(" ", t)
    t = re.sub(r"[^a-z\s'-]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


# ---------------------------------------------------------------- stage 3
# Malay (and a few brand/variant) phrases -> canonical English name.
MALAY = {
    "bawang putih": "garlic", "bawang merah": "shallots", "bawang ros": "shallots",
    "bawang besar": "onion", "bawang holland": "onion", "daun bawang": "spring onion",
    "cili padi": "bird's eye chilli", "cili api": "bird's eye chilli", "cili merah": "chilli",
    "cili hijau": "chilli", "cili besar": "chilli", "cili kering": "dried chilli", "cili kisar": "chilli paste",
    "cili boh": "chilli paste", "cili benggala": "bell pepper", "serbuk cili": "chilli powder",
    "cili": "chilli", "halia": "ginger", "lengkuas": "galangal", "serai": "lemongrass",
    "kunyit": "turmeric", "santan": "coconut milk", "garam": "salt",
    "gula merah": "palm sugar", "gula melaka": "palm sugar", "gula nisan": "palm sugar",
    "gula perang": "brown sugar", "gula aising": "icing sugar", "gula": "sugar",
    "minyak sapi": "ghee", "tauge": "bean sprouts", "lada sulah": "white pepper", "serbuk lada sulah": "white pepper",
    "minyak masak": "cooking oil", "minyak bijan": "sesame oil", "minyak": "cooking oil",
    "air": "water", "ayam": "chicken", "daging kisar": "minced beef", "daging": "beef",
    "kambing": "mutton", "ikan bilis": "anchovies", "ikan": "fish", "udang": "prawns",
    "sotong": "squid", "ketam": "crab", "telur": "egg",
    "kicap manis": "sweet soy sauce", "kicap lemak manis": "sweet soy sauce", "kicap": "soy sauce",
    "sos tiram": "oyster sauce", "sos cili": "chilli sauce", "sos tomato": "tomato sauce",
    "pes tomato": "tomato paste", "asam jawa": "tamarind", "asam keping": "asam keping",
    "belacan": "shrimp paste", "tepung gandum": "flour", "tepung jagung": "cornflour",
    "tepung beras": "rice flour", "tepung penaik": "self-raising flour", "tepung": "flour",
    "beras": "rice", "nasi": "rice", "daun ketumbar": "coriander leaves",
    "serbuk ketumbar": "ground coriander", "ketumbar": "coriander", "jintan manis": "fennel seeds",
    "jintan putih": "cumin", "halba": "fenugreek", "kayu manis": "cinnamon",
    "bunga lawang": "star anise", "buah pelaga": "cardamom", "cengkih": "cloves",
    "serbuk kari": "curry powder", "lada hitam": "black pepper", "lada putih": "white pepper",
    "serbuk lada": "black pepper", "daun kari": "curry leaves", "daun limau purut": "kaffir lime leaves",
    "daun limau perut": "kaffir lime leaves", "limau purut": "kaffir lime leaves",
    "limau nipis": "lime", "limau kasturi": "calamansi", "daun pandan": "pandan leaves",
    "kacang tanah": "peanuts", "kacang bendi": "okra", "kacang panjang": "long beans",
    "kubis": "cabbage", "lobak merah": "carrot", "kentang": "potato", "timun": "cucumber",
    "nenas": "pineapple", "terung": "eggplant", "taugeh": "bean sprouts", "tauhu": "tofu",
    "mentega": "butter", "susu pekat": "condensed milk", "susu cair": "evaporated milk",
    "susu": "milk", "keju": "cheese", "roti": "bread", "mee kuning": "yellow noodles",
    "bihun": "rice vermicelli", "kuey teow": "flat rice noodles", "mee": "noodles",
    "sardin": "sardine", "cendawan": "mushroom", "serbuk koko": "cocoa powder",
    "biskut marie": "marie biscuits", "kerisik": "kerisik", "rempah kurma": "kurma spice",
    "pati ayam": "chicken stock", "kiub ayam": "chicken stock", "stok ayam": "chicken stock",
    "bawang": "onion", "tomato": "tomato", "carrot": "carrot", "lobak": "radish",
    # Names that contain a shorter one but are another food: garam masala is not salt
    "garam masala": "garam masala", "air kelapa": "coconut water", "susu soya": "soy milk",
    "sambal belacan": "sambal belacan", "krim keju": "cream cheese",
}


def build_vocabulary(rows: list[dict]) -> set[str]:
    """Clean English names already in the data: no digits, <=3 words, used in >=2 recipes,
    and containing no Malay dictionary word (those must go through the dictionary instead)."""
    vocab = set(MALAY.values())
    for r in rows:
        name = r["name"].lower().strip()
        if r["n"] >= 2 and not re.search(r"\d", name) and len(name.split()) <= 3 \
                and re.fullmatch(r"[a-z\s'-]+", name) \
                and not any(f" {k} " in f" {name} " for k in MALAY):
            vocab.add(name)
    return vocab


def lookup(text: str, vocab: set[str]) -> str | None:
    """Longest known phrase found as whole words.

    Malay is head-initial ("ayam peha" = chicken thigh): a Malay key may appear anywhere.
    English is head-final ("rice vinegar" is vinegar, not rice): an English vocabulary
    term only counts if it ends the text.
    """
    best, best_len = None, 0
    padded = f" {text} "
    for phrase, canon in MALAY.items():
        if len(phrase) > best_len and f" {phrase} " in padded:
            best, best_len = canon, len(phrase)
    for term in vocab:
        if len(term) > best_len and padded.endswith(f" {term} "):
            best, best_len = term, len(term)
    return best


# ---------------------------------------------------------------- stage 4
def _plausible_typo(text: str, candidate: str) -> bool:
    """Guards against look-alike words that are different foods:
    "ice"->"rice" (too short), "mustard"->"custard" (first letter differs),
    "coconut oil"->"coconut milk" (main noun, the last word, differs)."""
    if len(text) < 4 or text[0] != candidate[0]:
        return False
    tw, cw = text.split(), candidate.split()
    if len(tw) > 1 and len(cw) > 1:
        return difflib.SequenceMatcher(None, tw[-1], cw[-1]).ratio() >= 0.75
    return True


def fuzzy_match(text: str, vocab: set[str]) -> str | None:
    for hit in difflib.get_close_matches(text, vocab, n=3, cutoff=FUZZY_CUTOFF):
        if _plausible_typo(text, hit):
            return hit
    return None


# ---------------------------------------------------------------- pipeline
# ---------------------------------------------------------------- stage 5
# Keep the chilli family short and clear (decided by Qam, 2027-01-02):
# fresh chilli of any colour or size is "chilli", cili api / padi is "bird's
# eye chilli", and each chilli PRODUCT has one name. 23 names became 9.
def simplify(canon: str | None) -> str | None:
    if not canon:
        return canon
    c = canon.lower()
    if "sambal" in c:
        # sambal belacan (chilli with shrimp paste) is its own condiment (Shahir)
        return "sambal belacan" if "belacan" in c else "sambal"
    if not re.search(r"\bchil+(?:l?i|ie|y)e?s?\b|\bcili\b", c):
        return canon
    if "bird" in c or "padi" in c or "cili api" in c:
        return "bird's eye chilli"
    if "sauce" in c:
        return "chilli sauce"
    if "paste" in c or "blended" in c or "kisar" in c or "boh" in c:
        return "chilli paste"
    if "powder" in c:
        return "chilli powder"
    if "flake" in c:
        return "chilli flakes"
    if "oil" in c:
        return "chilli oil"
    if "dried" in c or "kering" in c:
        return "dried chilli"
    # only colour / size / freshness words around "chilli": plain fresh chilli
    rest = re.sub(r"\b(chil+(?:l?i|ie|y)e?s?|cili|red|green|large|small|big|long|fresh|handfuls?)\b", " ", c)
    return "chilli" if not rest.strip() else canon


_HEADING = re.compile(r"^\s*(for the|for|untuk|bahan(?:-bahan)?)\b[^:]*:\s*$", re.IGNORECASE)
_HEADED = re.compile(r"^\s*(for the|for|untuk|bahan(?:-bahan)?)\b[^:]{1,40}:\s*(.+)$", re.IGNORECASE)


def normalize(raw: str, vocab: set[str]) -> tuple[str | None, str]:
    """Returns (canonical or None, method). method is the stage that decided."""
    if _HEADING.match(raw or ""):
        return None, "heading"  # "For the sambal:" is a section title, not an ingredient
    m = _HEADED.match(raw or "")
    if m:  # "For the chilli sauce: 3 tbsp chilli sauce" -> read the part after the colon
        raw = m.group(2)
    t = cut_chatter(strip_quantities(raw))
    if not t:
        return None, "empty"
    hit = lookup(t, vocab)
    if hit:
        return simplify(hit), "lookup"
    hit = fuzzy_match(t, vocab)
    if hit:
        return simplify(hit), "fuzzy"
    if len(t.split()) <= MAX_WORDS_UNMATCHED:
        return simplify(t), "kept"
    return None, "review"
