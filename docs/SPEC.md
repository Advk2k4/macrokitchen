# MacroKitchen: Technical Spec & Architecture Plan

> Working name. Personal high-protein meal planner, recipe manager, pantry tracker, grocery list, macro logger and AI sous-chef.
> Status: **spec v1 (2026-12-01)**, ready to build. Running cost: **$0/month**, with no credit card anywhere.

---

## 1. Goals & constraints

| Constraint | Decision |
|---|---|
| Devices | MacBook Pro (planning) + iPhone (stove / store), installed as a Home Screen PWA |
| Cost | $0/month. Vercel Hobby, Supabase Free, Gemini API free tier, USDA FDC, Open Food Facts |
| Units | Grams and millilitres internally. Unit inputs (eggs, scoops, tbsp) are converted to grams on entry |
| Users | Built for one person first, with **households** so Shreeya or roommates can share recipes, pantry, grocery list and the meal plan. Logs, weight, targets and chat stay private to each person |
| Offline | Grocery list, pantry, today's log and recipes (read) work fully offline and sync in the background |
| AI | Gemini Flash (free tier) is the main provider. An OpenAI-compatible fallback (Groq / OpenRouter `:free`) can be configured. **No Anthropic paid API** |

**Design rule: AI is a convenience, never a dependency.** Macro maths, scaling, "cook with what I have" matching, grocery generation and expiry estimates are all **deterministic code**. The app stays fully usable when free-tier AI quotas run out. AI is only used for chat, vision (labels, fridge, dish photos), recipe import parsing and drafting meal plans.

---

## 2. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Framework | **Next.js (App Router) + TypeScript** | One codebase. Server routes keep API keys hidden. Deploys to Vercel for free |
| UI | **Tailwind CSS + shadcn/ui** (Radix) | Fast to build and accessible. Large touch targets for kitchen use |
| Charts | Recharts | Macro rings, weight trend, weekly report |
| Backend | **Supabase**: Postgres + Row Level Security, Realtime, Storage, Auth | Covers sync, storage and auth in one free tier |
| Local store | **Dexie (IndexedDB)** + `dexie-react-hooks` | Offline-first local mirror. The UI reads from local data, so it's instant |
| Sync | Custom outbox + Supabase Realtime + delta pull (see §6) | Robust offline writes, live updates across devices |
| Service worker | Hand-written `public/sw.js` (M0). Can switch to Serwist (`@serwist/turbopack`) if precaching gets more complex | Precaches the app shell and caches images at runtime |
| AI SDK | **Vercel AI SDK** (`ai`, `@ai-sdk/google`, `@ai-sdk/openai-compatible`) | One interface for Gemini, Groq and OpenRouter. Streaming and tool calling built in |
| Validation | Zod | Shared schemas for forms, API routes and AI tool arguments |
| Barcode | `zxing-wasm` / `barcode-detector` polyfill | iOS Safari has no native `BarcodeDetector`. Works with the iPhone camera |
| Images | `browser-image-compression` | Compresses on the device before upload |
| Testing | Vitest (macro engine, scaler, grocery maths, sync), Playwright (key flows) | The maths must be provably right |

### Free-tier realities (designed around)

- **Gemini free tier.** Rate limits and daily caps are low and Google changes them often. Model IDs live in env vars (`AI_PRIMARY_MODEL`, `AI_VISION_MODEL`). A 429 response automatically falls back to the next provider in the chain. Images are downscaled to about 1024 px before sending. **Privacy note:** Google's free-tier terms let it use prompts to improve its products, and humans may review them. Fridge photos and recipes are fine to send. Avoid putting anything sensitive in chat.
- **Supabase Free** gives 500 MB database and 1 GB storage. It **pauses after 7 days with no activity**, which daily use prevents. A small Vercel Cron ping (free) keeps it awake while you travel.
- **Vercel Hobby** is for personal, non-commercial use, which fits. Serverless functions have time limits, so chat responses stream and imports run as short steps.
- **Open Food Facts** needs a descriptive `User-Agent` (app name + contact) and is rate-limited. Lookups are cached in the `foods` table so each barcode is only fetched once.
- **USDA FDC** needs a free API key from api.data.gov (about 1,000 requests/hour). Results are cached in `foods`.

