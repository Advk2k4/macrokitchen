-- QA (Dec 2026): imported recipes and the scaler couldn't turn "2 chicken breasts" / "6 thighs" into grams,
-- because the seed chicken foods only had a 1 kg pack unit. Adds a typical boneless piece weight to each
-- (US supermarket sizes; recipes flag counts as estimates, so weigh when it matters). Safe to re-run.
insert into public.food_units (food_id, unit, grams, is_purchase_unit)
select f.id, v.unit, v.grams, false
from (values ('chicken-breast-raw', 'breast', 170), ('chicken-thigh-raw', 'thigh', 110)) as v(slug, unit, grams)
join public.foods f on f.source = 'seed' and f.source_ref = v.slug and f.household_id is null
where not exists (select 1 from public.food_units u where u.food_id = f.id and u.unit = v.unit and u.deleted_at is null);
