"""
Read-only API smoke test against a running backend (no data is created or changed).

Usage (from backend/, server running on :8000):
    python -m scripts.api_smoke_test [base_url] [username] [password]
Prints one line per test case: ID, feature, expected, actual, PASS/FAIL, time.
"""
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000/api/v1"
USER = sys.argv[2] if len(sys.argv) > 2 else "razif_kitchen"
PASS = sys.argv[3] if len(sys.argv) > 3 else "roticanai99"


class _Resp:
    def __init__(self, status, body):
        self.status_code = status
        self._body = body

    def json(self):
        return json.loads(self._body or "null")


class _Client:
    """Tiny stdlib HTTP client (no extra dependencies)."""

    def _req(self, method, path, params=None, json_body=None, headers=None):
        url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
        data = json.dumps(json_body).encode() if json_body is not None else None
        h = {"Content-Type": "application/json", **(headers or {})}
        req = urllib.request.Request(url, data=data, headers=h, method=method)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return _Resp(r.status, r.read().decode())
        except urllib.error.HTTPError as e:
            return _Resp(e.code, e.read().decode())

    def get(self, path, params=None, headers=None):
        return self._req("GET", path, params=params, headers=headers)

    def post(self, path, json=None, headers=None):
        return self._req("POST", path, json_body=json, headers=headers)

    def put(self, path, json=None, headers=None):
        return self._req("PUT", path, json_body=json, headers=headers)


c = _Client()
results = []


def case(tid, feature, expected, fn):
    t0 = time.perf_counter()
    try:
        ok, actual = fn()
    except Exception as e:  # noqa: BLE001
        ok, actual = False, f"error: {e!s:.60}"
    results.append((tid, feature, expected, actual, ok, time.perf_counter() - t0))


token = {}


def login_ok():
    r = c.post("/auth/login", json={"identifier": USER, "password": PASS})
    token["t"] = r.json().get("access_token", "")
    token["uid"] = (r.json().get("user") or {}).get("id")
    return r.status_code == 200 and bool(token["t"]), f"{r.status_code}, token issued"


def login_bad():
    r = c.post("/auth/login", json={"identifier": USER, "password": "wrong-password"})
    return r.status_code == 401, str(r.status_code)


def no_token():
    r = c.get("/profile/me")
    return r.status_code == 401, str(r.status_code)


def bad_token():
    r = c.get("/profile/me", headers={"Authorization": "Bearer not-a-real-token"})
    return r.status_code == 401, str(r.status_code)


def profile_me():
    r = c.get("/profile/me", headers={"Authorization": f"Bearer {token['t']}"})
    return r.status_code == 200, str(r.status_code)


def search():
    r = c.get("/recipes/search", params={"q": "ayam", "dataset_only": False})
    n = len(r.json()) if r.status_code == 200 else 0
    return r.status_code == 200 and n > 0, f"{r.status_code}, {n} recipes"


def search_malay():
    r = c.get("/recipes/search", params={"q": "santan", "dataset_only": False})
    n = len(r.json()) if r.status_code == 200 else 0
    return r.status_code == 200 and n > 0, f"{r.status_code}, {n} recipes"


def paging_unique():
    ids = []
    for p in range(1, 5):
        ids += [x["id"] for x in c.get("/recipes", params={"page": p}).json()]
    return len(ids) > 0 and len(ids) == len(set(ids)), f"{len(set(ids))}/{len(ids)} unique"


def detail_404():
    r = c.get("/recipes/99999999")
    return r.status_code == 404, str(r.status_code)


def edit_not_owner():
    my_id = token.get("uid")
    other = next((x for p in range(1, 6) for x in c.get("/recipes", params={"page": p}).json()
                  if x.get("contributor_id") not in (None, my_id)), None)
    if not other:
        return False, "no recipe by another user found"
    # ownership is checked before any change, so this request edits nothing
    body = {k: v for k, v in other.items() if k not in ("id", "all_ingredients", "contributor_id",
            "contributor_username", "saves_count", "comments_count", "created_at")}
    body["ingredients"] = other.get("all_ingredients") or other["ingredients"]
    r = c.put(f"/recipes/{other['id']}", json=body,
              headers={"Authorization": f"Bearer {token['t']}"})
    return r.status_code == 403, str(r.status_code)


def can_cook():
    r = c.post("/recipes/can-cook", json={"ingredients": ["chicken", "garlic", "onion", "egg", "rice", "chilli", "shallot", "soy sauce"]})
    return r.status_code == 200, f"{r.status_code}, {len(r.json())} recipes"


def match():
    r = c.post("/recipes/match", json={"ingredients": ["chicken", "garlic", "onion", "coconut milk"]})
    return r.status_code == 200 and len(r.json()) > 0, f"{r.status_code}, {len(r.json())} suggestions"


def at_home_bilingual():
    r = c.post("/recipes/ingredient-status", json={
        "lines": ["1/2 kotak santan pekat", "4 ulas bawang putih hiris", "2 biji telur"],
        "pantry": ["coconut milk", "garlic"], "shopping": []})
    s = [x["at_home"] for x in r.json()]
    return s == [True, True, False], f"at_home = {s}"


def egg_not_eggplant():
    r = c.post("/recipes/ingredient-status", json={"lines": ["1 eggplant"], "pantry": ["egg"], "shopping": []})
    s = r.json()[0]["at_home"]
    return s is False, f"eggplant at_home = {s}"


def similar():
    rid = c.get("/recipes", params={"page": 1}).json()[0]["id"]
    r = c.get(f"/recommendations/recipes/{rid}/similar")
    return r.status_code == 200, f"{r.status_code}"


def personalised():
    r = c.get("/recommendations/personalized", headers={"Authorization": f"Bearer {token['t']}"})
    return r.status_code == 200, str(r.status_code)


case("TC01", "Login, valid", "200 + JWT", login_ok)
case("TC02", "Login, wrong password", "401", login_bad)
case("TC03", "Protected route, no token", "401", no_token)
case("TC04", "Protected route, invalid token", "401", bad_token)
case("TC05", "Profile with token", "200", profile_me)
case("TC06", "Search 'ayam'", "200, results", search)
case("TC07", "Search Malay 'santan'", "200, results", search_malay)
case("TC08", "Feed pages 1-4", "no duplicates", paging_unique)
case("TC09", "Missing recipe", "404", detail_404)
case("TC10", "Edit someone else's recipe", "403", edit_not_owner)
case("TC11", "Can cook now", "200", can_cook)
case("TC12", "Almost ready (match)", "200, results", match)
case("TC13", "At-home check, Malay lines", "[T, T, F]", at_home_bilingual)
case("TC14", "'egg' vs 'eggplant'", "not at home", egg_not_eggplant)
case("TC15", "Similar recipes (Jaccard)", "200", similar)
case("TC16", "Personalised recommendations", "200", personalised)

print(f"{'ID':<6}{'Feature':<32}{'Expected':<18}{'Actual':<30}{'Result':<7}{'Time':>7}")
for tid, f, e, a, ok, t in results:
    print(f"{tid:<6}{f:<32}{e:<18}{a:<30}{'PASS' if ok else 'FAIL':<7}{t:>6.2f}s")
print(f"\n{sum(r[4] for r in results)}/{len(results)} passed")