---

## 3. System architecture

```
 iPhone PWA / Mac browser
 ┌──────────────────────────────────────────┐
 │ React UI ──reads──> Dexie (IndexedDB)     │
 │    │ writes              ▲   ▲            │
 │    ▼                     │   │ realtime    │
 │ Outbox queue ──flush──┐  │   │ + delta pull│
 │ Service worker (Serwist: shell + images)  │
 └───────────────────────┼──┼───┼────────────┘
                         ▼  │   │
               ┌────────────────────────┐        ┌──────────────────┐
               │ Supabase               │        │ Vercel (Next.js) │
               │ Postgres + RLS         │◄──JWT──│ /api/ai/*        │──► Gemini (primary)
               │ Realtime               │        │ /api/foods/*     │──► Groq / OpenRouter (fallback)
               │ Storage (photos)       │        │ /api/import/*    │──► USDA FDC, Open Food Facts
               │ Auth (email OTP)       │        │ cron keep-alive  │
               └────────────────────────┘        └──────────────────┘
```

- The client talks to Supabase directly for CRUD (RLS enforces access).
- Next.js API routes only handle work that needs a secret key or server-side fetching: AI, USDA, Open Food Facts proxy and caching, and recipe URL import. AI tools run **on the server using the user's own Supabase JWT**, so the AI can never reach data the user can't.

### Auth

- **Email one-time code (6 digits)**, not magic links. On iOS, a Home Screen PWA has **separate storage from Safari**, so a magic link would sign you into Safari instead of the app. Typing the code into the app avoids this.
- Long-lived sessions, so you sign in about once per device.
- Household invites use a share code or link. The invited person signs in and joins.

---

## 4. Data model (Postgres)

All tables have `id uuid` (generated on the client, so offline inserts work), `created_at`, `updated_at` (trigger-maintained) and `deleted_at` (soft delete, needed for sync). **Scope** says who can see each table:

- 🏠 household-shared: any member can read and write
- 👤 private to one user

### Identity & settings
| Table | Scope | Key columns |
|---|---|---|
| `profiles` | 👤 | `user_id`, `display_name`, `height_cm`, `goal_weight_kg`, `day_rollover_hour` (default 3, so a 1 am snack counts as "yesterday"), `active_household_id` |
| `households` | 🏠 | `name`, `invite_code` |
| `household_members` | 🏠 | `household_id`, `user_id`, `role` (`owner`/`member`) |
| `nutrition_targets` | 👤 | `user_id`, `day_type` (`standard`/`high`), `kcal`, `protein_g`, `carbs_g`, `fat_g`, `fiber_g` |
| `training_schedule` | 👤 | `user_id`, `weekday` 0–6, `day_type`, `label` ("Lift + Run") |
| `day_overrides` | 👤 | `user_id`, `date`, `day_type` |
| `body_weights` | 👤 | `user_id`, `date`, `kg` |

**Default targets** (editable):

| Day type | kcal | Protein | Fat | Carbs |
|---|---|---|---|---|
| Standard | 1,900 | 165 g | 55 g | ~186 g |
| High-Activity | 2,500 | 175 g | 70 g | ~292 g |

Carbs are calculated as `(kcal − 4·P − 9·F) / 4`.

### Foods (the nutrition database)
| Table | Scope | Key columns |
|---|---|---|
| `foods` | global cache / 🏠 custom | `scope` (`global`/`household`), `source` (`usda`/`off`/`custom`/`ai_label`), `source_ref` (FDC id / barcode), `name`, `brand`, `barcode`, per-100 g `kcal`, `protein_g`, `carbs_g`, `fat_g`, `fiber_g`, `sugar_g`, `sodium_mg`, `density_g_per_ml`, `macro_relevant` bool, `must_weigh` bool, `category`, `pantry_mode` (`exact`/`status`), `default_store` (`indian`/`regular`), `shelf_life` jsonb `{fridge, freezer, pantry, opened}` in days, `verified` bool |
| `food_units` | follows food | `food_id`, `unit` ("egg (large)", "scoop", "tbsp", "bottle"), `grams` |
| `staples` | 👤 | `user_id`, `food_id`, `default_amount_g`, `sort`. The "My Foods" quick-add bar |

