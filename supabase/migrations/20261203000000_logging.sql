-- M3: logging. Batch leftovers are tracked by grams (weighed) or servings (not weighed),
-- and kept in step with food_logs by a trigger, so Undo / delete / edit always restore the right amount.

alter table public.batches add column if not exists remaining_servings numeric(6,2);
alter table public.food_logs add column if not exists servings numeric(6,2);
alter table public.food_logs add column if not exists display_qty numeric(8,2);
alter table public.food_logs add column if not exists display_unit text;
create index if not exists batches_household_active_idx on public.batches (household_id) where deleted_at is null;

-- SECURITY INVOKER: batches RLS still applies, so a log can only draw down batches in your household.
create or replace function public.food_log_batch_remaining()
returns trigger language plpgsql set search_path = public as $$
declare
  old_g numeric := 0; old_s numeric := 0;
  new_g numeric := 0; new_s numeric := 0;
  old_batch uuid; new_batch uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    old_batch := old.batch_id;
    if old.batch_id is not null and old.deleted_at is null then
      old_g := coalesce(old.grams, 0);
      old_s := coalesce(old.servings, 0);
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    new_batch := new.batch_id;
    if new.batch_id is not null and new.deleted_at is null then
      new_g := coalesce(new.grams, 0);
      new_s := coalesce(new.servings, 0);
    end if;
  end if;

  if old_batch is not null and old_batch is distinct from new_batch then
    update public.batches
       set remaining_g = coalesce(remaining_g, 0) + old_g,
           remaining_servings = coalesce(remaining_servings, 0) + old_s
     where id = old_batch;
    old_g := 0; old_s := 0;
  end if;
  if new_batch is not null and (old_g <> new_g or old_s <> new_s) then
    update public.batches
       set remaining_g = coalesce(remaining_g, 0) + old_g - new_g,
           remaining_servings = coalesce(remaining_servings, 0) + old_s - new_s
     where id = new_batch;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists food_logs_batch_remaining on public.food_logs;
create trigger food_logs_batch_remaining
  after insert or update of grams, servings, batch_id, deleted_at or delete on public.food_logs
  for each row execute function public.food_log_batch_remaining();
