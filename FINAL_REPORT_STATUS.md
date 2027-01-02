# ReciLink: status for the FINAL report

Audit of the project as it is on **2027-01-01**, against **"ReciLink FYP 1 Report.pdf"** (106 PDF pages, in Downloads).

> **Update (same day, after the audit):** FR25, FR34 and FR40 were fixed on mobile and tested with temporary data that was then removed; two backend bugs found by that test were fixed (recipe delete failed when the recipe had a post; deleted recipes left a node in the graph). Changed rows are marked **(updated)**. Work is committed and pushed on `ktest-merge-shahir`.

**How to read this file**
- **VERIFIED** = I ran it, or read the current code; the command or file path is given.
- **NOT VERIFIED** = not checked, with the reason.
- **NOT RUN** = a test that was not run because it would change real data, or needs a phone or people.
- Page numbers are **PDF page numbers**, taken from the extracted text. The printed page numbers may differ by a page or two.
- Nothing in the code, database or settings was changed by this audit. Every test run was read-only. No passwords, keys, connection strings or real users' personal data are included; user accounts are given as counts.

---

## 1. Snapshot

| Item | Value | |
|---|---|---|
| Date | 2027-01-01 | VERIFIED (`date`) |
| Working copy | `C:\Users\anuar\Documents\recilink-app` | VERIFIED |
| Branch | `ktest-merge-shahir`, **pushed** to `origin/ktest-merge-shahir` **(updated)** | VERIFIED (`git push -u origin ktest-merge-shahir`) |
| Commits since the audit | `ab45255` backend, `8ba1311` mobile, `44b4c3c` evaluation kit + this file, then the FR25/FR34/FR40 commit (see `git log`) **(updated)** | VERIFIED (`git log`) |
| Audited commit | `8afc580` 2026-12-31 "Merge shahir into ktest: combine web and mobile backend changes" | VERIFIED (`git log -1`) |
| Uncommitted, tracked | 19 files changed (+9,686 / −8,123 lines; most of that is the regenerated `backend/scripts/ingredient_mapping.json`) | VERIFIED (`git status`, `git diff --stat`) |
| Uncommitted, new files | `backend/app/core/streak.py`, `backend/app/services/ingredient_parser.py`, `backend/app/services/similarity.py`, `backend/scripts/backfill_ingredient_details.py`, `backend/scripts/parser_eval_sample.py`, `backend/scripts/parser_eval_score.py`, `backend/scripts/ingredient_parse_review.json`, `backend/tests/`, `backend/evaluation/`, `frontend-mobile/src/components/` (ListEditor), `frontend-mobile/src/screens/DashboardScreen.tsx`, `frontend-mobile/src/screens/FollowListScreen.tsx`, plus notes (`HANDOFF.md`, `PRODUCT.md`, `VIVA_NOTES.md`, a screenshot, a slides prompt) | VERIFIED (`git status`) |

**(updated)** All work is now committed and pushed. Personal notes (`HANDOFF.md`, `VIVA_NOTES.md`, `PRODUCT.md`, a slides prompt, a screenshot) were **deliberately left uncommitted**; `HANDOFF.md` contains a demo password.

**Secrets already in the public repository history (committed before 2026-12-31, not by this work):** a Neo4j password for the *old, deleted* Aura instance in `notebooks/recilinkdummy_graph.ipynb` (and its checkpoint), and a demo-account password in `backend/scripts/api_smoke_test.py`, `api_fr_test.py` and `jupyter/recilink_dataset.json`. VERIFIED (`git grep`). Removing them needs a history rewrite and a force push (affects Shahir); not done.

### Who built what (from git; uncommitted work has no author in git)