Rules:
- `macro_relevant = false` for dry spices and "to taste" items. Their macros count as 0.
- `must_weigh = true` for calorie-dense items: oils, ghee, butter, cream, nuts (cashews), sugar, cheese. The UI **won't accept "to taste" or volume guesses** for these. You enter grams, or ml converted with the food's density.
- Seeded at first run: your staples (ON Gold Standard Whey, Core Power 42g, non-fat Greek yogurt, eggs, egg whites, milk, chicken breast and thigh) plus about 80 Indian pantry staples (atta, besan, basmati, toor/moong dal, paneer, ghee, kasuri methi, cashews, Schezwan sauce, Buldak sauce, masalas) with per-100 g values and unit weights.

### Recipes
| Table | Scope | Key columns |
|---|---|---|
| `recipes` | 🏠 | `title`, `description`, `cuisine`, `protein_source`, `equipment[]` (air_fryer, kadhai, wok, induction, oven, stovetop), `prep_min`, `cook_min`, `effort` (`lazy`/`chef`), `tags[]`, `base_servings` (default 1), `typical_yield_ratio` (cooked ÷ raw, learned from past batches), `source_url`, `notes`, `steps` jsonb `[{text, timer_sec?, ingredient_refs[]}]`, `cover_photo_id` |
| `recipe_ingredients` | 🏠 | `recipe_id`, `food_id`, `raw_grams`, `display_qty`, `display_unit`, `group` ("Marinade", "Gravy"), `optional`, `note`, `sort` |
| `recipe_versions` | 🏠 | `recipe_id`, `snapshot` jsonb, `changed_by`, `reason`. Every edit and every AI tweak is kept |

### Cooking & logging
| Table | Scope | Key columns |
|---|---|---|
| `batches` | 🏠 | `recipe_id` (nullable for one-off cooks), `cooked_at`, `scale_factor`, `ingredients_snapshot` jsonb (actual raw grams used), `total_kcal/p/c/f` (snapshot), `cooked_yield_g` (weighed), `remaining_g`, `servings` (fallback if not weighed), `location` (fridge/freezer), `expires_on`, `photos` |
| `food_logs` | 👤 | `user_id`, `log_date` (after day rollover), `meal_slot` (breakfast/lunch/dinner/snack/pre/post-workout), `kind` (`food`/`batch`/`combo`/`quick`), `food_id`/`batch_id`/`combo_id`, `grams`, `kcal`, `protein_g`, `carbs_g`, `fat_g` (**snapshots**), `note`, `photo_id` |
| `combos` + `combo_items` | 👤 | Saved meals/snacks ("Greek yogurt + whey bowl", "Stevia chai"), each item a food + grams |

### Pantry, planner & grocery
| Table | Scope | Key columns |
|---|---|---|
| `pantry_items` | 🏠 | `food_id`, `location` (fridge/freezer/pantry), `qty_g` (exact mode), `status` (`have`/`low`/`out`, status mode), `purchased_on`, `opened_on`, `expires_on`, `expiry_source` (`auto`/`manual`) |
| `meal_plan_entries` | 🏠 | `date`, `slot`, `recipe_id` or `batch_id`, `servings`, `for_user_ids[]`, `batch_group_id` (one prep covering several days), `status` (`planned`/`cooked`/`skipped`) |
| `grocery_items` | 🏠 | `name`, `food_id?`, `qty_g?`, `display_qty`, `display_unit`, `store` (`indian`/`regular`/custom), `category` (Produce, Meat, Dairy, Spices & Masalas, Grains & Dal, Sauces, Frozen, Snacks, Household), `source` (`plan`/`manual`/`out_of_stock`/`ai`), `source_recipe_id?`, `checked`, `checked_by`, `checked_at`, `restock_on_check` bool, `note`, `photo_ids[]` |
| `stores` | 🏠 | Custom stores beyond the two defaults (e.g. "Costco", "Patel Brothers") |

