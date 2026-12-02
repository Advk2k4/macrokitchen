# MacroKitchen

Personal high-protein meal planner, recipe book, pantry, grocery list, macro logger and AI sous-chef.
Installable PWA for Mac + iPhone. **$0/month stack:** Next.js on Vercel Hobby, Supabase Free, Gemini free tier.

Full spec: [docs/SPEC.md](docs/SPEC.md)

## Status

| Milestone | State |
|---|---|
| **M0** Scaffold, schema + RLS, email-code auth, households, PWA shell | ✅ done locally · ⏳ cloud deploy (needs your accounts, see below) |
| **M1** Foods: USDA search, Open Food Facts + USDA barcode lookup, camera scanner, label entry, My Foods, 84 starter foods | ✅ done locally |
| **M2** Recipes: raw-weight editor with food picker, per-serving / batch / per-100 g-cooked macros, scaler (servings, target cooked weight, "I have 450 g chicken"), compressed prep/plated/packaging photos, version history + restore | ✅ done locally |
| **M3** Today: kcal ring + macro bars vs Standard/High target, My Foods quick-add, log foods / leftovers / combos / quick entries, edit + Undo, repeat yesterday, "Hit my protein", weight with 7-day average. "Log a cook" turns a weighed pot into a batch anyone in the household can log grams from. Targets, weekly schedule, day start and goal weight in Settings | ✅ done locally |
| **M4** Offline-first sync: every screen reads a local IndexedDB copy, every change applies instantly and queues in an outbox, Realtime + delta pulls bring other devices' edits in under a second, airplane-mode edits sync when you're back (deletes too, via tombstones). Offline banner shows waiting changes; a change the server rejects is rolled back and reported | ✅ done locally |
| **M5** Pantry: Fridge / Freezer / Pantry tabs, exact grams or Have / Low / Out, add by search or barcode, auto-estimated expiry (opening shortens it), "Use it up first" with leftovers included. "Log a cook" ends with a deduction sheet (soonest-expiring stock first, clamps at 0 and offers the grocery list). Cook With What I Have ranks recipes by stock, expiring items and today's macros, scales to the protein you have, and adds missing items to the list | ✅ done locally |
| **M6** Grocery list: split by store (Indian / Regular / your own) and aisle, quick add with saved-food suggestions, "Fill" from planned meals (scaled by servings, pantry stock subtracted, rounded up to packs) or from one recipe. Checking an item off restocks the pantry with a fresh expiry (Undo puts it back); items that run out in the pantry land here. Reference photos per item (kept on the food), notes, works offline and syncs live between phones | ✅ done locally |
| **M7** Weekly planner: Mon–Sun grid (stacked days on iPhone, 7 columns on a Mac with drag-and-drop), breakfast / lunch / dinner / snack, recipes, leftovers or notes, who's eating and servings. "Cook once, eat it again" spreads one prep over several meals (e.g. Mon–Wed lunches); cooking it from the plan makes the batch and links the later meals as leftovers. Planned kcal / protein per day against that day's target, Done / Skip, move, Repeat last week, and Grocery list straight from the week | ✅ done locally |
| **M8** Sous-chef chat: free-tier AI only (Gemini Flash → Groq → OpenRouter `:free`, next one answers on a rate limit; "AI is resting" when all are busy). Knows today's macros left, your pantry, recipes, plan and grocery list. Can mark things out of stock, add to / check off the grocery list, update the pantry, log food and remember preferences, each with Undo. New recipes and edits come back as cards with macros calculated from your foods database and are only saved when you tap Save. History with search and pins; memories editable in Settings | ✅ done locally |
| **M9** Photos and import: a nutrition-label photo fills the new-food form (check it, save, and it's a verified "Label scan" food); a fridge / freezer / pantry photo becomes a checklist that adds or updates stock, with Undo. Import recipes from a link (schema.org data first, no AI needed for most sites; YouTube from the description or, with Gemini, the video), pasted notes (several recipes split into a review queue) or screenshots. Lines are parsed and converted to grams from your foods, then open in the recipe editor with anything to check flagged. "Draft" on the planner fills empty slots from your own recipes towards each day's target; repeated recipes become cook-once preps | ✅ done locally |
| **M10** Cooking mode: "Start cooking" on a recipe goes full screen with the screen kept awake, an ingredient checklist (mark anything **Out** or **Low**: the pantry updates and it goes on the grocery list, with Undo), one big step at a time, and tap-to-start timers read from the step text (several at once; they keep ringing if you minimize to ask the sous-chef, who knows what you're cooking). Done → weigh and log the batch, the pantry deduction, then a plated photo for the recipe cover. Progress: weigh-ins with the 7-day average, a goal line and a projected goal date; a weekly report (average calories and protein vs target, protein days hit, adherence by day type). Settings → Your data exports everything as JSON or the food log / weights as CSV. A daily Vercel Cron ping keeps the free Supabase project from pausing | ✅ done locally |

## Local development

Needs Node ≥ 20.9 and Docker Desktop running.

```bash
npm install
npm run db:start      # local Supabase in Docker (API :54321, Mailpit inbox :54324)
npm run db:reset      # apply migrations from supabase/migrations
npm run dev           # http://localhost:3000
```

`.env.local` points at the local stack (`npx supabase status` prints the keys).
Sign-in codes for local accounts land in Mailpit at http://127.0.0.1:54324.
For the sous-chef, add a free `GEMINI_API_KEY` (https://aistudio.google.com/apikey, no card) and optionally `GROQ_API_KEY` / `OPENROUTER_API_KEY` as fallbacks.
Without keys, `AI_MOCK=1` in `.env.local` gives a scripted dev-only mock that exercises the tools.

Checks:

```bash
npm test              # unit tests (vitest)
npm run test:smoke    # end-to-end auth, RLS, household sharing, recipe saves and shared-batch logging against local Supabase
npm run lint && npm run build
```

## One-time cloud setup (all free, no credit card)

### 1. Supabase
1. Create a project at supabase.com (free plan). Pick region **East US**, closest to Massachusetts.
2. **Authentication → Email Templates:** edit both **Magic Link** and **Confirm signup** so the body shows the code:
   ```html
   <h2>Your MacroKitchen sign-in code</h2>
   <p style="font-size:32px;font-weight:700;letter-spacing:6px">{{ .Token }}</p>
   ```
   Without this, the email only contains a link, and links can't sign in an iPhone Home Screen app.
3. **Authentication → URL Configuration:** set Site URL to your Vercel URL once you have it.
4. Push the schema from this repo:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npm run db:push
   ```
5. **Project Settings → API:** copy the Project URL and the **publishable (anon)** key.

> Supabase's built-in email sender only allows a few emails per hour. That's fine because you sign in once per device. Free projects pause after 7 days of no use; the daily cron ping (step 3) keeps them awake even when you don't open the app.

### 2. USDA API key (free, instant)
Sign up at https://fdc.nal.usda.gov/api-key-signup (an api.data.gov key, emailed immediately).
Without it the app uses USDA's shared `DEMO_KEY`, which allows only ~30 searches an hour.

### 3. Vercel
1. The repo is already on GitHub (private): `Advk2k4/macrokitchen`.
2. vercel.com → sign in with GitHub → Add New Project → import `macrokitchen` (Hobby plan).
3. Environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API → secret key; server-only, used to cache foods), `USDA_API_KEY`,
   `GEMINI_API_KEY` (and optionally `GROQ_API_KEY`, `OPENROUTER_API_KEY`) for the sous-chef, and `CRON_SECRET` (any long random string: `openssl rand -hex 32`). All free tiers, no card.
   `vercel.json` schedules `/api/cron/keepalive` once a day (Hobby allows daily crons), which runs one tiny query so Supabase never sees 7 idle days.
4. Deploy, then put the resulting `https://….vercel.app` URL into Supabase's Site URL (step 1.3).

### 4. iPhone
Open the Vercel URL in **Safari** → Share → **Add to Home Screen**. Open it from the Home Screen and sign in with the emailed code.
Do the same in Safari or Chrome on the Mac (Chrome: install icon in the address bar; Safari: File → Add to Dock).

### 5. Inviting Shreeya / roommates
Settings → Household → share the 8-character invite code. They sign in, then enter it under **Join a household**.
Recipes, pantry, grocery list and meal plan are shared. Logs, weight, targets and chats stay private.

## How sync works

- **Reads** come from IndexedDB (`lib/sync/schema.ts`) through `useLiveQuery`, so screens open instantly and work offline.
- **Writes** (`lib/sync/mutate.ts`) change the local copy and queue an op in the outbox in one transaction. The engine pushes the outbox in order; network errors retry with backoff, while errors the server will always reject (constraint, permission) drop the op, refetch the row and show a banner.
- **Pulls** are deltas on `(updated_at, id)` with a 10 s overlap. Hard deletes reach other devices through the `deleted_rows` tombstone table. Rows with queued local changes are never overwritten by a pull.
- **Realtime** is only a trigger: a change event schedules a debounced pull of that table (about 0.5 s end to end). A safety-net pull runs every 2 minutes (every 30 s if Realtime is down), on focus and on reconnect.
- Food logs sync the last 30 days on a new device; older days load when you open them. USDA search, barcode lookups for new products, photo uploads and recipe version history need a connection.

## Project layout

```
app/(app)/*          signed-in screens (Today, Plan, Recipes, Pantry, Grocery, Sous-chef, Progress, Settings)
app/login            email-code sign-in
lib/                 supabase client, session provider, date helpers, types
components/          app shell (sidebar + iPhone tab bar), shared UI
app/(app)/foods      food search, barcode scan, label entry, My Foods
app/api/foods/*      USDA search, import, barcode lookup (server-side, keys stay secret)
lib/foods/           unit conversion + macro engine, USDA / Open Food Facts parsers (unit-tested)
lib/recipes/         recipe totals + scaler (unit-tested), save via the atomic save_recipe RPC
lib/log/             day totals, batch portions, protein suggestions, weight trend (unit-tested)
lib/photos/          client-side compression (WebP/JPEG, 1600 px + 480 px thumb) and uploads
lib/pantry/          expiry estimator, cook deduction, Cook With What I Have matcher (unit-tested)
lib/grocery/         list generator, purchase-unit rounding, store/aisle grouping, restock-on-check (unit-tested)
lib/plan/            weeks, batch-prep groups, planned macros per person, repeat a week (unit-tested)
lib/ai/              provider fallback chain, chat tools (logged + undoable), prompts, food-name matching, label / fridge vision, week drafts
lib/cooking/         cooking mode: timers from step text (unit-tested), session store, wake lock + alarm
lib/progress/        weight moving average, goal projection, weekly report (unit-tested)
app/api/cron/        daily keep-alive ping (CRON_SECRET)
lib/import/          ingredient-line parser, JSON-LD / YouTube / notes extraction (unit-tested), safe page fetch, review queue
lib/sync/            offline-first sync: Dexie mirror, outbox, delta pull + tombstones, Realtime (unit-tested)
public/sw.js         service worker (offline app shell)
public/wasm/         barcode decoder (self-hosted so scanning works offline)
supabase/seed-data/  starter foods → `npm run db:seed-sql` regenerates the seed migration
supabase/migrations  schema, RLS, RPCs, storage buckets
scripts/             icon generator, auth/RLS smoke test
```
