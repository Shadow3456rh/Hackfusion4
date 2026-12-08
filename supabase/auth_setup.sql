-- Civitas Lens Supabase Auth Setup
-- Run this script manually in the Supabase SQL Editor (Dashboard -> SQL Editor).
-- Do NOT execute this through Prisma migrations.

-- 1. Public profiles table referencing auth.users(id)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  email text,
  phone text,
  phone_verified boolean not null default false,
  phone_prompt_skipped boolean not null default false,
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 2. Trigger to automatically create a profile row when a user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (
    id,
    full_name,
    email,
    phone,
    phone_verified
  )
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
      nullif(trim(new.raw_user_meta_data->>'name'), '')
    ),
    new.email,
    new.phone,
    (new.phone_confirmed_at is not null)
  )
  on conflict (id) do update
    set
      email = coalesce(excluded.email, public.profiles.email),
      full_name = coalesce(public.profiles.full_name, excluded.full_name),
      phone = coalesce(public.profiles.phone, excluded.phone),
      phone_verified = (public.profiles.phone_verified or excluded.phone_verified);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- 3. Prevent direct client modification of phone_verified
create or replace function public.protect_profile_verified_columns()
returns trigger
language plpgsql
as $$
begin
  if new.phone_verified is distinct from old.phone_verified
     and auth.role() in ('authenticated', 'anon') then
    raise exception 'phone_verified can only be updated by server-verified workflows';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profiles_phone_verified on public.profiles;
create trigger protect_profiles_phone_verified
  before update on public.profiles
  for each row
  execute function public.protect_profile_verified_columns();

-- 4. Enable Row Level Security and column grants
alter table public.profiles enable row level security;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

grant usage on schema public to anon, authenticated, service_role;
grant all on public.profiles to service_role;
revoke all on public.profiles from anon;
revoke update on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone, phone_prompt_skipped, preferences) on public.profiles to authenticated;