### Media & AI
| Table | Scope | Key columns |
|---|---|---|
| `photos` | 🏠 or 👤 | `storage_path`, `thumb_path`, `kind` (`prep`/`plated`/`packaging`/`label`/`fridge`/`grocery_ref`), `entity_type`, `entity_id`, `width`, `height`, `bytes` |
| `chat_threads` | 👤 | `title`, `pinned`, `last_message_at` |
| `chat_messages` | 👤 | `thread_id`, `role`, `content`, `parts` jsonb (tool calls/results, preview cards), `provider`, `model`, full-text `tsv` |
| `ai_memories` | 👤 | Short durable facts the AI saves ("prefers extra garlic in pasta", "no tomatoes in daal") and loads into its system prompt |
| `action_log` | 👤 | `actor` (`user`/`ai`), `action`, `table`, `row_id`, `before` jsonb, `after` jsonb, `undone_at`. Powers the Undo toast and the AI audit trail |

### Row Level Security
- 🏠 tables: `household_id in (select household_id from household_members where user_id = auth.uid())`.
- 👤 tables: `user_id = auth.uid()`.
- Global `foods` rows: readable by everyone. Only the service role (server routes) can write them.
- Storage buckets `household-media/{household_id}/…` and `user-media/{user_id}/…` follow the same rules.

---

## 5. Core engines (pure TypeScript, unit-tested)

### 5.1 Macro engine
```
macros(food, grams) = food.per100 × grams / 100   (0 if !macro_relevant)
recipeTotals         = Σ macros(ingredient.food, ingredient.raw_grams)
perServing           = recipeTotals / servings
```
**Raw-to-cooked batch logging** (your method):
1. Cook a batch. The app snapshots the actual raw ingredient grams (after any changes during cooking) into `batches.ingredients_snapshot`.
2. Weigh the whole cooked batch and enter `cooked_yield_g`.
3. Log "I ate 180 g". Macros = `batchTotals × 180 / cooked_yield_g`. `remaining_g` goes down.
4. Shreeya can log her grams from the **same batch**, and each log updates `remaining_g`.
5. If you skip weighing, it falls back to `servings`, with a "not weighed" badge.
6. Each new yield updates `recipes.typical_yield_ratio`, so the app gets better at predicting cooked weight.

Logs store **macro snapshots**, so editing a recipe later never changes your history.

### 5.2 Scaler
Three modes, all scaling every `raw_grams` by a factor and recalculating:
- **Servings:** 1× (default), 2×, or custom. `factor = target / base_servings`.
- **Target cooked weight:** "I want about 1,200 g cooked". `factor = target / (raw_total × typical_yield_ratio)`.
- **Anchor ingredient:** "I have 450 g chicken". `factor = 450 / recipe_chicken_grams`. Very useful for "cook with what I have".

Display rounding: whole grams. Eggs round to whole eggs, with the gram difference shown.

### 5.3 "Cook With What I Have" matcher
Ranks your saved recipes with no AI:
- **Coverage:** share of macro-relevant ingredients you have enough of, plus status items marked `have`.
- **Urgency:** bonus for ingredients and batches expiring within 2 days.
- **Macro fit:** scales the recipe (anchor scaling on its main protein) to fit your remaining kcal and protein for the day. Shows "fits: 712 kcal / 68 g P" or "over by 150 kcal".
- **Filters:** Lazy / Chef, max time, equipment.

The result is a ranked list showing missing ingredients, with a one-tap "add missing to grocery list". The "✨ Ideas" button sends the top pantry items and remaining macros to the AI for **new** recipe suggestions.

### 5.4 Grocery generator
1. Collect planned meals in a date range (default: the next 7 days), scaled by servings.
2. Add up raw grams per food.
3. Subtract pantry stock: exact quantities for `exact`-mode items. Items in `status` mode are skipped if `have`, added if `low`/`out`.
4. Round up to purchase units (e.g. eggs → dozens, chicken → about 1 kg packs) using `food_units`.
5. Merge with manual and out-of-stock items, de-duplicated by `food_id`. Group by **store → category**.

