create extension if not exists pgcrypto;

create table if not exists chat_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  locale text not null default 'pt-BR',
  step text not null,
  state jsonb not null default '{}'::jsonb,
  status text not null default 'active',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists chat_sessions_user_idx on chat_sessions (user_id);

create table if not exists chat_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references chat_sessions(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz default now()
);

create index if not exists chat_messages_session_idx on chat_messages (session_id);

alter table chat_sessions enable row level security;
alter table chat_messages enable row level security;

create policy "read own chat sessions"
  on chat_sessions for select
  using (auth.uid() = user_id);

create policy "write own chat sessions"
  on chat_sessions for insert
  with check (auth.uid() = user_id);

create policy "update own chat sessions"
  on chat_sessions for update
  using (auth.uid() = user_id);

create policy "read own chat messages"
  on chat_messages for select
  using (
    exists (
      select 1 from chat_sessions
      where chat_sessions.id = chat_messages.session_id
        and chat_sessions.user_id = auth.uid()
    )
  );

create policy "write own chat messages"
  on chat_messages for insert
  with check (
    exists (
      select 1 from chat_sessions
      where chat_sessions.id = chat_messages.session_id
        and chat_sessions.user_id = auth.uid()
    )
  );
