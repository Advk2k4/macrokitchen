-- M4: offline-first sync support.
--  * deleted_rows: tombstones for hard deletes, so devices that were offline can catch up by delta pull
--  * updated_at indexes for the delta pull
--  * save_recipe accepts client-generated ids (recipes created offline keep their id) and upserts
--    ingredients by id instead of delete + reinsert

create table if not exists public.deleted_rows (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id uuid not null,
  household_id uuid,
  user_id uuid,
  deleted_at timestamptz not null default now()
);
create index if not exists deleted_rows_at_idx on public.deleted_rows (deleted_at, id);

alter table public.deleted_rows enable row level security;
grant select on public.deleted_rows to authenticated;
grant all on public.deleted_rows to service_role;
create policy "visible tombstones" on public.deleted_rows for select to authenticated
  using (
    user_id = (select auth.uid())
    or (household_id is not null and public.is_household_member(household_id))
    or (user_id is null and household_id is null)
  );

-- Records hard deletes. SECURITY DEFINER so it can write the tombstone table (no insert policy for clients).
create or replace function public.record_tombstone()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  j jsonb := to_jsonb(old);
begin
  insert into public.deleted_rows (table_name, row_id, household_id, user_id)
  values (tg_table_name, old.id, nullif(j->>'household_id', '')::uuid, nullif(j->>'user_id', '')::uuid);
  -- keep the table small: drop tombstones older than 90 days now and then
  if random() < 0.01 then
    delete from public.deleted_rows where deleted_at < now() - interval '90 days';
  end if;
  return old;
end $$;

do $$
declare
  t text;
  synced text[] := array[
    'foods', 'food_units', 'staples', 'recipes', 'recipe_ingredients', 'batches', 'photos',
    'food_logs', 'body_weights', 'combos', 'combo_items', 'nutrition_targets', 'training_schedule',
    'day_overrides', 'pantry_items', 'grocery_items', 'meal_plan_entries', 'stores'
  ];
begin
  foreach t in array synced loop
    execute format('drop trigger if exists record_tombstone on public.%I', t);
    execute format('create trigger record_tombstone after delete on public.%I
                    for each row execute function public.record_tombstone()', t);
    execute format('create index if not exists %I on public.%I (updated_at, id)', t || '_sync_idx', t);
  end loop;
end $$;

alter publication supabase_realtime add table public.deleted_rows;

-- save_recipe v2: client ids + ingredient upsert by id
create or replace function public.save_recipe(
  p_household_id uuid,
  p_recipe jsonb,
  p_ingredients jsonb,
  p_id uuid default null,
  p_reason text default null
) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  rid uuid := coalesce(p_id, gen_random_uuid());
  is_new boolean;
  keep uuid[];
begin
  if not public.is_household_member(p_household_id) then
    raise exception 'not a member of this household' using errcode = '42501';
  end if;
  if coalesce(trim(p_recipe->>'title'), '') = '' then
    raise exception 'recipe needs a title' using errcode = '22023';
  end if;

  is_new := not exists (select 1 from public.recipes where id = rid);
  if is_new then
    insert into public.recipes (id, household_id, created_by, title) values (rid, p_household_id, auth.uid(), trim(p_recipe->>'title'));
  end if;

  update public.recipes set
    title               = trim(p_recipe->>'title'),
    description         = nullif(trim(p_recipe->>'description'), ''),
    cuisine             = nullif(trim(p_recipe->>'cuisine'), ''),
    protein_source      = nullif(trim(p_recipe->>'protein_source'), ''),
    equipment           = public.jsonb_text_array(p_recipe->'equipment'),
    prep_min            = (p_recipe->>'prep_min')::int,
    cook_min            = (p_recipe->>'cook_min')::int,
    effort              = coalesce(p_recipe->>'effort', 'lazy'),
    tags                = public.jsonb_text_array(p_recipe->'tags'),
    base_servings       = coalesce((p_recipe->>'base_servings')::numeric, 1),
    typical_yield_ratio = (p_recipe->>'typical_yield_ratio')::numeric,
    source_url          = nullif(trim(p_recipe->>'source_url'), ''),
    notes               = nullif(trim(p_recipe->>'notes'), ''),
    steps               = coalesce(p_recipe->'steps', '[]'::jsonb),
    cover_photo_id      = (p_recipe->>'cover_photo_id')::uuid
  where id = rid and household_id = p_household_id and deleted_at is null;
  if not found then
    raise exception 'recipe not found' using errcode = 'P0002';
  end if;

  -- ingredients: upsert by id (client ids when given), then remove the ones no longer listed
  with input as (
    select coalesce((x->>'id')::uuid, gen_random_uuid()) as id, x, t.ord::int as ord
    from jsonb_array_elements(coalesce(p_ingredients, '[]'::jsonb)) with ordinality as t(x, ord)
    where coalesce(trim(x->>'name'), '') <> ''
  ), up as (
    insert into public.recipe_ingredients
      (id, household_id, recipe_id, food_id, name, raw_grams, display_qty, display_unit, ingredient_group, optional, note, sort)
    select id, p_household_id, rid,
           (x->>'food_id')::uuid, trim(x->>'name'), (x->>'raw_grams')::numeric, (x->>'display_qty')::numeric,
           nullif(x->>'display_unit', ''), nullif(trim(x->>'ingredient_group'), ''),
           coalesce((x->>'optional')::boolean, false), nullif(trim(x->>'note'), ''), ord
    from input
    on conflict (id) do update set
      food_id = excluded.food_id, name = excluded.name, raw_grams = excluded.raw_grams,
      display_qty = excluded.display_qty, display_unit = excluded.display_unit,
      ingredient_group = excluded.ingredient_group, optional = excluded.optional,
      note = excluded.note, sort = excluded.sort, deleted_at = null
    where recipe_ingredients.recipe_id = rid
    returning id
  )
  select coalesce(array_agg(id), '{}') into keep from up;

  delete from public.recipe_ingredients where recipe_id = rid and not (id = any(keep));

  insert into public.recipe_versions (household_id, recipe_id, snapshot, changed_by, reason)
  values (p_household_id, rid,
          jsonb_build_object('recipe', p_recipe, 'ingredients', coalesce(p_ingredients, '[]'::jsonb)),
          auth.uid(),
          coalesce(p_reason, case when is_new then 'Created' else 'Edited' end));

  return rid;
end $$;