| Area | Commits by Shahir | Commits by Qamarul | Notes |
|---|---|---|---|
| `frontend-web/src` | 35 | 0 | Web app: Shahir only |
| `frontend-mobile/src` | 5 | 9 | Mobile app: mostly Qamarul (Shahir's 5 are early commits) |
| `backend/app/routers` | 30 | 8 | Shared backend |
| `backend/app/services` | 0 | 4 | Canonical ingredients, diet rules, normaliser: Qamarul |
| `backend/app/core` | 11 | 4 | Shared |
| `backend/scripts` | 11 | 5 | For You and link-prediction scripts mostly Shahir; ingredient normalisation and evaluation of ingredient recommendations Qamarul |
| `notebooks` | 2 | 0 | Shahir |
| `tiktok-scraper` | 0 | 1 | Qamarul |
| All branches | 75 (two e-mail addresses) | 17 | VERIFIED (`git log --all --format=%ae`, `git log -- <path>`) |

Uncommitted work in this copy was made in Qamarul's working copy (not yet attributable in git).

---

## 2. Functional requirements (report section 5.3, PDF pp. 57–61)

"Evidence" = where it is in the **current code**. Mobile paths are under `frontend-mobile/src/screens/`, backend paths under `backend/app/`. The web app (Shahir's) was checked only where a row says so.

| ID | Exact report wording | Status | Evidence (VERIFIED unless marked) | Report change needed |
|---|---|---|---|---|
| FR01 | The system shall allow new users to register with a username, email, and password | Met | `RegisterScreen.tsx`; `routers/auth.py` `POST /auth/register` | None |
| FR02 | The system shall prompt the user to fill in all required fields during registration | Met | `RegisterScreen.tsx:17` empty-field check | None |
| FR03 | The system shall validate that the username and email address are unique before creating an account | Met | `routers/auth.py` register checks both; PostgreSQL unique indexes on `users.email` and `users.username` (read from `pg_indexes`) | None |
| FR04 | The system shall notify the user once registration is successful | Met | `RegisterScreen.tsx:45` "Account created" alert | None |
| FR05 | The system shall allow registered users to log in using their username and password | Met | `LoginScreen.tsx:96`; smoke test TC01 PASS | Say "username **or email**" (the API takes either) |
| FR06 | The system shall display an error message if the user enters invalid login credentials | Met | `LoginScreen.tsx` catch → "Couldn't sign in" with the server message; smoke TC02 (401) PASS | None |
| FR07 | The system shall allow users to reset their password via a registered email address | Met **(updated 2027-01-02)** | SMTP (Gmail) configured in `backend/.env` and on Render; flow `POST /auth/forgot-password` → 6-digit code by e-mail → `POST /auth/reset-password` (`routers/auth.py`). Qam reset his own password from the phone: 2 codes marked `used=True`, 0 wrong attempts (`password_resets`, read 2027-01-02). Error cases tested: unknown e-mail → 200 (no account disclosure), bad e-mail → 422, code never sent → 400 | Describe a 6-digit code, not a link (UC-3) |
| FR08 | The system shall allow users to log out of their account | Met | `ProfileScreen.tsx` logout | None |
| FR09 | The system shall display a confirmation prompt before logging the user out | Met | `ProfileScreen.tsx:275` "Log out" confirmation | None |
| FR10 | The system shall allow users to view their current account information including profile photo, username, bio, and email address | Met | `ProfileScreen.tsx` (avatar, username, bio; email in account settings, line 183) | None |
| FR11 | The system shall allow users to update their username and bio | Met | `ProfileScreen.tsx:235` → `PUT /profile/account`; bio via `PUT /profile/me` | None |
| FR12 | The system shall allow users to update their profile photo | Met | `ProfileScreen.tsx` `uploadImage` → `POST /uploads` (Cloudinary) | Cloudinary is no longer "planned" |
| FR13 | The system shall allow users to change their email address | **Partial** | Mobile: `ProfileScreen.tsx:236` sends email to `PUT /profile/account` (`routers/profile.py`). Web: email is **read-only** (`frontend-web/src/pages/Settings.jsx:553`) | State "on mobile", or add it to web |
| FR14 | The system shall allow users to change their password by verifying their current password first | Met | `ProfileScreen.tsx:255` → `PUT /profile/password` checks the current password (`routers/profile.py`); new rule of at least 8 characters (`core/account_rules.py`) | Mention the 8-character rule |
| FR15 | The system shall display the email address as read-only for users who registered via Google | **Not met** | No Google sign-in anywhere (`grep -ri google frontend-mobile/src` finds nothing in code) | Move to future work, or remove with FR15 from UC-1 / UC-2 |
| FR16 | The system shall allow users to view their current dietary preferences and frequently used ingredients | Met | `ProfileScreen.tsx:142` loads both; edit profile sheet shows them | None |
| FR17 | The system shall allow users to set dietary preferences including halal, vegetarian, and allergen-free | Met | Options `ProfileScreen.tsx` `DIET_OPTIONS` (Halal, Vegetarian, Vegan, Plant-Based, Gluten-Free, Keto, Nut-Free, Dairy-Free, Shellfish-Free); every option has a rule in `services/dietary.py` `RULES`; rule checks run in this audit (peanuts blocked by Nut-Free, coconut milk allowed, butter blocked by Dairy-Free, belacan blocked by Shellfish-Free) | Define "allergen-free" as nut-, dairy- and shellfish-free (plus gluten-free) |
| FR18 | The system shall allow users to update their frequently used ingredients by adding or removing ingredient entries | Met | `ProfileScreen.tsx` `editUsual` add/remove, saved with `PUT /profile/me` | None |
| FR19 | The system shall save and apply dietary preference changes to future recipe recommendations | Met | Saved diet is the default in Pantry match, can-cook and grocery (`routers/recipes.py` `_diet_rules`), Similar recipes and For You (`core/dietary.py` `passes_dietary_filter`, `routers/posts.py` `_dietary_prefs`) | Note: mobile Home browse and search do not apply the saved diet (they are not recommendations) |
| FR20 | The system shall allow users to browse all available recipes | Met | `GET /recipes`; mobile Home and Recipes screens | Report table labels FR20 as "UC-6"; should be UC-7 |
| FR21 | The system shall allow users to filter recipes by cuisine type, difficulty level, cooking time, and tags | Met | `HomeScreen.tsx:297` (cuisine, difficulty, `max_time`, tag) → `GET /recipes/search` | None |
| FR22 | The system shall allow users to search for recipes by entering ingredients or keywords | Met | `GET /recipes/search` searches title, description and ingredients (`routers/recipes.py`, `core/search.py`); smoke TC06 ("ayam", 64 results) and TC07 ("santan", 13) PASS | None |
| FR23 | The system shall display matching recipes ranked by relevance | Met | `core/search.py` `search_rank`, applied in `search_recipes` | None |
| FR24 | The system shall display full recipe details including recipe name, cuisine, contributor username, difficulty level, preparation time, cooking time, ingredients list, and cooking steps | Met | `RecipeDetailScreen.tsx` (contributor_username, facts, ingredients, steps); parsed amounts and a servings scaler added | Mention structured amounts and scaling |
| FR25 | The system shall display an error message and provide a retry option if the recipe fails to load | Met **(updated)** | Mobile `RecipeDetailScreen.tsx`: 404 → "Recipe not found"; no connection, timeout or server error → "Couldn't load this recipe" with **Try again** (`loadRecipe`). Classification tested with the app's axios: 404 → not_found, unreachable → failed, timeout → failed, retry → 200 (test D-03). Web distinguishes failures (`RecipeDetail.jsx:309`). Phone UI NOT RUN | None |
| FR26 | The system shall allow users to save a recipe to their personal bookmarks | Met | `RecipeDetailScreen.tsx:117` → `POST /social/recipes/{id}/save` | None |
| FR27 | The system shall allow users to remove a recipe from their bookmarks | Met | Same endpoint toggles (save/unsave) | Describe as a toggle (see UC-10) |
| FR28 | The system shall allow any authenticated user to post a recipe to the community | Met | `PostScreen.tsx` → `POST /recipes` then `POST /posts` | None |
| FR29 | The system shall allow users to upload a cover photo when posting a recipe | Met | `PostScreen.tsx` `uploadImage` (Cloudinary) | None |
| FR30 | The system shall require users to fill in recipe name, cuisine, difficulty, preparation time, cooking time, ingredients list, and cooking steps before posting | Met | `PostScreen.tsx:53–62` checks name, ingredients, steps, cover photo, cuisine, difficulty, prep time, cook time | Add "cover photo" (also required) |
| FR31 | The system shall save the posted recipe to the recipe database upon successful submission | Met | `routers/recipes.py` `create_recipe` (PostgreSQL + Neo4j sync) | None |
| FR32 | The system shall display the recipe owner's username on each posted recipe | Met | `CommunityScreen.tsx` author row (`posted_by.username`); recipe page shows contributor | None |
| FR33 | The system shall allow users to edit their own posted recipes | Met | `EditRecipeScreen.tsx:70` → `PUT /recipes/{id}` | None |
| FR34 | The system shall allow users to delete their own posted recipes | Met **(updated)** | Mobile: "Delete recipe" with a confirmation on `EditRecipeScreen.tsx` (reachable only for own recipes) → `DELETE /recipes/{id}`; the backend now removes the recipe's posts first (`routers/recipes.py` `delete_recipe`) and the graph nodes (`cleanup_deleted_recipe_in_neo4j`). Web: `Community.jsx:345` → `DELETE /posts/{id}`. End-to-end test C-04 PASS | None |
| FR35 | The system shall only display edit and delete options on recipes owned by the logged-in user | Met | Mobile compares owner with `currentUserId` (`RecipeDetailScreen.tsx`); backend returns 403 for others (smoke TC10 PASS) | None |
| FR36 | The system shall allow users to comment on a recipe post | Met | `RecipeDetailScreen.tsx:141` `/social/recipes/{id}/comments` | None |
| FR37 | The system shall allow users to rate a recipe from 1 to 5 stars | Met | `RecipeDetailScreen.tsx:95` `/social/recipes/{id}/rating`; table `recipe_ratings` | Add `recipe_ratings` to 3.3.3 |
| FR38 | The system shall allow users to update their existing rating on a recipe | Met | `PUT /social/recipes/{id}/rating` upserts (unique user_id + recipe_id) | None |
| FR39 | The system shall allow users to select ingredients they currently have on hand | Met | Pantry (`ShoppingListScreen.tsx`) → `POST /recipes/match` and `/can-cook` | None |
| FR40 | The system shall allow users to specify dietary preferences for filtering recommendations | Met **(updated)** | Mobile Pantry: "Diet for these results" chips (`ShoppingListScreen.tsx`, shared list `src/diets.ts`), starting from the saved profile diet; sent as `dietary` to `/recipes/match`, `/can-cook` and `/grocery-suggestions`. Test R-03: Vegetarian swaps 6 of 12 results, 0 of 12 break the diet. Web Recommendations reads and offers diet filters (`Recommendations.jsx:296`) | None |
| FR41 | The system shall disable the recommendation button until at least one ingredient is selected | **Partial** | There is **no button**: results update as ingredients are picked; with none picked, nothing is shown | Reword to "results appear as soon as one ingredient is selected" |
| FR42 | The system shall generate a ranked list of personalised recipe recommendations based on the user's ingredient input | Met | `routers/recipes.py` `match_recipes` (fewest missing, then share covered) | See section 7 for the exact method |
| FR43 | The system shall display each recommendation with recipe name, cuisine type, and match relevance | Met | `match_percent`, `cuisine` in `MatchSuggestion`; shown in `ShoppingListScreen.tsx` | None |
| FR44 | The system shall display a message if no recipes match the user's input | Met | `ShoppingListScreen.tsx:560` "No recipes match your pantry yet" | None |
| FR45 | The system shall identify missing ingredients based on the user's current ingredient profile | Met | `POST /recipes/grocery-suggestions` (`routers/recipes.py` `grocery_suggestions`) | "Ingredient profile" = the pantry list on the phone (see UC-16) |
| FR46 | The system shall rank missing ingredients by the number of additional recipes they would unlock | Met | Same function: ranked by `unlocks`, then `closer` | None |
| FR47 | The system shall display a message if no missing ingredients are identified | Met | `ShoppingListScreen.tsx:578` branch for an empty `toBuy` list | None |
| FR48 | The system shall display each suggested ingredient with its name, category, and recipe unlock count | Met | `ToBuy` type (name, category, unlocks) `ShoppingListScreen.tsx:17`; category from `services/dietary.py` `category()` | None |
| FR49 | The system shall allow users to add suggested ingredients to their shopping list | Met | `ShoppingListScreen.tsx` `addToShoppingList` | None |
| FR50 | The system shall allow users to add ingredients manually to the shopping list | Met | `ShoppingListScreen.tsx:289` `addItem` | None |
| FR51 | The system shall allow users to mark ingredients as bought | Met | `ShoppingListScreen.tsx:298` `toggleItem` | None |
| FR52 | The system shall allow users to remove ingredients from the shopping list | Met | `ShoppingListScreen.tsx:352` `removeItem` | None |
| FR53 | The system shall allow users to clear all completed items from the shopping list | Met | `ShoppingListScreen.tsx:355` "Clear completed" | None |
| FR54 | The system shall display an interactive ingredient-recipe relationship graph | Met | Mobile `DashboardScreen.tsx:331` ("Your ingredient graph"); web `frontend-web/src/pages/Dashboard.jsx` | New screenshots needed |
| FR55 | The system shall display the user's personal cooking statistics including saved recipes, top ingredient, and favourite cuisine | Met | `GET /profile/stats` (`routers/dashboard.py`); `DashboardScreen.tsx` stat cards | None |
| FR56 | The system shall display the user's cooking streak | Met | `DashboardScreen.tsx:312` streak card and Profile streak card; stale streaks shown as 0 (`core/streak.py`) | None |
| FR57 | The system shall allow users to filter the dashboard by cuisine or ingredient | Met | `DashboardScreen.tsx:197` `pickCuisine`, ingredient chips `pickIngredient` | None |

### Totals (VERIFIED against code as above)
- **Met: 54** **(updated, was 50)**
- **Partial: 2**: FR13, FR41 **(updated: FR07, FR25, FR34, FR40 now met)**
- **Not met: 1**: FR15

### The earlier audit's "6 partial FRs"
The earlier audit (in the chat on 2027-01-01, before the quick fixes) **said 6 partial, but its table listed only 4**: **FR07, FR17, FR41, FR56** (and FR15 as not met). The count of 6 was a mistake in that summary; there is no other pair I can identify. Status now:

| FR | Then | Now | Why |
|---|---|---|---|
| FR07 | Partial | **Partial** | SMTP still not configured |
| FR17 | Partial | **Met** | Nut-, dairy- and shellfish-free rules added; Mediterranean (no rule) removed from mobile |
| FR41 | Partial | **Partial** | Design has no button (wording issue) |
| FR56 | Partial | **Met** | Streak added to the mobile Dashboard |

This audit found **4 partial FRs the earlier one missed**: FR13 (web email read-only), FR25 (no retry on mobile), FR34 (no delete on mobile), FR40 (no on-screen diet choice on mobile).

---

## 3. Non-functional requirements (report section 5.4, PDF pp. 61–62)

Performance measured in this audit: backend on the audit PC (AMD Ryzen 5 5500, 6 cores, 31.9 GB RAM, Windows 11 Pro), requests from the same PC (no tunnel), databases in the cloud (Supabase PostgreSQL 17.11 and Neo4j Aura 5.27, Asia-Pacific region). Warm server, 5 runs each.

| ID | Exact wording | Target | Measured result | How measured | Result |
|---|---|---|---|---|---|
| NFR-01 | The system shall display recipe recommendations within 3 seconds of the user submitting an ingredient input under normal network conditions | ≤ 3 s | Pantry almost-ready avg 0.39 s (max 0.47); can-cook 0.38 (0.42); grocery 0.37 (0.38); web ingredient recs 0.08 (0.23); For You recipes 0.71 (0.91); Similar 1.27 (1.46). **For You feed page avg 6.37 s, max 8.84 s** | Python `urllib` timing, 5 runs per endpoint, section 8d | **Pass** for ingredient-input recommendations (what NFR-01 names). **Fail** for the For You feed (not ingredient input, but a recommendation screen) |
| NFR-02 | The system shall be available 99% of the time excluding scheduled maintenance periods | 99% | **(updated 2027-01-02)** Backend hosted on Render free plan at `recilink-app.onrender.com` (`render.yaml`); `/health` healthy, smoke test 16/16 against it. Free plan sleeps after 15 min idle (first request 34–40 s); an uptime ping is recommended. Availability over time not measured | Health checks + smoke test | **Not tested** (deployed; uptime not yet measured) |
| NFR-03 | The system shall support a minimum of 100 concurrent users without degradation in response time | 100 users | — | NOT RUN: a 100-user load test against the shared production free-tier database could disrupt it; needs a hosted staging copy | **Not tested** |
| NFR-04 | The system shall be accessible on both iOS and Android mobile platforms via the React Native application and on web browsers via the React.js application | iOS, Android, web | Expo config has `ios`, `android`, `web` sections (`frontend-mobile/app.json`); Android bundle builds (`npx expo export --platform android`, run 2027-01-01 before the audit). No device test in this audit | Config review | **Not tested** on devices |
| NFR-05 | The system shall encrypt all user passwords using a hashing algorithm before storing them in the database | Hashed | bcrypt with salt (`backend/app/core/security.py:21`); `users.hashed_password` column | Code review | **Pass** |
| NFR-06 | The system shall use JWT token-based authentication to maintain secure user sessions | JWT | PyJWT tokens, 24 h expiry (`core/security.py:17,30`); smoke TC03/TC04 (no or invalid token → 401) | Smoke test + code | **Pass** |
| NFR-07 | The system shall ensure that users can only edit or delete recipes they have posted themselves | Owner only | Smoke TC10: editing someone else's recipe → 403 | Smoke test | **Pass** (delete ownership: code review of `routers/recipes.py`/`posts.py`, not executed) |
| NFR-08 | The application interface shall be intuitive enough for a first-time user to navigate and request a recipe recommendation without external guidance | Usability | No usability test or SUS data exists (section 8h) | — | **Not tested** |
| NFR-09 | The system shall maintain consistent UI design across all screens including typography, color scheme, and navigation patterns | Consistent | Mobile uses one token set (`frontend-mobile/src/theme.ts`) and shared components (`src/ui.tsx`). Web uses its own palette; the two apps do not share one design | Code review | **Pass** within each app (visual check NOT RUN) |
| NFR-10 | The system shall save a newly posted recipe to the recipe database within 5 seconds of successful submission | ≤ 5 s | Not re-run in this audit (it writes data). Measured earlier on 2027-01-01: **5.82 s before** the sync fix, **1.70 s after** (1 run each, create + delete of a test recipe); edit 1.23 s, delete 1.31 s | Earlier timed API calls (not this audit) | **Pass, NOT VERIFIED in this audit** (single earlier run) |
| NFR-11 | The system shall be maintainable and modular to allow independent updates to the recommendation engine without affecting the frontend | Modular | Recommendation logic in `backend/app/services/*` and `app/db/neo4j.py`; apps only call HTTP endpoints; the similarity method was replaced on 2027-01-01 with no app change (`services/similarity.py`) | Code review | **Pass** |
| NFR-12 | All API endpoints shall return appropriate HTTP status codes and error messages to support debugging and future development | Status codes | Smoke: 401 (TC02–04), 404 (TC09), 403 (TC10); register with a 5-character password → 400 "Password must be at least 8 characters" (run in this audit) | Smoke test + curl | **Pass** (not every one of the 55 endpoints exercised) |

**NFR totals: Pass 6** (05, 06, 07, 09, 11, 12), **Pass with caveat 2** (01 ingredient-input only, 10 not re-run), **Fail 0 outright** (01's For You feed fails), **Not tested 4** (02, 03, 04, 08).

---

## 4. Use cases (report section 5.2, PDF pp. 44–56)

"Matches" compares the report's flows with the current mobile app and API. VERIFIED by code reading unless noted.

| UC | Main flow | Alternative flows | Exception flows | What differs |
|---|---|---|---|---|
| UC-1 Register | Matches | "Sign up with Google": **not implemented**. "Password does not meet requirements": matches (8-character rule, backend 400, mobile check). "Confirm password mismatch": matches | Empty fields: matches. Duplicate email or username: matches | Remove or defer the Google flow |
| UC-2 Login | Matches (username **or email**) | "Continue with Google": **not implemented** | Invalid credentials: matches (TC02) | Google flows |
| UC-3 Forgot Password | Differs: a **6-digit code** (valid for a short time, limited attempts) instead of a reset **link**; no separate reset page (a sheet on Login); e-mail sent only with SMTP configured | "Did not receive e-mail → resend / check spam": not verified in UI (NOT VERIFIED) | Unknown e-mail: the API answers 200 for privacy, no error shown (differs). Weak new password: matches | Rewrite steps 4–6 for the code flow |
| UC-4 Logout | Matches (confirmation prompt) | Cancel: matches | — | None |
| UC-5 Manage Account | Matches on mobile (username, bio, photo, email, password with current-password check) | Cancel discards changes: matches (edit sheet Cancel) | Invalid input → error: matches | Email change is mobile only |
| UC-6 Dietary Preferences | Matches; options are Halal, Vegetarian, Vegan, Plant-Based, Gluten-Free, Keto, Nut-Free, Dairy-Free, Shellfish-Free | Cancel: matches | — | Update the option list |
| UC-7 Browse Recipes | Differs: default order is **newest first**, not "number of saves" (`routers/recipes.py` `get_recipes`, `order_by(created_at desc)`) | Select recipe → View details: matches (report says "UC-8: View Recipe Details", should be UC-9) | No filter matches → message: present in search UI (not re-checked in detail) | Fix the default-order wording and the UC number |
| UC-8 Search Recipes | Matches (title, description, ingredients; ranked by relevance) | Multiple ingredients: differs: **every word must match** (AND), ranked by relevance, not "at least one ingredient, ranked by number matched" (`search_recipes`) | Empty search → "all recipes by popularity": differs (newest first). No match → message: matches on Community (new "No posts match" state); Home NOT VERIFIED | Update, and remove the "//needed or not" note left in the report text (PDF p. 49) |
| UC-9 View Recipe Details | Matches, plus parsed amounts and a servings scaler | Save → UC-10 (report says "UC-9: Save", should be UC-10; "//needed to state…" note left in text, PDF p. 50) | Fails to load → error + retry: matches **(updated)**: retry on network errors, "not found" on 404 | None |
| UC-10 Save / Bookmark | Matches | "Already bookmarked → message + offer removal": differs: the icon simply **toggles** (tap again to remove), no message | — | Reword; remove "//needed or not" (PDF p. 51) |
| UC-11 Post Recipe | Matches (photo, fields, ingredients, steps, tags; knowledge graph updated) | — | Missing fields or photo → error: matches | Graph update is partial: a new recipe joins the raw ingredient graph at once but the canonical ingredient graph only after `normalize_ingredients.py` runs |
| UC-12 Manage Own Recipe | Edit and delete with confirmation: matches on mobile and web **(updated)** | Cancel delete: matches (Cancel in the confirmation) | — | On mobile, Edit and Delete are on the Edit screen opened from the profile's recipe grid |
| UC-13 Comment and Rate | Matches | Update existing rating: matches | — | None |
| UC-14 Get Recipe Recommendation | Differs: no "submit" step and no button; results update live (mobile Pantry). Diet can be chosen on the Pantry screen **(updated)** | No diet → no filter: matches | Submit with no ingredient → error: differs (nothing is shown instead) | FR41 |
| UC-15 View Recommendation Results | Matches (name, cuisine, match %) | Save → "UC-9" in report, should be UC-10 | No results → message: matches | Fix UC number |
| UC-16 Get Grocery Suggestion | Matches, but the "current ingredient list" is the **pantry list stored on the phone** (`AsyncStorage`, `ShoppingListScreen.tsx:21`), not the server profile | Add to shopping list: matches | No missing ingredients → message: matches | Say where the ingredient list lives |
| UC-17 View Grocery List | Matches (name, category, unlock count) | Add → UC-18: matches | — | None |
| UC-18 Manage Shopping List | Matches (mark bought, add, remove; three categories) | All bought → offer to clear: "Clear completed" exists (`ShoppingListScreen.tsx:355`); automatic offer NOT VERIFIED | — | The shopping list is stored on the phone only (not synced between devices) |
| UC-19 View Dashboard | Matches (graph, stats, streak, cuisine and ingredient filters) | Apply filter: matches | No data → message: matches ("needs a few more recipes" under 3 saved or posted) | New screenshots |

---

## 5. Report changes, in report order

| Section (PDF page) | What it says now | What is true now | Action | Suggested wording |
|---|---|---|---|---|
| Abstract (p. 2) | Recommendation engine "applies Jaccard Similarity"; "In AP1…"; "For AP2, development will focus on…" | Four recommendation paths (section 7): canonical-ingredient matching for pantry input, Adamic-Adar link prediction for For You, Jaccard plus dish-name similarity for similar recipes, unlock counting for groceries; real data integrated; evaluation run (NDCG@10 0.347 for ingredient recommendation) | Update | "…ReciLink normalises bilingual ingredient text into a canonical ingredient graph and combines link prediction (Adamic-Adar on user–recipe interactions) with ingredient-based similarity… Offline evaluation on 516 recipes gave NDCG@10 of 0.347 against 0.236 for a popularity baseline." Remove every AP1/AP2 sentence |
| 1.3 Objectives (p. 4) | Objective 3: evaluate effectiveness | Ingredient recommendation evaluated; user-based link prediction **not validly evaluated** (only 1 user with enough data) | Update | Keep the objectives; in Results, state which parts of objective 3 were met |
| 1.4.2 Scope a (p. 5) | "halal, vegetarian, and allergen-free" | Nine diet options with rules | Update | "…halal, vegetarian, vegan, plant-based, gluten-free, keto and allergen-free (nut-, dairy- and shellfish-free)…" |
| 1.4.2 Scope c (p. 5) | Link prediction predicts user–recipe connections from ingredients plus diet | Link prediction (Adamic-Adar, Common Neighbours) runs on user–recipe **saves and likes** (For You); ingredient input uses canonical matching | Update | Describe both mechanisms separately |
| 1.4.2 Scope d (p. 5) | Graph updated whenever a post is published or updated | Raw ingredient graph updated at once; canonical layer only by the normalisation script | Update | "…the recipe and ingredient graph is updated on every post; the canonical ingredient layer is refreshed by the normalisation pipeline." |
| 1.4.2 Scope e (p. 5) | "Uses ingredient co-occurrence relationships" | Ranks missing canonical ingredients by recipes unlocked (`grocery_suggestions`) | Update | "…identifies, for every recipe that fits the user's diet, the ingredients still missing, and ranks each by how many recipes it alone would complete." |
| 1.4.2 Scope f (p. 6) | Dashboard with graph and stats | Implemented on web and mobile | Keep | — |
| 1.4.2 Scope g (p. 6) | Graph Construction Module | Implemented, plus normalisation (CanonicalIngredient, NORMALIZES_TO), User nodes, SAVED/LIKED/FOLLOWS | Update | List the real node labels and relationships (section 6) |
| 1.5 Schedule (p. 6) | AP1, 15 weeks, March–June 2026 | Development continued to January 2027 | Add | Add the FYP 2 schedule or Kanban timeline |
| 2.1.2 / 2.2.2 (pp. 13, 19) | Ingredient & Grocery review, headed "(Qamarul Anuar)". VERIFIED: the "(kem)" note mentioned in HANDOFF does not appear in this PDF | — | Add | Add ingredient parsing / normalisation literature; Kiddon et al. (2015) is already in the references (p. 103) |
| 3.1 SDLC (p. 31) | Kanban | — | Add | Add evidence: board screenshot and the real iteration history |
| 3.2.2 Dataset (p. 33) | Two **Kaggle** recipe datasets, combined | Of 534 recipes: **57** from the dataset, **476** scraped from **4 Malaysian TikTok creators**, **1** posted by a user (`recipes.source`, counted in this audit); 397 creator recipes rewritten into English (HANDOFF, NOT VERIFIED) | **Update** | Describe the TikTok collection (`tiktok-scraper/`), cleaning, the bilingual normalisation pipeline and the ingredient parser |
| 3.2.2 (p. 33) | "Ingredient data was further cleaned to remove… measurements" | Measurements are **kept** and parsed into quantity, unit, name, note (`services/ingredient_parser.py`, 534 recipes) | Update | — |
| 3.3.1 Architecture (pp. 34–35) | Module 8: "User nodes and user interaction edges are planned for AP2" | Implemented | Remove "planned" | Also describe the services layer (normaliser, parser, similarity, diet rules) |
| 3.3.2 Tools (pp. 35–36) | Celery + Redis, Docker, scikit-learn, PyTorch Geometric, Redis cache "planned for AP2"; Cloudinary "planned"; NetworkX, Pandas; Kaggle Food.com | **Not used**: Celery, Redis, Docker, scikit-learn, PyTorch Geometric, Pandas (not installed; no Docker files). NetworkX installed but not imported by `backend/app` or `backend/scripts`. **Used**: Cloudinary, Supabase, Neo4j Aura, Alembic, PyJWT, bcrypt, Expo SDK 58, Cloudflare tunnel (development) | **Update / Remove** | Replace the list with section 6's stack; move unused items to future work |
| 3.3.3 Database (pp. 37–38) | 7 tables + Ingredients and Interactions "planned for AP2"; measurements "planned"; Neo4j: DishConcept, Recipe, Ingredient | 12 PostgreSQL tables (section 6) incl. `recipe_ratings`, `post_likes`, `password_resets`, `products`, `alembic_version`; `recipes.ingredient_details`, `source_url`, `posts.video_url`. Neo4j adds User, CanonicalIngredient, NORMALIZES_TO, SAVED, FOLLOWS (LIKED exists in code, 0 edges) | **Update** | Replace the "planned" tables with the real ones; interactions are saves, likes, ratings and follows |
| Ch. 4 Stakeholder (pp. 39–42) | AP1 meetings | — | Add | Add FYP 2 meetings or supervisor feedback, if any (question 3) |
| 5.1 Use case diagram (p. 43) | Includes Google login | Not implemented | Update | Mark Google as future work or remove |
| 5.2 UC descriptions (pp. 44–56) | See section 4 | — | Update | Fix UC-3, 7, 8, 10, 12, 14, 16; fix cross-references (UC-7→"UC-8", UC-9→"UC-9", UC-15→"UC-9"); delete leftover "//needed or not" notes (pp. 49–51) |
| 5.3 FRs (pp. 57–61) | See section 2 | — | Update | FR07, FR13, FR15, FR41 wording (FR25, FR34, FR40 now met, **updated**); FR20 UC label "UC-6" → UC-7 |
| 5.4 NFRs (pp. 61–62) | Targets only; "10The system" typo in NFR-10 | Measured results (section 3) | Add / fix typo | Add a "Result" column in the testing chapter |
| 5.5 Activity diagrams (pp. 63–83) | AP1 flows | Flows changed (UC-3 code, UC-14 live results, UC-8 search, UC-10 toggle) | Update | Redraw the changed ones |
| 5.6 HTA (p. 84) | — | NOT VERIFIED (diagram image) | Check | — |
| 5.7 Architecture (p. 84) | Diagram image | Add Supabase, Aura, Cloudinary, services layer | Update | — |
| 5.8 Class diagram (p. 85) | Diagram image | Add RecipeRating, PostLike, PasswordReset, Product; Recipe.ingredient_details | Update | — |
| 5.9.1 Web UI (pp. 86–91) | Figures 5.9a–5.9i; "5.9e" used twice | Web redesigned (Discover, Dashboard, Settings) | Update | Renumber (5.9e twice) and replace screenshots (Shahir) |
| 5.9.2 Mobile UI (pp. 92–101) | Figures 5.9.2.1–5.9.2.10; "Recipe Submition" | New screens (section 10) | Update | New screenshots; fix "Submition" → "Submission" |
| Conclusion (p. 102) | "In AP1…", Jaccard only | Final system | Update | Rewrite as a final conclusion |
| — (new chapters) | No implementation, testing, results or future-work chapters in the FYP 1 report | — | **Add** | Implementation, Testing (section 8), Evaluation results (section 7), Limitations and future work (section 9) |
| References (pp. 103–104) | — | New methods used | Add | Adamic & Adar (2003); Liben-Nowell & Kleinberg (2007) for link prediction; Wilson (1927) for the confidence intervals, if the parser evaluation is reported; Brooke (1996) SUS, if used |

---

## 6. Current system

### Architecture (VERIFIED from code)
```
Expo React Native app (mobile, Qamarul)      React + Vite web app (Shahir)
            \                                   /
             HTTPS (dev: Cloudflare quick tunnel)
                        |
           FastAPI backend  (backend/app, 55 endpoints, 8 routers)
           ├─ routers/    auth, profile, dashboard, recipes, recommendations, posts, social, uploads
           ├─ services/   canonical_ingredients, ingredient_normalizer, ingredient_parser,
           │              similarity, dietary
           ├─ core/       config, security (JWT, bcrypt), search, dietary, account_rules, streak
           └─ db/         session (async SQLAlchemy), neo4j (driver, link prediction queries)
             |                     |                         |
   Supabase PostgreSQL 17.11    Neo4j Aura 5.27          Cloudinary (images, videos)
   (source of truth)            (derived graph)
```
Schema migrations: Alembic, at revision `e1f2a3b4c5d6` (head). Tables are also created at startup with `create_all` (both mechanisms exist).

### Tech stack (VERIFIED: installed versions, `package.json` ranges)
| Layer | Technology |
|---|---|
| Backend | Python 3.13.2, FastAPI 0.162.4, Uvicorn 0.54.0, SQLAlchemy 2.1.8 (async) + asyncpg 0.32.0, Pydantic 2.14.3, Alembic 1.20.1 + psycopg2-binary 2.9.13, neo4j driver 6.1.0, PyJWT (in `requirements.txt`, imported as `jwt`), bcrypt 5.0.0, Cloudinary 1.47.0. `fastembed` and `pgvector` are in `requirements.txt` but **not installed** in the venv |
| Mobile | Expo ^58.0.25, React 19.3.0, React Native 0.88.1, React Navigation ^7.2.4, axios ^1.16.1, NativeWind ^4.2.4, react-native-svg 15.16.0, TypeScript ~6.0.3 |
| Web | React ^19.2.6, Vite ^8.0.12, React Router ^7.15.1, Tailwind CSS ^4.3.0, ESLint ^10.3.0 |
| Tooling | Node 22.14.0 |

### External services (VERIFIED by config key names only; no values recorded)
Supabase PostgreSQL (session pooler, SSL); Neo4j Aura Free (new instance since 2026-12-31); Cloudinary (shared by both apps; 29 videos, 153 images on 2026-12-31); optional SMTP (not configured); Cloudflare quick tunnel for phone testing.

### API endpoints by module (VERIFIED: parsed from `backend/app/routers/*.py`; 55, no duplicates)
| Module | Endpoints |
|---|---|
| 1 Account & Auth (`auth.py`) | POST /auth/register, /auth/login, /auth/forgot-password, /auth/reset-password |
| 2 Profile (`profile.py`) | GET, PUT /profile/me; PUT /profile/account; PUT /profile/password; GET /profile/streak; POST /profile/checkin |
| 3 Discovery (`recipes.py`) | GET /recipes; GET /recipes/search; GET /recipes/{id}; POST /recipes; PUT, DELETE /recipes/{id}; save and bookmark via `social.py` (POST /social/recipes/{id}/save, GET …/is-saved, GET /social/recipes/saved) |
| 4 Community (`posts.py`, `social.py`, `uploads.py`) | GET /posts, /posts/trending, /posts/feed/following, /posts/{id}; POST /posts; PUT, DELETE /posts/{id}; comments GET/POST /social/recipes/{id}/comments; ratings GET/PUT/DELETE /social/recipes/{id}/rating; POST /social/posts/{id}/like; follow POST/DELETE /social/users/{id}/follow; GET /social/users/{id}/profile, …/recipes, …/posts, …/followers, …/following; GET /social/feed; POST /uploads |
| 5 Recommendation (`recipes.py`, `recommendations.py`, `posts.py`) | POST /recipes/match, /recipes/can-cook, /recipes/ingredient-status; POST /recommendations/recipes; GET /recommendations/personalized; GET /recommendations/recipes/{id}/similar; GET /posts/feed/personalized; GET /recommendations/popular-ingredients, /recommendations/ingredients/search |
| 6 Grocery | POST /recipes/grocery-suggestions; POST /recommendations/grocery; GET /recommendations/ingredients/{name}/cooccurrences |
| 7 Dashboard (`dashboard.py`) | GET /profile/stats (?cuisine=); GET /profile/stats/try-next |

### PostgreSQL tables (VERIFIED: `information_schema`, `pg_indexes`, `count(*)`, read-only session)
`!` = NOT NULL.

| Table | Rows | Columns | Keys |
|---|---|---|---|
| users | 14 | id!, username!, email!, hashed_password!, is_active, created_at | PK id; UNIQUE username; UNIQUE email |
| profiles | 14 | id!, user_id!, bio, avatar_url, dietary_preferences (json), frequently_used_ingredients (json), cooking_streak, last_checkin_date | PK id; FK user_id→users; UNIQUE user_id |
| recipes | 534 | id!, title!, description, cuisine, difficulty, prep_time, cook_time, servings, ingredients (json)!, steps (json)!, tags (json), image_url, source, contributor_id, created_at, ingredient_details (json), source_url | PK id; FK contributor_id→users |
| posts | 484 | id!, recipe_id!, caption, cover_photo_url, posted_by_id!, created_at, video_url | PK id; FK recipe_id→recipes; FK posted_by_id→users |
| saved_recipes | 32 | id!, user_id!, recipe_id!, created_at | PK id; FKs; UNIQUE (user_id, recipe_id) |
| comments | 21 | id!, recipe_id!, user_id!, content!, created_at | PK id; FKs |
| follows | 17 | id!, follower_id!, following_id!, created_at | PK id; FKs→users; UNIQUE (follower_id, following_id) |
| post_likes | 0 | id!, user_id!, post_id!, created_at | PK id; FKs; UNIQUE (user_id, post_id) |
| recipe_ratings | 2 | id!, user_id!, recipe_id!, stars!, created_at, updated_at | PK id; FKs; UNIQUE (user_id, recipe_id) |
| password_resets | 1 | id!, user_id!, code_hash!, expires_at!, attempts, used, created_at | PK id; FK user_id |
| products | 197 | id!, name!, brand, price (numeric)!, unit, store!, category, image_url, embedding (vector) | PK id (no endpoint uses it) |
| alembic_version | 1 | version_num! | PK |

Data facts: all 534 recipes have `ingredient_details`; 0 posts have `video_url`; recipe sources: 476 TikTok-creator recipes from 4 creators, 57 dataset recipes, 1 user-posted.

### Neo4j graph (VERIFIED: `db.labels()`, `db.relationshipTypes()`, counts, READ session)
| Node label | Count | Properties |
|---|---|---|
| Recipe | 1,058 | `id`, `title`, `cuisine`, `difficulty` (534 "version" nodes, keyed `recipe_<id>`) **and** `name`, `cuisine`, `difficulty` (524 title-keyed nodes used by saves and link prediction) |
| DishConcept | 524 | name, cuisine, difficulty |
| Ingredient | 3,255 | name (raw ingredient line, lower-cased) |
| CanonicalIngredient | 588 **(updated: chilli family 23 → 9)** | name, aliases, recipe_count |
| User | 14 | id, username |

| Relationship | Pattern and count | Properties |
|---|---|---|
| CONTAINS | (DishConcept)→(Ingredient) 6,496; (Recipe)→(Ingredient) 6,483 | — |
| CO_OCCURS | (Ingredient)→(Ingredient) 68,638; (CanonicalIngredient)→(CanonicalIngredient) 26,756 (13,378 pairs, both directions) | frequency |
| IS_VERSION_OF | (Recipe)→(DishConcept) 534 | — |
| NORMALIZES_TO | (Ingredient)→(CanonicalIngredient) 3,151 | — |
| SAVED | (User)→(Recipe) 32 | — |
| FOLLOWS | (User)→(User) 17 | — |
| LIKED | used in code (`db/neo4j.py`), **0 edges** (no post likes yet) | — |

**Design issue to state honestly:** Recipe exists in two shapes (ID-keyed from the app's sync and title-keyed from the import used by recommendations). Both are maintained, but a future clean-up should merge them.

---

## 7. Recommendation method (VERIFIED by reading the code listed)

| Type | Where | Inputs | Method and scoring | Ranking | Diet filter |
|---|---|---|---|---|---|
| **Pantry "almost ready"** (UC-14/15, mobile) | `routers/recipes.py` `match_recipes`; `services/canonical_ingredients.py` | Pantry ingredient names (Malay or English) | Each pantry item and recipe line → **canonical ingredient** via the normalisation graph (NORMALIZES_TO); staples removed. Missing = recipe set − pantry set; `match_percent` = share of the recipe's ingredients already at home | Fewest missing (1–3), then highest match % | Saved or requested diet, `services/dietary.py` |
| **Can cook now** | `can_cook_recipes` | Pantry | Recipe's canonical set ⊆ pantry | — | Same |
| **Web ingredient recommendations** (UC-14, web) | `recommendations.py` `recommend_recipes` | Typed ingredients | Cypher on `(DishConcept)-[:CONTAINS]->(Ingredient)`: (a) count of matched ingredients; (b) **Jaccard** = \|A∩B\| / \|A∪B\| | By matches, and by Jaccard (top 5) | `preferences` → titles within diet |
| **Grocery suggestions** (UC-16/17) | `recipes.py` `grocery_suggestions` | Pantry + shopping list | For every recipe within the diet, missing canonical ingredients; an ingredient that is the only one missing **unlocks** that recipe | Recipes unlocked, then recipes brought within one | Yes |
| **For You feed** (link prediction) | `routers/posts.py` `build_for_you_ranking`; `db/neo4j.py` `LINK_PREDICTION_QUERY` | User's SAVED/LIKED recipes, follows, cuisines | **User-based link prediction** on the bipartite (User)–(Recipe) graph. Common Neighbours cn(u,v) = shared recipes; **Adamic-Adar** aa(u,v) = Σ over shared recipes of 1 / log(degree), degree = users who saved or liked it. Recipe score = Σ over other users of their similarity. Final = **AA / max AA + 0.3 × (followed users who have it / max) + cuisine bonus (0.2 / 0.1 / 0.05 for the top 3 cuisines)** | Score, then CN, then title; one post per recipe; then "Popular right now" (most-liked) | `passes_dietary_filter` with saved diet |
| **For You recipes** | `recommendations.py` `/personalized`; `db/neo4j.py` `get_personalized_recipe_scores` | Same | Older method: collaborative count (users who share saves) × 0.4 + follows × 0.4 + cuisine bonus; popularity fallback | Score | Yes |
| **Similar recipes** | `recommendations.py` `get_similar_recipes`; `services/similarity.py` | One recipe | **0.7 × Jaccard of canonical ingredients** (staples removed, descriptors and plurals folded) **+ 0.3 × Jaccard of dish-name words** | Score, then shared count | Saved diet |

### Is link prediction implemented? Yes (VERIFIED)
Adamic-Adar and Common Neighbours in Cypher (`db/neo4j.py`), used live by the For You feed (`/posts/feed/personalized`).

### Has it been evaluated?
Run in this audit (read-only scripts, current Supabase data):

**(a) Ingredient recommendation, hold-out on recipes** (`python -m scripts.evaluate_ingredient_recs`, seed 42): 516 recipes with ≥ 4 canonical ingredients, 30% of each recipe's ingredients hidden, co-occurrence rebuilt without the test recipe. VERIFIED.

| Method | P@5 | R@5 | NDCG@5 | Hit@5 | P@10 | R@10 | NDCG@10 | Hit@10 |
|---|---|---|---|---|---|---|---|---|
| Popularity | 0.124 | 0.196 | 0.191 | 0.490 | 0.095 | 0.296 | 0.236 | 0.634 |
| Co-occurrence | 0.169 | 0.274 | 0.259 | 0.622 | 0.118 | 0.376 | 0.304 | 0.721 |
| **Jaccard** | **0.185** | **0.290** | **0.282** | **0.630** | **0.138** | **0.434** | **0.347** | **0.764** |

**(b) User–recipe link prediction** (`python -m scripts.evaluate_recommenders`, 50 rounds, seed 42, 20% hidden): **only 1 user had enough data** (32 saves, 0 likes across all users). At K=10, NDCG: Popular 0.231, Jaccard 0.185, CN 0.125, **Adamic-Adar 0.103**, For You live mix 0.157. VERIFIED that it ran; **NOT a valid evaluation** (n = 1 user). The script itself says "Preliminary".

**Metrics not computed anywhere:** AUC, MRR, Hits@K for user–recipe links (`evaluate_ingredient_recs.py` has Hit@K for ingredients only).

### Is the evaluated Jaccard ingredient method the one the app uses? **No** (VERIFIED, **updated**)
| Where | What it does | Evaluated? |
|---|---|---|
| Mobile Pantry "Ingredients to buy" (`ShoppingListScreen.tsx` → `POST /recipes/grocery-suggestions`) | Unlock counting: missing canonical ingredients ranked by recipes they alone complete | **Not evaluated** |
| Web Grocery page (`frontend-web/src/pages/Grocery.jsx:251` → `POST /recommendations/grocery`) | Sum of canonical `CO_OCCURS` frequencies with the input ingredients (top 5); input is lower-cased but **not** mapped to canonical names (e.g. "santan" does not become "coconut milk") | Close to the **"cooccurrence"** row (NDCG@10 0.304), not Jaccard |
| `scripts/evaluate_ingredient_recs.py` "jaccard" (line 92): Σ co(g,x) / (df(g)+df(x)−co(g,x)) | — | NDCG@10 **0.347**, but **no endpoint uses it** |

So the report must not claim the app's grocery suggestions score 0.347. Options: (1) change `/recommendations/grocery` to the Jaccard formula and map input through `canonical_ingredients.pantry_item` (small change, then the evaluated number applies to the web Grocery page); (2) add an offline evaluation of the unlock-counting method used on mobile (same hold-out: hide ingredients, count recipes unlocked, score the hidden ones).

### Smallest valid evaluation to add
Link prediction on the **recipe–ingredient graph**, where there is enough data (516 recipes): hide a random 10–20% of `CONTAINS` edges per recipe, score each candidate ingredient for that recipe with Common Neighbours, Jaccard and Adamic-Adar computed through the other recipes, and report **AUC** (hidden edge vs a random non-edge, averaged over pairs), **Hits@10** and **MRR**, against popularity, with a fixed seed. This is an extension of `evaluate_ingredient_recs.py`. For **user–recipe** links, a valid test needs more interaction data: either real test users (e.g. 10–15 people each saving about 10 recipes), or a clearly labelled synthetic population (`scripts/seed_testusers.py` exists; it writes data, so NOT RUN).

**Parser accuracy:** the evaluation is prepared but **not measured**. `backend/evaluation/parser_eval_sample.csv` (280 lines) is unlabelled; rules in `backend/evaluation/LABELLING_RULES.md`; scorer `backend/scripts/parser_eval_score.py`.

---

## 8. Testing

### 8a. Automated tests run in this audit
| Suite | Command (from `backend/`) | Covers | Result |
|---|---|---|---|
| API smoke test | `python -m scripts.api_smoke_test` | Login, auth errors, profile, Malay search, feed paging, 404, ownership 403, pantry matching, egg vs eggplant, similar, For You. Read-only | **16 / 16 PASS**, 0 fail. VERIFIED |
| Ingredient parser tests | `python tests/test_ingredient_parser.py` (pytest is **not installed**; the 4 test functions were also called directly) | 26 line cases + 6 sub-recipe/approximate/"juice of" cases + 4 edge cases + review flag | **32 / 32 line cases PASS; 4 / 4 functions PASS**. VERIFIED |
| FR API test | `python -m scripts.api_fr_test` | 21 FR checks (FR07, 11, 13, 14, 19, 21–23, 29, 37, 40, 43, 45–48, 55, 57) | **NOT RUN**: it changes a real account's e-mail, password and a rating (then restores them). It passed 21/21 earlier on 2027-01-01, not in this audit |
| Evaluation scripts | `python -m scripts.evaluate_ingredient_recs`, `python -m scripts.evaluate_recommenders` | Section 7 | Ran, read-only. VERIFIED |
| Mobile type-check | `npx tsc --noEmit` (frontend-mobile) | Static types | **1 error**, pre-existing: `RecipesScreen.tsx(334,11)` TS2322. VERIFIED |
| Web lint | `npx eslint .` (frontend-web) | — | **NOT RUN**: web `node_modules` not installed in this copy |
| Route contract check | ad-hoc script (routes vs app calls) | Every API call in both apps has a backend route | 55 routes, no duplicates; web 40/40 matched; mobile 56/57 matched, the 1 "unmatched" is a template path `/social/users/${id}/${which}` that resolves to `/followers` or `/following`. VERIFIED |
| Mobile or web unit / UI tests | — | — | **None exist** (no test scripts in either `package.json`) |

### 8b. Test cases per module
Actual results are only for tests run in this audit; everything else is NOT RUN.

**Module 1: Account and authentication**
| Test ID | FR / UC | Precondition | Steps | Test data | Expected | Actual | Result |
|---|---|---|---|---|---|---|---|
| TC01 | FR05 / UC-2 | Demo account exists | POST /auth/login | valid demo login | 200 + JWT | 200, token issued | PASS |
| TC02 | FR06 / UC-2 | — | POST /auth/login | wrong password | 401 | 401 | PASS |
| TC03 | NFR-06 | — | GET protected route | no token | 401 | 401 | PASS |
| TC04 | NFR-06 | — | GET protected route | invalid token | 401 | 401 | PASS |
| A-01 | FR01, FR14 / UC-1 alt | — | POST /auth/register | 5-character password | 400, no account | 400 "Password must be at least 8 characters"; 0 accounts created | PASS |
| A-02 | FR03 / UC-1 exc | Username exists | POST /auth/register | existing username | 400 | — | NOT RUN (writes on success path) |
| A-03 | FR02 | — | Register with an empty field | blank e-mail | App alert, no request | — | NOT RUN (phone) |
| FT15–16 | FR07 | — | forgot / reset password | unknown e-mail; wrong code | 200; 400 | — | NOT RUN (writes) |
| A-05 | FR07 / UC-3 **(updated)** | SMTP configured | Forgot password on the phone, read the code from the inbox, set a new password | author's own account | e-mail arrives; password changed | 2 codes used, 0 wrong attempts; unknown e-mail 200, bad e-mail 422, unsent code 400 | PASS |
| A-04 | FR09 / UC-4 | Logged in | Tap Log out, then Cancel | — | Stays logged in | — | NOT RUN (phone) |

**Module 2: Profile**
| Test ID | FR / UC | Precondition | Steps | Test data | Expected | Actual | Result |
|---|---|---|---|---|---|---|---|
| TC05 | FR10 | Logged in | GET /profile/me | token | 200 with profile | 200 | PASS |
| FT04–06, FT17 | FR11, 13, 14 | Logged in | change and restore username, e-mail, password | — | 200 / 400 / 422 | — | NOT RUN (writes) |
| P-01 | FR14 | Logged in | PUT /profile/password | 6-character new password | 400 | — | NOT RUN in this audit (earlier 2027-01-01: 400) |
| P-02 | FR17 | — | Diet rule check | peanuts / Nut-Free; coconut milk / Nut-Free; butter / Dairy-Free; belacan / Shellfish-Free | blocked / allowed / blocked / blocked | as expected | PASS |
| P-03 | FR56 | — | `core/streak.current_streak` | last check-in 39 d, today, yesterday, 2 d | 0, 5, 5, 0 | 0, 5, 5, 0 | PASS |
| P-04 | FR12 | Logged in | Change photo on phone | JPEG | Avatar updates | — | NOT RUN (phone) |

**Module 3: Recipe discovery**
| Test ID | FR / UC | Precondition | Steps | Test data | Expected | Actual | Result |
|---|---|---|---|---|---|---|---|
| TC06 | FR22 | — | GET /recipes/search | "ayam" | results | 200, 64 | PASS |
| TC07 | FR22 | — | GET /recipes/search | "santan" (Malay) | results | 200, 13 | PASS |
| TC08 | FR20 | — | Pages 1–4 of the feed | 12 per page | no duplicates | 48/48 unique | PASS |
| TC09 | FR25 | — | GET /recipes/99999999 | missing id | 404 | 404 | PASS |
| D-01 | FR19 | — | Browse filter | pork belly + halal; peanuts + Nut-Free | excluded | excluded | PASS |
| D-02 | FR25 | Backend off | Open a recipe on the phone | — | error + retry | — | NOT RUN (phone) |
| D-03 | FR25 | — | Same axios library and classification as `RecipeDetailScreen.tsx` **(updated)** | 404 URL; unreachable port; 1 ms timeout; then a normal request | not_found; failed; failed; 200 | not_found; failed; failed; 200 | PASS |
| FT14, FT18–19 | FR21–23 | — | filters, relevance, ingredient match | — | — | — | NOT RUN (inside `api_fr_test`) |

**Module 4: Community**
| Test ID | FR / UC | Precondition | Steps | Test data | Expected | Actual | Result |
|---|---|---|---|---|---|---|---|
| TC10 | FR35, NFR-07 | Someone else's recipe | PUT /recipes/{id} | other user's recipe | 403 | 403 | PASS |
| C-01 | FR28–31 | Logged in | Post a recipe on the phone | photo + fields | saved, visible | — | NOT RUN (writes) |
| C-02 | FR30 | — | Post with no cover photo | — | "Add a cover photo" alert | — | NOT RUN (phone) |
| FT01–03 | FR37–38 | — | rate 4, re-rate 5; rate 6; rate without login | — | 200 / 422 / 401 | — | NOT RUN (writes) |
| FT20–21 | FR29 | — | upload without login; upload a non-image | — | 401 / 400 | — | NOT RUN |
| C-03 | FR34 | Own recipe on mobile | Edit screen → Delete recipe → Cancel, then Delete | — | Confirmation; deleted | — | NOT RUN (phone) |
| C-04 | FR34, FR35, NFR-07 **(updated)** | Temporary recipe + post by user A; user B saves, comments, rates, likes | B: DELETE /recipes/{id}; A: DELETE; check every table and the graph | temporary data | 403; 204; no rows left; graph equal to a full rebuild; all counts back to the start | 403; 204 in 1.58 s; 0 rows left in recipes, posts, saved_recipes, comments, recipe_ratings, post_likes; no Recipe (both shapes), DishConcept or temp Ingredient left; raw pairs 0 differences; all 10 counts equal to the start | PASS |

**Module 5: Recommendation**
| Test ID | FR / UC | Precondition | Steps | Test data | Expected | Actual | Result |
|---|---|---|---|---|---|---|---|
| TC11 | FR39, 42 | — | POST /recipes/can-cook | 8 pantry items | 200 | 200, 0 recipes | PASS |
| TC12 | FR42–43 | — | POST /recipes/match | 4 items | results | 200, 12 | PASS |
| TC13 | FR39 | — | POST /recipes/ingredient-status | Malay lines | [T, T, F] | [T, T, F] | PASS |
| TC14 | FR39 (edge) | — | same | "1 eggplant" with egg at home | not at home | False | PASS |
| TC15 | FR42 | — | GET …/similar | recipe 1 | 200 | 200 | PASS |
| TC16 | FR42 | — | GET /recommendations/personalized | token | 200 | 200 | PASS |
| R-01 | FR42 | — | Similar to "Nasi Lemak" #1 and #424 | — | other nasi lemak first | #1 → Nasi Lemak, nasi lemak kruk krak, Nasi Lemak Sotong; #424 → Nasi Lemak, nasi lemak kruk krak, Quick Nasi Biryani | PASS |
| FT11–13 | FR40, 19, 43 | — | vegetarian filter; saved diet; relevance | — | — | — | NOT RUN |
| R-02 | FR41, FR44 | — | Pantry with no ingredients on phone | empty | nothing shown / message | — | NOT RUN (phone) |
| R-03 | FR40 **(updated)** | — | POST /recipes/match, /can-cook, /grocery-suggestions with `dietary` none / [] / Vegetarian / Vegetarian + Nut-Free | 8 pantry items incl. chicken | Vegetarian changes results, none break the diet | almost-ready: 6 of 12 recipes swapped, 0 of 12 break the diet; to-buy 3 → 2 | PASS |

**Module 6: Grocery**
| Test ID | FR / UC | Precondition | Steps | Test data | Expected | Actual | Result |
|---|---|---|---|---|---|---|---|
| G-01 | FR45–46 | — | POST /recipes/grocery-suggestions | 5 items | 200 ranked | 200 (5 timed runs) | PASS |
| FT09–10 | FR45–48, 47 | — | ranked by unlocks; empty pantry → [] | — | — | — | NOT RUN |
| G-02 | FR49–53 | — | Add, tick, remove, clear completed on phone | — | list updates | — | NOT RUN (phone) |
| G-03 | — | — | GET /recommendations/ingredients/coconut milk/cooccurrences | — | 5 pairings | 5 | PASS |

**Module 7: Dashboard**
| Test ID | FR / UC | Precondition | Steps | Test data | Expected | Actual | Result |
|---|---|---|---|---|---|---|---|
| FT07–08 | FR55, 57 | — | stats; cuisine filter | — | — | — | NOT RUN |
| B-01 | FR54–57 | ≥ 3 saved recipes | Open Dashboard on phone, change cuisine, tap ingredient | — | updates | — | NOT RUN (phone) |
| B-02 | UC-19 exc | < 3 saved or posted | Open Dashboard | new account | "needs a few more recipes" | — | NOT RUN |

**Parser (supporting FR24, FR42)**
| Test ID | Steps | Expected | Actual | Result |
|---|---|---|---|---|
| PT-01 … PT-32 | `tests/test_ingredient_parser.py` line cases (English, Malay, ranges, fractions, amount after the name, bare names, sub-recipe headings, "about", "juice of") | exact name, quantity, range, unit, note, group | all match | PASS |
| PT-E1 … PT-E4 | edge cases: "3 cloves" (spice), "3 cloves garlic", "2 packs …", "Up to 4 …" | as specified | all match | PASS |

### 8c. Integration tests
| Path | Evidence | Result |
|---|---|---|
| API → PostgreSQL (Supabase) | Smoke TC05–TC10 read real data | PASS (VERIFIED) |
| API → Neo4j | TC11–TC16, G-03 read the graph and the canonical mapping | PASS (VERIFIED) |
| API → Cloudinary | Upload endpoint; FT20–21 | NOT RUN |
| **Mobile → API → databases** | Requires a phone or emulator | **NOT RUN**. The static route contract check passed (8a) |
| Web → API | Requires a browser | NOT RUN (web route contract passed) |
| Recipe save → Neo4j sync correctness | Earlier on 2027-01-01 (not this audit): after create, edit and delete of a test recipe, raw CO_OCCURS pairs matched a full rebuild exactly (0 wrong, 0 extra) | NOT VERIFIED in this audit (writes) |

### 8d. Performance against the NFRs
Machine and setup as in section 3. 5 runs each, warm server. VERIFIED.

| Endpoint | NFR | Runs | Average | Slowest | Status |
|---|---|---|---|---|---|
| POST /recipes/match | 01 | 5 | 0.39 s | 0.47 s | Pass |
| POST /recipes/can-cook | 01 | 5 | 0.38 s | 0.42 s | Pass |
| POST /recipes/grocery-suggestions | 01 | 5 | 0.37 s | 0.38 s | Pass |
| POST /recommendations/recipes | 01 | 5 | 0.08 s | 0.23 s | Pass |
| GET /recommendations/personalized | 01 | 5 | 0.71 s | 0.91 s | Pass |
| GET /recommendations/recipes/1/similar | 01 | 5 | 1.27 s | 1.46 s | Pass |
| **GET /posts/feed/personalized** | 01 | 5 | **6.37 s** | **8.84 s** | **Fail** |
| GET /recipes/search?q=ayam | — | 5 | 1.35 s | 1.51 s | (no NFR) |
| GET /posts (all 484 posts) | — | 5 | 4.94 s | 8.17 s | (no NFR; slow) |
| POST /recipes (save) | 10 | 1 | 1.70 s | — | Pass, earlier run, not this audit |

Cold-start times (first request after a restart) were not measured in this audit.

### 8e. Bugs found and fixed (fixes in the uncommitted working copy; retests run in this audit unless marked)
| Problem | Cause | Fix | Retest |
|---|---|---|---|
| After merging web and mobile branches, account, password and stats endpoints existed twice | Both branches added them; git merged without conflict | One handler each (`routers/profile.py`, `routers/dashboard.py`) | 55 routes, no duplicates: PASS |
| Search capped at 60 results by default, would cut the web Discover page | Mobile speed-up merged into the shared endpoint | Cap is opt-in; mobile sends `limit` | Web/mobile route check PASS; behaviour NOT RUN on web |
| Stale cooking streak (e.g. 2 days shown 39 days after the last check-in) | Streak only recalculated on check-in | `core/streak.py` used by all 5 streak outputs | P-03 PASS |
| "Ingredient pairings" empty after any recipe post or edit | Recipe sync deleted **all** CO_OCCURS links, including the canonical ones | Sync scoped to raw Ingredient pairs; canonical pairs restored | G-03: 5 pairings; 26,756 canonical links present: PASS |
| Saving a post took 5.8 s (NFR-10) | Whole-graph rebuild of 68,638 raw pair links on each save, one query per ingredient | Recompute only pairs among the recipe's old and new ingredients; batch links | 1.70 s, pairs equal to a full rebuild (earlier run, NOT re-run: writes) |
| Community search showed no posts | Searched recipe titles only; empty result shown as "no posts yet"; scroll position kept | Search title, caption, author, cuisine; "No posts match" state; scroll to top | Code VERIFIED (`CommunityScreen.tsx:163,179`); phone NOT RUN |
| Tapping an author opened the wrong profile | Used `recipe.contributor_id` | Uses `posted_by.id` | Code VERIFIED (`CommunityScreen.tsx:210`) |
| "Find similar" returned no other nasi lemak | Raw-text Jaccard; recipes sharing a title excluded each other; staples dominated | `services/similarity.py` (canonical + dish-name Jaccard) | R-01 PASS |
| Followers and following could not be opened | No list screen | `FollowListScreen.tsx`, counts tappable | Code VERIFIED; phone NOT RUN |
| Mediterranean diet offered but filtered nothing; no allergen options | No rule | Removed; Nut-, Dairy-, Shellfish-Free rules | P-02 PASS |
| Browse and search ignored gluten-free, keto and new diets | `core/dietary.py` knew only halal, vegetarian, vegan | Unknown diets go to `services/dietary.py` rules | D-01 PASS |
| Password of 1 character accepted on change; no rule at registration | `MIN_PASSWORD_LENGTH = 1`; register unchecked | 8-character rule for register, change and reset | A-01 PASS |
| Dashboard hard to find; no streak on it | Link hidden in a tab | Card on Profile; streak card | Code VERIFIED (`ProfileScreen.tsx:440`, `DashboardScreen.tsx:312`) |
| Adding ingredients one by one was slow | Manual "Add" per line | Auto-growing lists, keyboard dictation, paste splitting (`components/ListEditor.tsx`) | Earlier splitting test 8/8 (not this audit); phone NOT RUN |
| Free-text amounts thrown away | Normaliser strips amounts | `services/ingredient_parser.py`; 534 recipes backfilled | PT tests 32/32 PASS |
| Supabase paused, Aura instance deleted | Free-tier inactivity | Supabase restored; new Aura instance rebuilt from PostgreSQL | Smoke 16/16 PASS |
| **(updated)** Deleting a recipe that has a community post failed | `posts.recipe_id` has no ON DELETE CASCADE and the Recipe→posts relationship has none either | `delete_recipe` deletes the recipe's posts first (likes cascade) | C-04 PASS |
| **(updated)** Deleted recipes left a node and SAVED / LIKED links in the graph | Cleanup removed only the ID-keyed Recipe node, not the title-keyed one used by link prediction | `cleanup_deleted_recipe_in_neo4j` also removes the title-keyed node when no recipe with that title remains | C-04 PASS (found by the first run of C-04; its one leftover node was removed) |
| **(updated)** No retry when a recipe fails to load; no delete on mobile; no diet choice on Pantry | Missing features (FR25, FR34, FR40) | See section 2 | D-03, C-04, R-03 PASS |
| **(updated 2027-01-02)** Pantry missed recipes written with plurals or more specific names (e.g. pantry "kentang" → potato missed 25 recipes with "potatoes"; "ayam" missed 22 with "chicken breast") | Matching compared canonical names exactly; 31 groups of names differed only by plural, size or preparation, plus cuts such as breast/thigh/fillet | `canonical_ingredients.match_key`: singular, drop size/preparation words and cuts; words that make a different product (stock, sauce, paste, powder, flour, coconut, spring, dried) kept. Used by match, can-cook, grocery suggestions and at-home check | `tests/test_match_key.py` 48/48 (26 same, 22 different); live comparison on the same pantry: average match 26% → 49%; at-home T,T,T,F as expected; smoke 16/16 |
| **(updated 2027-01-02)** 23 chilli names; "cili api" read as ordinary chilli; "X or Y" lines showed both options; "For the sambal:" taken as an ingredient; "heaped taucu" | Missing rules in the normaliser and parser | `ingredient_normalizer.simplify` (chilli family → 9 names, decided by Qam); "cili api" → bird's eye chilli; headings skipped; "heaped" = amount; parser keeps the first option of "X or Y" (Qam: one exact ingredient) | Canonical 608 → 588; review lines 92 → 74; parser tests incl. 8 "or" cases pass; onion / cili api / cili → F, T, T, T, F as intended; NDCG@10 0.329 → 0.347; smoke 16/16 |

### 8f. FR → test traceability
| FR | Tests |
|---|---|
| FR01 | A-01 |
| FR02 | A-03 (NOT RUN) |
| FR03 | A-02 (NOT RUN) |
| FR05 | TC01 |
| FR06 | TC02 |
| FR07 | A-05, FT15–16 (NOT RUN) |
| FR10 | TC05 |
| FR11, FR13, FR14 | FT04–06, FT17 (NOT RUN), P-01 (NOT RUN this audit) |
| FR12 | P-04 (NOT RUN) |
| FR17 | P-02 |
| FR19 | D-01; FT12 (NOT RUN) |
| FR20 | TC08 |
| FR21, FR23 | FT14, FT18 (NOT RUN) |
| FR22 | TC06, TC07, FT19 (NOT RUN) |
| FR25 | TC09 (API side), D-03, D-02 (NOT RUN) |
| FR29 | FT20–21 (NOT RUN) |
| FR30 | C-02 (NOT RUN) |
| FR28, FR31 | C-01 (NOT RUN) |
| FR34 | C-04, C-03 (NOT RUN) |
| FR35 | TC10 |
| FR37, FR38 | FT01–03 (NOT RUN) |
| FR39 | TC11, TC13, TC14 |
| FR40 | R-03, FT11 (NOT RUN) |
| FR41, FR44 | R-02 (NOT RUN) |
| FR42 | TC11, TC12, TC15, TC16, R-01 |
| FR43 | TC12, FT13 (NOT RUN) |
| FR45, FR46 | G-01, FT09 (NOT RUN) |
| FR47 | FT10 (NOT RUN) |
| FR48 | FT09 (NOT RUN) |
| FR49–53 | G-02 (NOT RUN) |
| FR54 | B-01 (NOT RUN) |
| FR55, FR57 | FT07–08, B-01 (NOT RUN) |
| FR56 | P-03 |

**FRs with no test at all:** FR04, FR08, FR09, FR15 (not implemented), FR16, FR18, FR24, FR26, FR27, FR32, FR33, FR36.
**FRs with only NOT RUN tests in this audit:** FR02, FR03, FR11–14, FR21, FR23, FR28–31, FR37, FR38, FR41, FR44, FR47–55, FR57.

### 8g. Manual checklist for the phone
Use the APK or Expo Go. Record pass/fail and a screenshot for each item.
- [ ] Register: empty field; passwords don't match; 7-character password (refused); 8+ characters (works); duplicate username; duplicate e-mail
- [ ] Login with username, with e-mail, and with a wrong password
- [ ] Forgot password: request a code (note that the e-mail won't arrive without SMTP)
- [ ] Logout: Cancel, then confirm
- [ ] Profile: edit bio, username and e-mail; change photo; change password (wrong current password, too short, valid)
- [ ] Diet: choose Nut-Free and check that Pantry and Similar results exclude nuts
- [ ] Usual ingredients: add and remove
- [ ] Home: browse; each filter (cuisine, difficulty, time, tag); search by dish name and by an ingredient in Malay
- [ ] Recipe page: details, parsed amounts, servings −/+ scaling, save/unsave, rate and re-rate, comment
- [ ] Recipe page with the backend stopped (FR25: expect "Couldn't load this recipe" + Try again; start the backend, tap Try again, recipe appears)
- [ ] Post: without photo; without cuisine; full post; voice entry ("next" between items); paste a list
- [ ] Edit own recipe; confirm no edit option on other people's recipes; Delete recipe → Cancel, then Delete (FR34)
- [ ] Community: search by author, by dish, and for nonsense (shows "No posts match"); tap an author
- [ ] Followers / Following lists on own and others' profiles
- [ ] Pantry: add items; almost-ready list with match %; can-cook; "no recipes match" state; change the Diet chips and see the results change (FR40)
- [ ] Grocery suggestions: categories and unlock counts; add to list; tick; remove; Clear completed
- [ ] Dashboard: headline, stat cards, streak, cuisine chips, ingredient graph, Show more, bars tapping
- [ ] Check in; confirm the streak on Profile and Dashboard
- [ ] Run on **Android** and **iOS** (NFR-04)
- [ ] Time a first-time user requesting a recommendation (NFR-08)

### 8h. User acceptance testing evidence
**None exists.** Searched the project and Downloads for SUS, survey, questionnaire, UAT or feedback files: only unrelated downloads were found. `VIVA_NOTES.md` mentions a SUS survey only as a placeholder. The report's Chapter 4 (PDF pp. 39–42) records stakeholder meetings from AP1, not acceptance testing. No participants or scores should be reported until a test is actually run.

---

## 9. Limitations and future work
1. **Not deployed.** The backend runs on a PC through a temporary tunnel; free-tier Supabase and Aura pause when idle (both had to be restored on 2026-12-31). NFR-02 and NFR-03 cannot be shown.
2. **Link prediction is not validly evaluated.** Only one user has enough interactions (32 saves, 0 likes in total). On that one user, popularity beats Adamic-Adar (NDCG@10 0.231 vs 0.103). Ingredient recommendation is evaluated (516 recipes, Jaccard NDCG@10 0.347).
3. **For You feed is slow**: 6.4 s average, 8.8 s slowest (NFR-01 target 3 s). GET /posts loads all 484 posts in one request (4.9 s).
4. **Google sign-in (FR15)** not implemented.
5. **Password reset e-mail** works through a Gmail account (FR07, **updated**); a dedicated mail service would be better for a real deployment.
6. **Web gap:** e-mail is read-only on web (FR13). (FR25, FR34 and FR40 gaps on mobile are fixed, **updated**.)
7. **Canonical ingredient graph** is refreshed only by running `scripts/normalize_ingredients.py`; new posts don't join it automatically.
8. **Two Recipe node shapes** in Neo4j (ID-keyed and title-keyed), maintained separately (delete now cleans both, **updated**).
15. **The best evaluated ingredient method (Jaccard) is not the one the apps use** (section 7).
9. **Pantry and shopping list live only on the phone** (AsyncStorage): no sync between devices or with the web.
10. **Ingredient parser accuracy not measured yet** (sample prepared, unlabelled). Known hard cases: lines listing two ingredients with separate amounts, and long product names.
11. **Diet rules are keyword-based** over canonical names: they check ingredient names, not certification (halal) or hidden allergens in processed products.
12. **No automated UI tests** for either app; `api_fr_test.py` changes real data, so it needs a test database to be run safely.
13. **Video posts:** 25 recipe videos are in Cloudinary but no post in Supabase links to one; the mobile app has no video player.
14. **`products` table** (197 items with embeddings) is not used by any endpoint; `fastembed` and `pgvector` are not installed.

**Future work:** deploy backend and databases on paid or always-on tiers; a staging database for tests; collect real interaction data, then run AUC, Hits@K and MRR for link prediction; cache or precompute the For You ranking; Google OAuth; SMTP; server-side pantry; GNN-based link prediction (the report's PyTorch Geometric idea); grocery price matching using `products`; parser accuracy evaluation and improvement.

---

## 10. Screenshots and diagrams to replace

| Figure (PDF page) | Why outdated | New one should show |
|---|---|---|
| Use case diagram, 5.1 (p. 43) | Includes Google sign-in | Google marked as future work or removed |
| Activity diagrams, 5.5 (pp. 63–83) | UC-3, UC-8, UC-10 and UC-14 flows changed | 6-digit code reset; AND search; save toggle; live Pantry results |
| Architecture, 5.7 (p. 84) and 3.3.1 | No Supabase, Aura, Cloudinary or services layer | Section 6 diagram |
| Class diagram, 5.8 (p. 85) | Missing new entities | RecipeRating, PostLike, PasswordReset, Product; Recipe.ingredient_details |
| ERD / database design, 3.3.3 (pp. 37–38) | "Planned" tables | The 12 real tables and Neo4j schema |
| Figure 5.9a–5.9i (pp. 86–91, web) | Web redesigned; "5.9e" used twice | Current web screens, renumbered (Shahir) |
| Figure 5.9.2.1 Explore (p. 92) | Filters and search changed | Current Home with the filter sheet |
| Figure 5.9.2.2 Home (p. 93) | Personalised rows | Current Home |
| Figure 5.9.2.3–5.9.2.5 Recipe Description (pp. 94–96) | Parsed amounts, servings scaler, ratings, new Similar results | Current recipe page (ingredients with amounts, scaler, Similar) |
| Figure 5.9.2.6 Community Posting (p. 97) | Search by author, "No posts match" | Current Community |
| Figure 5.9.2.7 Shopping List (p. 98) | Pantry, almost-ready, grocery suggestions | Current Pantry and shopping list |
| Figure 5.9.2.8–5.9.2.9 Profile (pp. 99–100) | Dashboard card, follower lists, Insights without pairings, new diet options | Current Profile; new figures for Dashboard and Followers |
| Figure 5.9.2.10 Recipe Submission (p. 101; "Submition" typo) | Auto-growing lists, voice and paste entry | Current Post screen and the "Speak or paste" sheet |
| *(new)* Dashboard | Not in FYP 1 | Mobile Dashboard: headline, stats, streak, ingredient graph |
| *(new)* Followers list | Not in FYP 1 | Follow list screen |
| *(new)* Evaluation charts | — | NDCG@K / Hit@K bars from section 7 |

---

## 11. Questions for you
1. **Which branch is final?** The uncommitted work is on local `ktest-merge-shahir`. Will Shahir merge it into `main`, and which commit will you submit?
2. **Web features:** should the FINAL report report FR13 per app (mobile can change e-mail, web cannot)? Shahir's web was only partly checked here.
11. **Grocery method (updated):** switch the web Grocery endpoint to the evaluated Jaccard formula, or evaluate the unlock-counting method mobile uses?
3. **Stakeholder sessions in FYP 2:** were there any supervisor or domain-expert meetings after AP1 to add to Chapter 4?
4. **Deployment:** will the system be hosted for the assessors? That decides how NFR-02/03/04 are reported.
5. **Evaluation:** do you want the recipe–ingredient link prediction evaluation (AUC, Hits@10, MRR) added, and can you recruit real users for user–recipe interactions and a SUS test?
6. **Parser accuracy:** will you label the 280-line sample before submission?
7. **Dataset wording:** the report says two Kaggle datasets, but the database holds 57 "dataset" recipes. Which Kaggle dataset(s) were those 57 from, and should the TikTok collection be described as the main source?
8. **HANDOFF claim I couldn't confirm:** "397 creator recipes rewritten into English". Is it still accurate? (The "(kem)" heading note it mentions is not in this PDF.)
9. **SMTP:** will you provide an e-mail account for password-reset codes (FR07), or report it as a limitation?
10. **Videos:** will you get Shahir's video-to-recipe list so the 25 Cloudinary videos can be linked to posts?
