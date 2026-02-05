create extension if not exists pgcrypto;

create table if not exists places_curated (
  id uuid primary key default gen_random_uuid(),
  area text not null,
  name text not null,
  status text not null check (status in ('approved', 'blocked')),
  aliases text[] default '{}',
  tags text[] default '{}',
  notes text,
  lat double precision,
  lng double precision,
  created_at timestamptz default now()
);

create index if not exists places_curated_area_idx on places_curated (area);

create table if not exists places_cache (
  id uuid primary key default gen_random_uuid(),
  area text not null,
  name text not null,
  provider text not null,
  provider_id text,
  lat double precision,
  lng double precision,
  data jsonb,
  cached_at timestamptz default now(),
  expires_at timestamptz
);

create unique index if not exists places_cache_provider_uidx
  on places_cache (provider, provider_id);

create index if not exists places_cache_area_idx on places_cache (area);