### 5.5 Expiry estimator
Expiry = `purchased_on + shelf_life[location]`. Opening an item shortens it to `shelf_life.opened`. Default table seeded per category, e.g.:

| Item | Fridge | Freezer | Opened |
|---|---|---|---|
| Raw chicken | 2 d | 270 d | |
| Cooked batch | 4 d | 90 d | |
| Greek yogurt | 14 d | | 7 d |
| Eggs | 35 d | | |
| Milk | 7 d | | 5 d |
| Paneer | 7 d | | 4 d |
| Cooked rice | 4 d | | |

Cooked batches appear in the pantry automatically, so leftovers come up in "Use It Up First".

### 5.6 Pantry deduction
Logging a cook (creating a batch) shows a **deduction sheet**: each ingredient comes pre-filled with what will be subtracted, and you can adjust or skip each one. Confirming subtracts the amounts. Quantities that would go below 0 are clamped to 0 and marked `low`.

---

## 6. Offline & sync design

**Local-first:** the UI always reads from and writes to Dexie, so it's instant and works offline.

1. **Write:** the change is applied to Dexie, then queued in `outbox` as `{table, op, row, client_ts}`, and `action_log` records it for undo.
2. **Flush:** when online (on page load, coming back to the foreground, the `online` event, or every 30 s), the outbox upserts to Supabase in order. Failed items retry with backoff.
3. **Receive:** a Supabase Realtime `postgres_changes` subscription per household and user table writes incoming rows into Dexie, so the UI updates live.
4. **Catch up:** on reconnect, a delta pull fetches `updated_at > last_synced_at` per table. This covers anything Realtime missed while the app was closed (iOS suspends background PWAs).
5. **Conflicts:** last write wins per row, by server `updated_at`. Grocery `checked` is a simple toggle, and pantry quantities change through `adjust_pantry(delta)` RPC calls, so two people restocking at once don't overwrite each other.
6. **Photos offline:** the compressed image blob is stored in Dexie and uploaded when back online. A local preview is shown in the meantime.

**Synced locally:** the household's recipes, foods in use, pantry, grocery list, this week's plan, and the user's last 30 days of logs, combos and staples. Chat and older history load on demand.

---

## 7. AI sous-chef

### Providers
`lib/ai/providers.ts` sets up a chain: **Gemini Flash** (chat + vision) → **Groq** (fast text fallback) → **OpenRouter `:free`** (last resort). Keys are stored as Vercel env vars, and each fallback is optional. On a 429 or 5xx, the request moves to the next provider, and the UI shows a small "via Groq" chip. If every provider is unavailable, the chat shows "AI is resting. The rest of the app works normally," and the deterministic features keep working.

### Context, built per request
- System prompt: your profile, cuisine preferences, ingredient rules (no tomatoes in daal chawal, white or creamy base on pizza-style dishes, stevia or monk fruit for sweetening), equipment list, metric-only rule, `ai_memories`.
- Live snapshot: today's day type, remaining kcal and macros, pantry items expiring soon, the active recipe if you opened chat from cooking mode.
- Everything else is fetched **through tools**, which keeps prompts small enough for free-tier limits.

### Tools (server-side, run with the user's JWT)
| Tool | Write level |
|---|---|
| `get_today_summary`, `get_pantry`, `search_recipes`, `get_recipe`, `get_grocery_list`, `get_week_plan`, `search_foods`, `compute_macros` | read |
| `mark_out_of_stock(food, add_to_grocery=true)`, `add_grocery_items`, `check_grocery_item`, `update_pantry_item`, `log_food`, `remember(fact)` | **immediate + Undo toast** |
| `propose_recipe` / `propose_recipe_edit` | **Preview card**, then `save_recipe` runs after you tap confirm |
| `propose_pantry_bulk_update` (from a fridge photo) | **Preview card** (checklist of items, editable before confirming) |
| `propose_meal_plan(days, constraints)` | **Preview card** (week grid, editable) |

Macros are **never estimated by the model** for saved recipes. The model proposes ingredients and grams, then `compute_macros` uses the foods database. Ingredients the database doesn't know are flagged "unmatched", and you pick a match or scan a label.

