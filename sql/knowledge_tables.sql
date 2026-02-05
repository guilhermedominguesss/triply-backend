create extension if not exists vector;

create table if not exists knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  area text,
  lang text,
  source text,
  content text not null,
  embedding vector(1536) not null,
  created_at timestamptz default now()
);

create index if not exists knowledge_chunks_area_idx on knowledge_chunks (area);
create index if not exists knowledge_chunks_lang_idx on knowledge_chunks (lang);
create index if not exists knowledge_chunks_embedding_idx
  on knowledge_chunks using ivfflat (embedding vector_cosine_ops) with (lists = 100);

alter table knowledge_chunks enable row level security;
create policy "read knowledge chunks"
  on knowledge_chunks for select
  using (true);

create or replace function match_knowledge_chunks(
  query_embedding vector(1536),
  match_count int,
  match_threshold float,
  filter_area text,
  filter_lang text
)
returns table (
  id uuid,
  content text,
  source text,
  area text,
  lang text,
  similarity float
)
language sql stable as $$
  select
    knowledge_chunks.id,
    knowledge_chunks.content,
    knowledge_chunks.source,
    knowledge_chunks.area,
    knowledge_chunks.lang,
    1 - (knowledge_chunks.embedding <=> query_embedding) as similarity
  from knowledge_chunks
  where (filter_area is null or knowledge_chunks.area ilike '%' || filter_area || '%')
    and (filter_lang is null or knowledge_chunks.lang = filter_lang)
    and (1 - (knowledge_chunks.embedding <=> query_embedding)) >= match_threshold
  order by knowledge_chunks.embedding <=> query_embedding
  limit match_count;
$$;
