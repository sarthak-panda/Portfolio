-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
create table if not exists public.posts (
  id          text primary key,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  published   boolean not null default true,
  meta        jsonb not null default '{}'::jsonb,   -- title, summary, tags, readTime, coverImage, ...
  content     text not null default ''
);
create index if not exists posts_created_idx on public.posts (created_at desc);

-- Only the server (service-role key) may touch this table; the public/anon key gets nothing.
alter table public.posts enable row level security;

-- Image bucket (public read so <img> tags work; only the server can write).
insert into storage.buckets (id, name, public) values ('blog-uploads', 'blog-uploads', true)
on conflict (id) do nothing;
