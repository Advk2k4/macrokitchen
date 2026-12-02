-- MacroKitchen initial schema
-- Conventions:
--   * every syncable table has id uuid (client-generated), created_at, updated_at, deleted_at (soft delete)
--   * household-shared tables carry household_id; private tables carry user_id
--   * RLS everywhere; membership checks go through SECURITY DEFINER helpers to avoid policy recursion
--   * all weights are grams, volumes ml, energy kcal

create extension if not exists pgcrypto;

-- ─────────────────────────────────────────────────────────────
-- Helpers
-- ─────────────────────────────────────────────────────────────
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function public.random_code(len int default 8)
returns text language sql volatile as $$
  -- unambiguous alphabet (no 0/O/1/I)
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
  from generate_series(1, len)
$$;

-- ─────────────────────────────────────────────────────────────
-- Identity, households, settings
-- ─────────────────────────────────────────────────────────────
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text not null unique default public.random_code(8),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (household_id, user_id)
);

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  display_name text,
  height_cm numeric(5,1),
  goal_weight_kg numeric(5,1) default 80,
  day_rollover_hour smallint not null default 3 check (day_rollover_hour between 0 and 6),
  timezone text not null default 'America/New_York',
  active_household_id uuid references public.households(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.nutrition_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_type text not null check (day_type in ('standard', 'high')),
  kcal int not null,
  protein_g int not null,
  carbs_g int not null,
  fat_g int not null,
  fiber_g int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, day_type)
);

create table public.training_schedule (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday (JS getDay)
  day_type text not null check (day_type in ('standard', 'high')),
  label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, weekday)
);

create table public.day_overrides (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  day_type text not null check (day_type in ('standard', 'high')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, date)
);

create table public.body_weights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  kg numeric(5,2) not null check (kg > 20 and kg < 400),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, date)
);

