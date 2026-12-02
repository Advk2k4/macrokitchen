# MacroKitchen

Personal high-protein meal planner, recipe book, pantry, grocery list, macro logger and AI sous-chef.
Installable PWA for Mac + iPhone. **$0/month stack:** Next.js on Vercel Hobby, Supabase Free, Gemini free tier.

Full spec: [docs/SPEC.md](docs/SPEC.md)

## Status

| Milestone | State |
|---|---|
| **M0** Scaffold, schema + RLS, email-code auth, households, PWA shell | ✅ done locally · ⏳ cloud deploy (needs your accounts, see below) |
| M1 Foods (USDA / Open Food Facts / barcode / My Foods) | next |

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

Checks:

```bash
npm test              # unit tests (vitest)
npm run test:smoke    # end-to-end auth + RLS + household sharing against local Supabase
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

> Supabase's built-in email sender only allows a few emails per hour. That's fine because you sign in once per device. Free projects pause after 7 days of no use; daily use keeps them awake.

### 2. Vercel
1. Push this repo to GitHub (private is fine).
2. vercel.com → Add New Project → import the repo (Hobby plan).
3. Environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. Deploy, then put the resulting `https://….vercel.app` URL into Supabase's Site URL (step 1.3).

### 3. iPhone
Open the Vercel URL in **Safari** → Share → **Add to Home Screen**. Open it from the Home Screen and sign in with the emailed code.
Do the same in Safari or Chrome on the Mac (Chrome: install icon in the address bar; Safari: File → Add to Dock).

### 4. Inviting Shreeya / roommates
Settings → Household → share the 8-character invite code. They sign in, then enter it under **Join a household**.
Recipes, pantry, grocery list and meal plan are shared. Logs, weight, targets and chats stay private.

## Project layout

```
app/(app)/*          signed-in screens (Today, Plan, Recipes, Pantry, Grocery, Sous-chef, Progress, Settings)
app/login            email-code sign-in
lib/                 supabase client, session provider, date helpers, types
components/          app shell (sidebar + iPhone tab bar), shared UI
public/sw.js         service worker (offline app shell)
supabase/migrations  schema, RLS, RPCs, storage buckets
scripts/             icon generator, auth/RLS smoke test
```
