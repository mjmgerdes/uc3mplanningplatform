-- One saved planner per account. Row level security keeps each row visible only to its owner.
create table public.planner_states (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  -- The same JSON text the app exports as a backup. The app validates it before use.
  data text not null check (octet_length(data) <= 2000000),
  -- Increases with each save, so a device holding an older copy cannot overwrite a newer one.
  revision bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.planner_states enable row level security;

revoke all on public.planner_states from anon, authenticated;
grant select, delete on public.planner_states to authenticated;
grant insert (data), update (data) on public.planner_states to authenticated;

create policy "Read own planner" on public.planner_states
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Create own planner" on public.planner_states
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Update own planner" on public.planner_states
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Delete own planner" on public.planner_states
  for delete to authenticated using ((select auth.uid()) = user_id);

create function public.bump_planner_revision() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end $$;

create trigger bump_planner_revision before update on public.planner_states
  for each row execute function public.bump_planner_revision();

-- Lets people remove their own account. Their planner goes with it through the cascade.
create function public.delete_my_account() returns void
  language sql security definer set search_path = '' as $$
  delete from auth.users where id = (select auth.uid());
$$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
revoke execute on function public.bump_planner_revision() from public, anon, authenticated;
