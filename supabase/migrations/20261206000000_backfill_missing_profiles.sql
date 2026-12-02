-- Accounts created before the init migration reached a project never went through handle_new_user, so they
-- have no profile, household or stores. The app signs a profile-less token out (it reads as a deleted account),
-- which made sign-in fail right after a valid code. Give each such user what the trigger would have. Safe to re-run.
do $$
declare
  u record;
  hid uuid;
  dname text;
begin
  for u in
    select au.id, au.email, au.raw_user_meta_data
    from auth.users au
    where not exists (select 1 from public.profiles p where p.user_id = au.id)
  loop
    dname := coalesce(u.raw_user_meta_data->>'display_name', split_part(u.email, '@', 1));
    insert into public.profiles (user_id, display_name) values (u.id, dname);
    perform public.ensure_user_defaults(u.id);

    select m.household_id into hid
    from public.household_members m
    where m.user_id = u.id and m.deleted_at is null
    limit 1;

    if hid is null then
      insert into public.households (name, created_by) values (dname || '''s Kitchen', u.id) returning id into hid;
      insert into public.household_members (household_id, user_id, role, display_name) values (hid, u.id, 'owner', dname);
      insert into public.stores (household_id, name, kind, sort) values
        (hid, 'Indian Grocery', 'indian', 0),
        (hid, 'Regular Grocery', 'regular', 1);
    end if;

    update public.profiles set active_household_id = hid where user_id = u.id;
  end loop;
end $$;