### Vision flows
- **Nutrition label:** photo → structured per-100 g values and serving size → preview → saved as a `foods` row (`source = ai_label`).
- **Fridge or pantry photo:** detected items with estimated quantities → bulk-update preview.
- **Dish progress:** "does this look done?" style advice. Nothing is written.

### Chat history
Threads are persistent and searchable with Postgres full-text search. Older turns in a long thread are replaced by a short summary to stay within context limits. `ai_memories` hold durable preferences across threads, and you can view and edit them in Settings.

---

## 8. Recipe import

- **URL:** a server-side fetch reads schema.org `Recipe` JSON-LD, which most recipe sites include. If there isn't any, the AI extracts the recipe from the page text. Ingredients are converted to grams with `food_units` and density, matched to foods, and shown in a preview to confirm.
- **YouTube:** the AI parses the video description and title. If the provider supports video understanding on the free tier, the video URL is sent to Gemini. Amounts it can't determine are flagged for you to fill in.
- **Bulk import** (Apple Notes paste, text, screenshots): split into recipes, then a review queue where you confirm each one. This runs in steps, so it respects rate limits and serverless time limits.

---

## 9. Screens & UX

**Routing rule:** no dynamic URL segments for signed-in screens. Details open as sheets (bottom sheet on iPhone, dialog on Mac), so every screen is a fixed route the service worker can precache for offline use.

Bottom tab bar on iPhone, sidebar on Mac:

1. **Today:** day-type pill (Standard / High, one tap to override), kcal ring plus P/C/F bars, remaining budget, staples quick-add bar, "repeat yesterday's breakfast", meal list, "Hit my protein" suggestions (deterministic: staples and batches that close the gap; AI ideas on request), weight entry.
2. **Recipes:** search and filters (cuisine, protein, equipment, Lazy/Chef, time), recipe detail with scaler, macros (per serving and per batch), photos (prep / plated / packaging), version history, **Cook** button.
3. **Cooking mode:** full-screen steps, **screen wake lock**, tap-to-start timers built into steps (several can run at once), ingredient checklist with **"I'm out / low"** on every ingredient (deducts from the pantry and adds to the grocery list, with Undo), chat button that already knows which recipe you're cooking. At the end: weigh the cooked yield, review the pantry deduction sheet, take a plated photo, log your portion.
4. **Pantry:** Fridge / Freezer / Pantry tabs, "Use It Up First" strip, exact-gram items and Have/Low/Out chips, barcode add, fridge-photo add, **Cook With What I Have**.
5. **Plan:** week grid, drag recipes in, batch-prep groups covering several days, "✨ Draft my week", "Generate grocery list".
6. **Grocery:** grouped by store, then category. Large check rows, reference photos on items (tap to enlarge), restock-on-check, works offline, live updates when Shreeya checks something off.
7. **Chat:** threads, streaming replies, tool-action chips with Undo, preview cards, photo attach.
8. **Progress:** weight trend (7-day moving average, line toward 80 kg, projected date), weekly report (average kcal and protein vs. target, days protein target was hit, adherence by day type).
9. **Settings:** targets, training schedule, day rollover hour, household and invites, stores, staples, AI providers and memories, data export (JSON/CSV).

iOS PWA details: `manifest.json` (standalone, icons, theme), Apple splash screens, safe-area insets, touch targets of at least 44 px, number keypad for gram inputs, camera through `<input capture>` and `getUserMedia` for barcodes.

---

## 10. Edge cases handled

- Recipe edited after it was logged → logs keep their macro snapshots, and `recipe_versions` keeps the history.
- Two people eating from one batch → both log from the same `batch`, and `remaining_g` is tracked.
- Late-night eating → `day_rollover_hour` (default 3 am).
- ml for fats and dairy → density conversion (oil 0.92, ghee 0.91, milk 1.03 g/ml). Volume entry for `must_weigh` items warns you to weigh instead.
- Open Food Facts entries with missing or obviously wrong macros (e.g. P·4 + C·4 + F·9 off by more than 20% from the listed kcal) → flagged "unverified", and you can fix them with a label scan.
- Duplicate foods (USDA + OFF + custom) → search ranks your own and verified foods first. Merge tool in Settings.
- Barcode scanned offline → queued for lookup, with a placeholder item created right away.
- Pantry going negative → clamped to 0, marked `low`, and offered for the grocery list.
- Restocking without a known quantity → falls back to the default purchase unit (e.g. 1 dozen eggs, 907 g yogurt tub).
- Free-tier AI unavailable → deterministic features keep working, with a clear message.
- Supabase project pausing → cron keep-alive. Data export available any time.
- Magic link opening in Safari instead of the PWA → avoided by using email codes.

