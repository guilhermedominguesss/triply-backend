create extension if not exists pgcrypto;

create table if not exists itineraries (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null,
  user_id uuid not null,
  title text not null,
  summary text,
  destination text,
  days integer,
  cover_image_url text,
  summary_json jsonb default '{}'::jsonb,
  is_favorite boolean default false,
  raw_plan jsonb not null,
  eco_score integer default 0,
  eco_tips text[] default '{}',
  created_at timestamptz default now()
);

create index if not exists itineraries_user_idx on itineraries (user_id);
create index if not exists itineraries_trip_idx on itineraries (trip_id);

create table if not exists itinerary_stops (
  id uuid primary key default gen_random_uuid(),
  itinerary_id uuid not null,
  user_id uuid not null,
  day integer not null,
  position integer not null,
  name text not null,
  lat double precision,
  lng double precision,
  time text,
  type text,
  duration_min integer,
  notes text,
  eco_hint text,
  created_at timestamptz default now()
);

create index if not exists itinerary_stops_itinerary_idx on itinerary_stops (itinerary_id);
create index if not exists itinerary_stops_day_idx on itinerary_stops (itinerary_id, day, position);

create table if not exists itinerary_feedback (
  id uuid primary key default gen_random_uuid(),
  itinerary_id uuid not null,
  user_id uuid not null,
  rating text not null check (rating in ('up', 'down')),
  created_at timestamptz default now()
);

create unique index if not exists itinerary_feedback_uidx
  on itinerary_feedback (itinerary_id, user_id);
