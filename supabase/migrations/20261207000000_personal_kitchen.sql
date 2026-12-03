-- Per-user kitchen profile, so the sous-chef and meal planner stop assuming every user is the app's first
-- owner. New accounts get neutral defaults and a first-run setup (onboarded_at is null until they finish it).
-- Existing accounts keep exactly what the app did before: their kitchen fields are pre-filled with the old
-- built-in rules and they skip setup. Safe to re-run.

alter table public.profiles
  add column if not exists goal text check (goal in ('lose', 'maintain', 'gain')),
  add column if not exists activity text check (char_length(activity) <= 120),
  add column if not exists cuisines text check (char_length(cuisines) <= 200),
  add column if not exists kitchen_rules text check (char_length(kitchen_rules) <= 1000),
  add column if not exists equipment text check (char_length(equipment) <= 300),
  add column if not exists onboarded_at timestamptz;

update public.profiles
set goal = coalesce(goal, 'lose'),
    activity = coalesce(activity, 'Lifting and running'),
    cuisines = coalesce(cuisines, 'High-protein Indian, Indo-Chinese and fusion; open to new dishes'),
    kitchen_rules = coalesce(kitchen_rules,
      'No tomatoes in daal chawal.' || chr(10) ||
      'Pizza-style dishes get a white / creamy base (Alfredo, garlic parmesan), not red sauce.' || chr(10) ||
      'Sweeten chai and drinks with stevia or monk fruit, never sugar.'),
    equipment = coalesce(equipment, 'Air fryer, kadhai, wok, induction cooktop, oven, stovetop, digital scale'),
    onboarded_at = coalesce(onboarded_at, now())
where onboarded_at is null;

-- New accounts: neutral starting targets and an all-standard week; the setup screen replaces them.
create or replace function public.ensure_user_defaults(uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.nutrition_targets (user_id, day_type, kcal, protein_g, carbs_g, fat_g, fiber_g)
  values (uid, 'standard', 2000, 130, 215, 67, 30),
         (uid, 'high',     2400, 140, 290, 75, 35)
  on conflict (user_id, day_type) do nothing;

  insert into public.training_schedule (user_id, weekday, day_type, label)
  select uid, d, 'standard', null from generate_series(0, 6) as d
  on conflict (user_id, weekday) do nothing;

  perform public.ensure_default_staples(uid);
end $$;