-- Membership helpers (SECURITY DEFINER so policies on household_members don't recurse)
create or replace function public.my_household_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select household_id from public.household_members
  where user_id = auth.uid() and deleted_at is null
$$;

create or replace function public.is_household_member(hid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.household_members
    where household_id = hid and user_id = auth.uid() and deleted_at is null
  )
$$;

-- ─────────────────────────────────────────────────────────────
-- Foods
-- ─────────────────────────────────────────────────────────────
create table public.foods (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade, -- null = global cache (USDA/OFF)
  source text not null check (source in ('usda', 'off', 'custom', 'ai_label', 'seed')),
  source_ref text,              -- FDC id or barcode
  name text not null,
  brand text,
  barcode text,
  kcal numeric(7,2) not null default 0,       -- per 100 g
  protein_g numeric(7,2) not null default 0,
  carbs_g numeric(7,2) not null default 0,
  fat_g numeric(7,2) not null default 0,
  fiber_g numeric(7,2),
  sugar_g numeric(7,2),
  sodium_mg numeric(8,2),
  density_g_per_ml numeric(5,3),
  macro_relevant boolean not null default true,
  must_weigh boolean not null default false,
  category text,
  pantry_mode text not null default 'exact' check (pantry_mode in ('exact', 'status')),
  default_store text not null default 'regular',
  shelf_life jsonb,             -- {"fridge":2,"freezer":270,"pantry":null,"opened":null} days
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index foods_household_idx on public.foods (household_id);
create index foods_barcode_idx on public.foods (barcode) where barcode is not null;
create unique index foods_global_source_uidx on public.foods (source, source_ref)
  where household_id is null and source_ref is not null;
create index foods_name_trgm_idx on public.foods using gin (to_tsvector('simple', name || ' ' || coalesce(brand, '')));

create table public.food_units (
  id uuid primary key default gen_random_uuid(),
  food_id uuid not null references public.foods(id) on delete cascade,
  household_id uuid references public.households(id) on delete cascade, -- null when food is global
  unit text not null,           -- "egg (large)", "scoop", "tbsp", "dozen", "tub"
  grams numeric(8,2) not null check (grams > 0),
  is_purchase_unit boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index food_units_food_idx on public.food_units (food_id);

create table public.staples (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  food_id uuid not null references public.foods(id) on delete cascade,
  default_amount_g numeric(8,2) not null,
  default_unit text,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- ─────────────────────────────────────────────────────────────
-- Recipes
-- ─────────────────────────────────────────────────────────────
create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  title text not null,
  description text,
  cuisine text,
  protein_source text,
  equipment text[] not null default '{}',
  prep_min int,
  cook_min int,
  effort text not null default 'lazy' check (effort in ('lazy', 'chef')),
  tags text[] not null default '{}',
  base_servings numeric(5,2) not null default 1,
  typical_yield_ratio numeric(5,3),
  source_url text,
  notes text,
  steps jsonb not null default '[]',
  cover_photo_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index recipes_household_idx on public.recipes (household_id);

create table public.recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  food_id uuid references public.foods(id) on delete set null,
  name text not null,           -- display name; survives an unmatched/removed food
  raw_grams numeric(8,2),
  display_qty numeric(8,2),
  display_unit text,
  ingredient_group text,
  optional boolean not null default false,
  note text,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index recipe_ingredients_recipe_idx on public.recipe_ingredients (recipe_id);

create table public.recipe_versions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  snapshot jsonb not null,
  changed_by uuid references auth.users(id) on delete set null,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- ─────────────────────────────────────────────────────────────
-- Cooking & logging
-- ─────────────────────────────────────────────────────────────
create table public.batches (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  recipe_id uuid references public.recipes(id) on delete set null,
  cooked_by uuid references auth.users(id) on delete set null,
  name text not null,
  cooked_at timestamptz not null default now(),
  scale_factor numeric(6,3) not null default 1,
  ingredients_snapshot jsonb not null default '[]',
  total_kcal numeric(8,2) not null default 0,
  total_protein_g numeric(8,2) not null default 0,
  total_carbs_g numeric(8,2) not null default 0,
  total_fat_g numeric(8,2) not null default 0,
  cooked_yield_g numeric(8,2),
  remaining_g numeric(8,2),
  servings numeric(5,2),
  location text default 'fridge' check (location in ('fridge', 'freezer', 'pantry')),
  expires_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index batches_household_idx on public.batches (household_id);

create table public.combos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  meal_slot text,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.combo_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  combo_id uuid not null references public.combos(id) on delete cascade,
  food_id uuid not null references public.foods(id) on delete cascade,
  grams numeric(8,2) not null,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.food_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null,
  meal_slot text not null default 'snack'
    check (meal_slot in ('breakfast', 'lunch', 'dinner', 'snack', 'pre_workout', 'post_workout')),
  kind text not null check (kind in ('food', 'batch', 'combo', 'quick')),
  food_id uuid references public.foods(id) on delete set null,
  batch_id uuid references public.batches(id) on delete set null,
  combo_id uuid references public.combos(id) on delete set null,
  name text not null,
  grams numeric(8,2),
  kcal numeric(8,2) not null default 0,       -- snapshots: never recomputed
  protein_g numeric(8,2) not null default 0,
  carbs_g numeric(8,2) not null default 0,
  fat_g numeric(8,2) not null default 0,
  note text,
  photo_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index food_logs_user_date_idx on public.food_logs (user_id, log_date);

-- ─────────────────────────────────────────────────────────────
-- Pantry, stores, planner, grocery
-- ─────────────────────────────────────────────────────────────
create table public.stores (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  kind text not null default 'regular', -- 'indian' | 'regular' | custom
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.pantry_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  food_id uuid references public.foods(id) on delete set null,
  name text not null,
  location text not null default 'fridge' check (location in ('fridge', 'freezer', 'pantry')),
  qty_g numeric(9,2),
  status text check (status in ('have', 'low', 'out')),
  purchased_on date,
  opened_on date,
  expires_on date,
  expiry_source text not null default 'auto' check (expiry_source in ('auto', 'manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index pantry_items_household_idx on public.pantry_items (household_id);

create table public.meal_plan_entries (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  date date not null,
  slot text not null default 'dinner',
  recipe_id uuid references public.recipes(id) on delete set null,
  batch_id uuid references public.batches(id) on delete set null,
  title text,
  servings numeric(5,2) not null default 1,
  for_user_ids uuid[] not null default '{}',
  batch_group_id uuid,
  status text not null default 'planned' check (status in ('planned', 'cooked', 'skipped')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index meal_plan_household_date_idx on public.meal_plan_entries (household_id, date);

create table public.grocery_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  food_id uuid references public.foods(id) on delete set null,
  name text not null,
  qty_g numeric(9,2),
  display_qty numeric(8,2),
  display_unit text,
  store text not null default 'regular',
  category text not null default 'Other',
  source text not null default 'manual' check (source in ('plan', 'manual', 'out_of_stock', 'ai')),
  source_recipe_id uuid references public.recipes(id) on delete set null,
  checked boolean not null default false,
  checked_by uuid references auth.users(id) on delete set null,
  checked_at timestamptz,
  restock_on_check boolean not null default true,
  note text,
  photo_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index grocery_items_household_idx on public.grocery_items (household_id);

-- ─────────────────────────────────────────────────────────────
-- Media & AI
-- ─────────────────────────────────────────────────────────────
create table public.photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  household_id uuid references public.households(id) on delete cascade, -- null = private photo
  storage_path text not null,
  thumb_path text,
  kind text not null check (kind in ('prep', 'plated', 'packaging', 'label', 'fridge', 'grocery_ref', 'other')),
  entity_type text,
  entity_id uuid,
  width int,
  height int,
  bytes int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index photos_entity_idx on public.photos (entity_type, entity_id);

create table public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text,
  pinned boolean not null default false,
  summary text,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid not null references public.chat_threads(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system', 'tool')),
  content text,
  parts jsonb,
  provider text,
  model text,
  tsv tsvector generated always as (to_tsvector('english', coalesce(content, ''))) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index chat_messages_thread_idx on public.chat_messages (thread_id, created_at);
create index chat_messages_tsv_idx on public.chat_messages using gin (tsv);

create table public.ai_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  fact text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.action_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  actor text not null check (actor in ('user', 'ai')),
  action text not null,
  table_name text not null,
  row_id uuid,
  before jsonb,
  after jsonb,
  undone_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- ─────────────────────────────────────────────────────────────
-- updated_at triggers, grants, RLS
-- ─────────────────────────────────────────────────────────────
do $$
declare
  t text;
  household_tables text[] := array[
    'recipes', 'recipe_ingredients', 'recipe_versions', 'batches', 'stores',
    'pantry_items', 'meal_plan_entries', 'grocery_items'
  ];
  user_tables text[] := array[
    'nutrition_targets', 'training_schedule', 'day_overrides', 'body_weights',
    'staples', 'combos', 'combo_items', 'food_logs',
    'chat_threads', 'chat_messages', 'ai_memories', 'action_log'
  ];
  all_tables text[] := array[
    'households', 'household_members', 'profiles', 'foods', 'food_units', 'photos'
  ] || household_tables || user_tables;
begin
  foreach t in array all_tables loop
    execute format('create trigger set_updated_at before update on public.%I
                    for each row execute function public.set_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;

  foreach t in array household_tables loop
    execute format('create policy "members read" on public.%I for select to authenticated
                    using (public.is_household_member(household_id))', t);
    execute format('create policy "members insert" on public.%I for insert to authenticated
                    with check (public.is_household_member(household_id))', t);
    execute format('create policy "members update" on public.%I for update to authenticated
                    using (public.is_household_member(household_id))
                    with check (public.is_household_member(household_id))', t);
    execute format('create policy "members delete" on public.%I for delete to authenticated
                    using (public.is_household_member(household_id))', t);
  end loop;

  foreach t in array user_tables loop
    execute format('create policy "owner all" on public.%I for all to authenticated
                    using (user_id = (select auth.uid()))
                    with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- households: members read; owners rename; creation/joining via RPCs only
create policy "members read" on public.households for select to authenticated
  using (public.is_household_member(id));
create policy "owners update" on public.households for update to authenticated
  using (exists (select 1 from public.household_members m
                 where m.household_id = households.id and m.user_id = (select auth.uid()) and m.role = 'owner'))
  with check (true);

-- household_members: see co-members; update your own display name; leave (soft delete via RPC)
create policy "members read" on public.household_members for select to authenticated
  using (public.is_household_member(household_id));
create policy "self update" on public.household_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- profiles: your own row; co-members can read display names
create policy "self all" on public.profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "co-members read" on public.profiles for select to authenticated
  using (exists (select 1 from public.household_members m
                 where m.user_id = profiles.user_id
                   and m.household_id in (select public.my_household_ids())));

-- foods & units: global rows readable by all signed-in users (written by service role only);
-- household rows behave like household tables
create policy "read global or household" on public.foods for select to authenticated
  using (household_id is null or public.is_household_member(household_id));
create policy "household insert" on public.foods for insert to authenticated
  with check (household_id is not null and public.is_household_member(household_id));
create policy "household update" on public.foods for update to authenticated
  using (household_id is not null and public.is_household_member(household_id))
  with check (household_id is not null and public.is_household_member(household_id));
create policy "household delete" on public.foods for delete to authenticated
  using (household_id is not null and public.is_household_member(household_id));

create policy "read global or household" on public.food_units for select to authenticated
  using (household_id is null or public.is_household_member(household_id));
create policy "household insert" on public.food_units for insert to authenticated
  with check (household_id is not null and public.is_household_member(household_id));
create policy "household update" on public.food_units for update to authenticated
  using (household_id is not null and public.is_household_member(household_id))
  with check (household_id is not null and public.is_household_member(household_id));
create policy "household delete" on public.food_units for delete to authenticated
  using (household_id is not null and public.is_household_member(household_id));

-- photos: private (household_id null) or household-shared
create policy "owner or household read" on public.photos for select to authenticated
  using (user_id = (select auth.uid())
         or (household_id is not null and public.is_household_member(household_id)));
create policy "owner insert" on public.photos for insert to authenticated
  with check (user_id = (select auth.uid())
              and (household_id is null or public.is_household_member(household_id)));
create policy "owner or household update" on public.photos for update to authenticated
  using (user_id = (select auth.uid())
         or (household_id is not null and public.is_household_member(household_id)));
create policy "owner delete" on public.photos for delete to authenticated
  using (user_id = (select auth.uid()));

-- ─────────────────────────────────────────────────────────────
-- RPCs
-- ─────────────────────────────────────────────────────────────

-- Default per-user settings (idempotent)
create or replace function public.ensure_user_defaults(uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.nutrition_targets (user_id, day_type, kcal, protein_g, carbs_g, fat_g, fiber_g)
  values (uid, 'standard', 1900, 165, 186, 55, 30),
         (uid, 'high',     2500, 175, 292, 70, 35)
  on conflict (user_id, day_type) do nothing;

  -- 0=Sun … 6=Sat. Defaults: Mon/Tue/Thu/Fri/Sat lift and/or run; Wed/Sun rest. Editable.
  insert into public.training_schedule (user_id, weekday, day_type, label)
  values (uid, 0, 'standard', 'Rest'),
         (uid, 1, 'high', 'Lift + Run'),
         (uid, 2, 'high', 'Lift'),
         (uid, 3, 'standard', 'Rest / easy run'),
         (uid, 4, 'high', 'Lift + Run'),
         (uid, 5, 'high', 'Lift'),
         (uid, 6, 'high', 'Long run')
  on conflict (user_id, weekday) do nothing;
end $$;

create or replace function public.create_household(p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  hid uuid;
begin
  if uid is null then raise exception 'not signed in'; end if;
  insert into public.households (name, created_by) values (coalesce(nullif(trim(p_name), ''), 'My Kitchen'), uid)
    returning id into hid;
  insert into public.household_members (household_id, user_id, role, display_name)
    select hid, uid, 'owner', p.display_name from public.profiles p where p.user_id = uid;
  insert into public.stores (household_id, name, kind, sort) values
    (hid, 'Indian Grocery', 'indian', 0),
    (hid, 'Regular Grocery', 'regular', 1);
  update public.profiles set active_household_id = hid where user_id = uid;
  return hid;
end $$;

create or replace function public.join_household(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  hid uuid;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select id into hid from public.households
    where invite_code = upper(trim(p_code)) and deleted_at is null;
  if hid is null then raise exception 'invalid invite code'; end if;
  insert into public.household_members (household_id, user_id, role, display_name)
    select hid, uid, 'member', p.display_name from public.profiles p where p.user_id = uid
  on conflict (household_id, user_id) do update set deleted_at = null;
  update public.profiles set active_household_id = hid where user_id = uid;
  return hid;
end $$;

create or replace function public.leave_household(p_household_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  other uuid;
begin
  update public.household_members set deleted_at = now()
    where household_id = p_household_id and user_id = uid;
  -- hand ownership to the longest-standing remaining member, if any
  if not exists (select 1 from public.household_members
                 where household_id = p_household_id and role = 'owner' and deleted_at is null) then
    update public.household_members set role = 'owner'
      where id = (select id from public.household_members
                  where household_id = p_household_id and deleted_at is null
                  order by created_at limit 1);
  end if;
  -- switch active household to another membership (or a fresh one)
  select household_id into other from public.household_members
    where user_id = uid and deleted_at is null order by created_at limit 1;
  if other is null then
    perform public.create_household('My Kitchen');
  else
    update public.profiles set active_household_id = other where user_id = uid;
  end if;
end $$;

create or replace function public.rotate_invite_code(p_household_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare code text;
begin
  if not exists (select 1 from public.household_members
                 where household_id = p_household_id and user_id = auth.uid()
                   and role = 'owner' and deleted_at is null) then
    raise exception 'only the owner can rotate the invite code';
  end if;
  update public.households set invite_code = public.random_code(8)
    where id = p_household_id returning invite_code into code;
  return code;
end $$;

-- Atomic pantry adjustment so concurrent restocks/deductions don't clobber each other
create or replace function public.adjust_pantry(p_item_id uuid, p_delta_g numeric)
returns public.pantry_items language plpgsql security invoker set search_path = public as $$
declare row public.pantry_items;
begin
  update public.pantry_items
    set qty_g = greatest(0, coalesce(qty_g, 0) + p_delta_g),
        status = case when greatest(0, coalesce(qty_g, 0) + p_delta_g) = 0 then 'low' else status end
    where id = p_item_id
    returning * into row;
  return row;
end $$;

revoke execute on function public.ensure_user_defaults(uuid) from public, anon, authenticated;
grant execute on function public.create_household(text) to authenticated;
grant execute on function public.join_household(text) to authenticated;
grant execute on function public.leave_household(uuid) to authenticated;
grant execute on function public.rotate_invite_code(uuid) to authenticated;
grant execute on function public.adjust_pantry(uuid, numeric) to authenticated;

-- New user → profile, defaults, personal household
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  hid uuid;
  dname text := coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1));
begin
  insert into public.profiles (user_id, display_name) values (new.id, dname);
  perform public.ensure_user_defaults(new.id);

  insert into public.households (name, created_by) values (dname || '''s Kitchen', new.id)
    returning id into hid;
  insert into public.household_members (household_id, user_id, role, display_name)
    values (hid, new.id, 'owner', dname);
  insert into public.stores (household_id, name, kind, sort) values
    (hid, 'Indian Grocery', 'indian', 0),
    (hid, 'Regular Grocery', 'regular', 1);
  update public.profiles set active_household_id = hid where user_id = new.id;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ─────────────────────────────────────────────────────────────
-- Realtime
-- ─────────────────────────────────────────────────────────────
alter publication supabase_realtime add table
  public.households, public.household_members, public.profiles,
  public.foods, public.food_units, public.staples,
  public.recipes, public.recipe_ingredients, public.batches,
  public.stores, public.pantry_items, public.meal_plan_entries, public.grocery_items,
  public.nutrition_targets, public.training_schedule, public.day_overrides, public.body_weights,
  public.combos, public.combo_items, public.food_logs, public.photos;

-- ─────────────────────────────────────────────────────────────
-- Storage buckets: household-media/{household_id}/… and user-media/{user_id}/…
-- ─────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('household-media', 'household-media', false, 5242880, array['image/jpeg', 'image/webp', 'image/png']),
  ('user-media', 'user-media', false, 5242880, array['image/jpeg', 'image/webp', 'image/png'])
on conflict (id) do nothing;

create policy "household media access" on storage.objects for all to authenticated
  using (bucket_id = 'household-media'
         and public.is_household_member(((storage.foldername(name))[1])::uuid))
  with check (bucket_id = 'household-media'
              and public.is_household_member(((storage.foldername(name))[1])::uuid));

create policy "user media access" on storage.objects for all to authenticated
  using (bucket_id = 'user-media' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'user-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
