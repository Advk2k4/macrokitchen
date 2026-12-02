-- M2: atomic recipe save (recipe + ingredients + version snapshot in one transaction).
-- SECURITY INVOKER: row level security still applies, so you can only save into your own household.

create or replace function public.jsonb_text_array(j jsonb)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array(select jsonb_array_elements_text(case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end)), '{}')
$$;

create or replace function public.save_recipe(
  p_household_id uuid,
  p_recipe jsonb,
  p_ingredients jsonb,
  p_id uuid default null,
  p_reason text default null
) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  rid uuid := p_id;
begin
  if not public.is_household_member(p_household_id) then
    raise exception 'not a member of this household' using errcode = '42501';
  end if;
  if coalesce(trim(p_recipe->>'title'), '') = '' then
    raise exception 'recipe needs a title' using errcode = '22023';
  end if;

  if rid is null then
    insert into public.recipes (household_id, created_by, title) values (p_household_id, auth.uid(), trim(p_recipe->>'title'))
    returning id into rid;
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

  -- ingredients are always read with their recipe, so replace them wholesale
  delete from public.recipe_ingredients where recipe_id = rid;
  insert into public.recipe_ingredients
    (household_id, recipe_id, food_id, name, raw_grams, display_qty, display_unit, ingredient_group, optional, note, sort)
  select p_household_id, rid,
         (x->>'food_id')::uuid,
         trim(x->>'name'),
         (x->>'raw_grams')::numeric,
         (x->>'display_qty')::numeric,
         nullif(x->>'display_unit', ''),
         nullif(trim(x->>'ingredient_group'), ''),
         coalesce((x->>'optional')::boolean, false),
         nullif(trim(x->>'note'), ''),
         t.ord::int
  from jsonb_array_elements(coalesce(p_ingredients, '[]'::jsonb)) with ordinality as t(x, ord)
  where coalesce(trim(x->>'name'), '') <> '';

  insert into public.recipe_versions (household_id, recipe_id, snapshot, changed_by, reason)
  values (p_household_id, rid,
          jsonb_build_object('recipe', p_recipe, 'ingredients', coalesce(p_ingredients, '[]'::jsonb)),
          auth.uid(),
          coalesce(p_reason, case when p_id is null then 'Created' else 'Edited' end));

  return rid;
end $$;

grant execute on function public.save_recipe(uuid, jsonb, jsonb, uuid, text) to authenticated;
grant execute on function public.jsonb_text_array(jsonb) to authenticated;
