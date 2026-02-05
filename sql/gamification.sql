create extension if not exists pgcrypto;

create table if not exists gamification (
  user_id uuid primary key,
  points integer not null default 0,
  level integer not null default 1,
  streak integer not null default 0,
  badges text[] not null default '{}',
  created_at timestamptz default now()
);

alter table gamification enable row level security;

create policy if not exists "gamification_select_own"
  on gamification
  for select
  using (auth.uid() = user_id);

create policy if not exists "gamification_insert_own"
  on gamification
  for insert
  with check (auth.uid() = user_id);

create policy if not exists "gamification_update_own"
  on gamification
  for update
  using (auth.uid() = user_id);

create or replace function public.handle_new_user_gamification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.gamification (user_id, points, level, streak, badges)
  values (new.id, 0, 1, 0, '{}')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_gamification on auth.users;
create trigger on_auth_user_created_gamification
after insert on auth.users
for each row
execute function public.handle_new_user_gamification();