---

## 11. Project structure

```
MealPlanner/
  app/                    # Next.js routes: (tabs)/today, recipes, cook/[id], pantry, plan, grocery, chat, progress, settings
    api/ai/chat/          # streaming chat + tools
    api/ai/vision/        # label / fridge extraction
    api/foods/            # USDA + OFF search/barcode proxy with caching
    api/import/           # URL / YouTube / bulk import
    api/cron/keepalive/
  components/             # ui/ (shadcn), macro-ring, scaler, grocery-row, timer, preview-cards...
  lib/
    engine/               # macros.ts, scaler.ts, matcher.ts, grocery.ts, expiry.ts  (pure, tested)
    sync/                 # dexie schema, outbox, realtime, delta pull
    ai/                   # providers.ts, tools.ts, prompts.ts, memory.ts
    supabase/             # client/server helpers, generated types
    images.ts             # compression + upload
  supabase/
    migrations/           # SQL schema, RLS, RPCs, triggers
    seed/                 # staples, Indian pantry foods, shelf-life table, units
  public/                 # manifest, icons, splash
  tests/                  # vitest + playwright
  docs/SPEC.md
```

Environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `AI_PRIMARY_MODEL`, `AI_VISION_MODEL`, `GROQ_API_KEY?`, `OPENROUTER_API_KEY?`, `USDA_API_KEY`, `OFF_USER_AGENT`, `CRON_SECRET`.

---

## 12. Build milestones

Each milestone ends deployed to Vercel and usable on the iPhone.

| # | Milestone | Done when |
|---|---|---|
| M0 | Scaffold, Supabase schema + RLS, email-code auth, households, PWA shell, Vercel deploy | Installable on iPhone, signed in on both devices |
| M1 | Foods: USDA/OFF search + caching, barcode scan, My Foods, unit conversions, seed data | Can scan Core Power and search "chicken thigh raw" |
| M2 | Recipes + macro engine + scaler + photos (compressed uploads) | Chicken 65 entered, scaled 2×, macros correct (unit-tested) |
| M3 | Today dashboard, logging (foods/batches/combos/staples), day types + schedule, weight log | A full day logged end-to-end against the right target |
| M4 | Offline sync layer (Dexie, outbox, realtime, delta pull) | Edit on Mac → appears on iPhone in about 1 s. Airplane-mode edits sync later |
| M5 | Pantry, expiry estimator, deduction sheet, Cook With What I Have | Cooking a batch deducts from the pantry. Expiring chicken comes first |
| M6 | Grocery generator, stores/categories, reference photos, restock-on-check, out-of-stock trigger | Plan → list → shop offline → checked items restock the pantry |
| M7 | Weekly planner + batch-prep groups | One prep spread over Mon–Wed lunches |
| M8 | AI chat: providers + fallback, tools, Undo, preview cards, history + memories | The three example prompts from the brief work |
| M9 | Vision (labels, fridge), recipe import (URL/YouTube/bulk), AI week drafts | Label photo becomes a verified food. A pasted URL becomes a recipe |
| M10 | Cooking mode (wake lock, timers), weekly report, progress charts, polish | Cooking Changezi start to finish from the phone |

---

## 13. Setup you'll do once (all free, no card)

1. Supabase account → new project → copy the URL, anon key and service role key.
2. Google AI Studio → create a Gemini API key.
3. api.data.gov → USDA FDC API key.
4. Optional: Groq and/or OpenRouter keys for fallback.
5. Vercel account linked to GitHub → import the repo → add the env vars.
