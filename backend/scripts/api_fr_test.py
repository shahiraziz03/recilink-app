"""
Checks for the functional requirements added in AP2 (ratings, account,
dashboard stats, grocery suggestions, diet filtering, filters, password reset).

Usage (from backend/, server running on :8000):
    python -m scripts.api_fr_test [base_url] [username] [password]

Side effects, all reverted or harmless: rates one recipe (then restores or
removes the rating), changes the account email and password and
changes them back, and requests a reset code for a non-existent email.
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
        self.status_code, self._body = status, body

    def json(self):
        return json.loads(self._body or "null")


class _Client:
    """Tiny stdlib HTTP client (no extra dependencies)."""

    def _req(self, method, path, params=None, json_body=None, headers=None):
        url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
        data = json.dumps(json_body).encode() if json_body is not None else None
        req = urllib.request.Request(url, data=data, method=method,
                                     headers={"Content-Type": "application/json", **(headers or {})})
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


def case(tid, fr, feature, fn):
    t0 = time.perf_counter()
    try:
        ok, actual = fn()
    except Exception as e:  # noqa: BLE001
        ok, actual = False, f"error: {e!s:.70}"
    results.append((tid, fr, feature, actual, ok, time.perf_counter() - t0))


login = c.post("/auth/login", json={"identifier": USER, "password": PASS}).json()
TOKEN = login["access_token"]
ME = login["user"]
H = {"Authorization": f"Bearer {TOKEN}"}
PANTRY = ["chicken", "garlic", "onion", "egg", "rice", "chilli", "shallot", "soy sauce", "ginger"]
RID = c.get("/recipes", params={"page": 1}).json()[0]["id"]


def rating():
    before = c.get(f"/social/recipes/{RID}/rating", headers=H).json()
    r1 = c.put(f"/social/recipes/{RID}/rating", json={"stars": 4}, headers=H).json()
    r2 = c.put(f"/social/recipes/{RID}/rating", json={"stars": 5}, headers=H).json()
    if before["my_rating"]:
        c.put(f"/social/recipes/{RID}/rating", json={"stars": before["my_rating"]}, headers=H)
    else:
        c._req("DELETE", f"/social/recipes/{RID}/rating", headers=H)
    ok = r1["my_rating"] == 4 and r2["my_rating"] == 5 and r2["count"] == max(before["count"], 1)
    return ok, f"4 then 5 -> mine={r2['my_rating']}, count={r2['count']}"


def rating_bad():
    r = c.put(f"/social/recipes/{RID}/rating", json={"stars": 6}, headers=H)
    return r.status_code == 422, str(r.status_code)


def rating_anon():
    r = c.put(f"/social/recipes/{RID}/rating", json={"stars": 3})
    return r.status_code == 401, str(r.status_code)


def email_change():
    old = ME["email"]
    new = f"fr13test{int(time.time())}@example.com"
    r1 = c.put("/profile/account", json={"email": new}, headers=H).json()
    r2 = c.put("/profile/account", json={"email": old}, headers=H).json()
    return r1["email"] == new and r2["email"] == old, f"changed and restored ({r1['email']})"


def email_taken():
    others = [u for u in c.get(f"/social/users/{ME['id']}/followers").json()] or []
    # any other account's email works; fall back to registering nothing
    r = c.put("/profile/account", json={"email": "not-an-email"}, headers=H)
    return r.status_code == 422, f"invalid email -> {r.status_code}"


def password_change():
    tmp = PASS + "_tmp"
    bad = c.put("/profile/password", json={"current_password": "wrong", "new_password": tmp}, headers=H)
    ok1 = c.put("/profile/password", json={"current_password": PASS, "new_password": tmp}, headers=H)
    back = c.put("/profile/password", json={"current_password": tmp, "new_password": PASS}, headers=H)
    return (bad.status_code == 400 and ok1.status_code == 200 and back.status_code == 200,
            f"wrong current={bad.status_code}, change={ok1.status_code}, restore={back.status_code}")


def stats():
    r = c.get("/profile/stats", headers=H).json()
    keys = {"saved_count", "top_ingredient", "favourite_cuisine", "cooking_streak", "main_ingredients"}
    return keys <= set(r), f"saved={r['saved_count']}, top={r['top_ingredient']}, fav={r['favourite_cuisine']}"


def stats_filter():
    allr = c.get("/profile/stats", headers=H).json()
    if not allr["cuisines"]:
        return True, "no cuisines yet"
    cu = allr["cuisines"][-1]["name"]
    r = c.get("/profile/stats", params={"cuisine": cu}, headers=H).json()
    ok = r["cuisine_filter"] == cu and r["saved_count"] + r["posted_count"] <= allr["saved_count"] + allr["posted_count"]
    return ok, f"{cu}: saved={r['saved_count']} (all {allr['saved_count']})"


def grocery():
    r = c.post("/recipes/grocery-suggestions", json={"ingredients": PANTRY, "shopping": ["tomato"], "dietary": []})
    s = r.json()
    ranked = all(s[i]["unlocks"] >= s[i + 1]["unlocks"] for i in range(len(s) - 1))
    fields = all({"name", "category", "unlocks"} <= set(x) for x in s)
    return r.status_code == 200 and len(s) > 0 and ranked and fields, \
        f"{len(s)} items, top: {s[0]['name']} unlocks {s[0]['unlocks']} ({s[0]['category']})" if s else "none"


def grocery_empty():
    r = c.post("/recipes/grocery-suggestions", json={"ingredients": []})
    return r.status_code == 200 and r.json() == [], f"{r.status_code}, {r.json()}"


def diet_vegetarian():
    body = {"ingredients": PANTRY + ["beef", "prawn", "fish"]}
    allm = c.post("/recipes/match", json={**body, "dietary": []}).json()
    veg = c.post("/recipes/match", json={**body, "dietary": ["Vegetarian"]}).json()
    meat = ("chicken", "ayam", "beef", "daging", "prawn", "udang", "fish", "ikan")
    meaty_all = [m for m in allm if any(w in m["title"].lower() for w in meat)]
    meaty_veg = [m for m in veg if any(w in m["title"].lower() for w in meat)]
    return bool(meaty_all) and not meaty_veg, f"meat titles: no filter={len(meaty_all)}, vegetarian={len(meaty_veg)}"


def diet_profile_default():
    # no "dietary" in the body: the server uses the saved profile preferences
    r = c.post("/recipes/match", json={"ingredients": PANTRY}, headers=H)
    return r.status_code == 200, str(r.status_code)


def match_relevance():
    m = c.post("/recipes/match", json={"ingredients": PANTRY, "dietary": []}).json()
    ok = bool(m) and all("match_percent" in x and "cuisine" in x for x in m)
    return ok, f"first: {m[0]['match_percent']}% {m[0]['cuisine']}" if m else "none"


def filter_time():
    r = c.get("/recipes/search", params={"max_time": 20, "cuisine": "Malaysian"}).json()
    ok = all(0 < (x.get("prep_time") or 0) + (x.get("cook_time") or 0) <= 20 and x["cuisine"] == "Malaysian" for x in r)
    return ok, f"{len(r)} Malaysian recipes <= 20 min"


def forgot_unknown():
    r = c.post("/auth/forgot-password", json={"email": "nobody-here@example.com"})
    return r.status_code == 200, str(r.status_code)


def reset_bad_code():
    r = c.post("/auth/reset-password", json={"email": ME["email"], "code": "000000", "new_password": "whatever1"})
    return r.status_code == 400, str(r.status_code)


def username_change():
    old = ME["username"]
    tmp = old + "_t"
    r1 = c.put("/profile/account", json={"username": tmp}, headers=H).json()
    r2 = c.put("/profile/account", json={"username": old}, headers=H).json()
    return r1.get("username") == tmp and r2.get("username") == old, f"changed and restored ({r1.get('username')})"


def search_ranked():
    r = c.get("/recipes/search", params={"q": "nasi"}).json()
    titles = [x["title"].lower() for x in r]
    first_ing_only = next((i for i, t in enumerate(titles) if "nasi" not in t), len(titles))
    ranked = all("nasi" not in t for t in titles[first_ing_only:])
    starts = titles[0].startswith("nasi") if titles else False
    return bool(r) and ranked and starts, f"{len(r)} results, first: {r[0]['title'][:28]}" if r else "none"


def search_ingredient():
    r = c.get("/recipes/search", params={"q": "serai"}).json()
    by_ing = [x for x in r if "serai" not in x["title"].lower()]
    return len(by_ing) > 0, f"{len(r)} results, {len(by_ing)} matched by ingredient"


def _multipart(path, filename, ctype, body, headers=None):
    boundary = "----recilinktest"
    crlf = "\r\n"
    head = (f"--{boundary}{crlf}"
            f'Content-Disposition: form-data; name="file"; filename="{filename}"{crlf}'
            f"Content-Type: {ctype}{crlf}{crlf}")
    data = head.encode() + body + f"{crlf}--{boundary}--{crlf}".encode()
    req = urllib.request.Request(BASE + path, data=data, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def upload_needs_login():
    code = _multipart("/uploads", "a.png", "image/png", b"x")
    return code == 401, str(code)


def upload_rejects_text():
    code = _multipart("/uploads", "a.txt", "text/plain", b"hello", headers=H)
    return code == 400, str(code)


case("FT01", "FR37", "Rate 1-5, re-rate updates", rating)
case("FT02", "FR37", "Rating out of range", rating_bad)
case("FT03", "FR37", "Rating without login", rating_anon)
case("FT04", "FR13", "Change email", email_change)
case("FT05", "FR13", "Reject invalid email", email_taken)
case("FT06", "FR14", "Change password (checks current)", password_change)
case("FT07", "FR55", "Personal statistics", stats)
case("FT08", "FR57", "Statistics filtered by cuisine", stats_filter)
case("FT09", "FR45-48", "Grocery suggestions ranked by unlocks", grocery)
case("FT10", "FR47", "Empty pantry gives no suggestions", grocery_empty)
case("FT11", "FR40", "Vegetarian filter", diet_vegetarian)
case("FT12", "FR19", "Saved preferences applied", diet_profile_default)
case("FT13", "FR43", "Match shows relevance + cuisine", match_relevance)
case("FT14", "FR21", "Filter by cuisine + time", filter_time)
case("FT15", "FR07", "Forgot password, unknown email", forgot_unknown)
case("FT16", "FR07", "Reset with wrong code", reset_bad_code)
case("FT17", "FR11", "Change username", username_change)
case("FT18", "FR23", "Search ranked by relevance", search_ranked)
case("FT19", "FR22", "Search finds ingredient matches", search_ingredient)
case("FT20", "FR29", "Photo upload needs login", upload_needs_login)
case("FT21", "FR29", "Upload rejects non-images", upload_rejects_text)

print(f"{'ID':<6}{'FR':<9}{'Feature':<38}{'Actual':<46}{'Result':<7}{'Time':>7}")
for tid, fr, f, a, ok, t in results:
    print(f"{tid:<6}{fr:<9}{f:<38}{a[:45]:<46}{'PASS' if ok else 'FAIL':<7}{t:>6.2f}s")
print(f"\n{sum(r[4] for r in results)}/{len(results)} passed")
