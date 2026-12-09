-- =============================================================================
-- Blog categories: the registry behind /blog's "Browse by category".
--
-- Run in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
-- Requires scripts/supabase.sql (posts) and 20261208000000_discussions.sql
-- (app_migrations bookkeeping) to have been run first.
--
-- Also installs two small functions (blog_set_featured_order, blog_strip_categories)
-- so that reordering featured posts and deleting a category update all affected
-- posts in one transaction.
--
-- Safe to run more than once: the table is create-if-missing, functions are
-- create-or-replace, and the starter
-- categories are only inserted the first time this migration is recorded in
-- app_migrations, so a re-run never recreates a category you deleted or
-- overwrites one you edited. Nothing is dropped.
--
-- Posts need no schema change: categories (array of ids), featured (boolean) and
-- featuredOrder (number) live in posts.meta (jsonb) next to title, tags, etc.
-- Existing posts without them keep working; until a post is saved with explicit
-- categories, the server files it by matching its tags against match_tags.
-- =============================================================================
begin;

create table if not exists public.blog_categories (
  id          text primary key check (id ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
  name        text not null check (char_length(name) between 1 and 40),
  description text not null default '' check (char_length(description) <= 200),
  icon        text not null default '' check (char_length(icon) <= 24),
  sort        integer not null default 9999 check (sort between 0 and 9999),
  match_tags  jsonb not null default '[]'::jsonb check (jsonb_typeof(match_tags) = 'array'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists blog_categories_name_key on public.blog_categories (lower(name));

-- Same access model as every other table: the browser never talks to Supabase;
-- RLS on with no policies for anon/authenticated, explicit grants for the server.
alter table public.blog_categories enable row level security;
grant select, insert, update, delete on table public.blog_categories to service_role;

-- Starter categories, inserted only on the first application of this migration.
create temporary table _first_run on commit drop as
  select not exists (select 1 from public.app_migrations where version = '20261209000000_blog_categories') as yes;

insert into public.blog_categories (id, name, description, icon, sort, match_tags)
select v.id, v.name, v.description, v.icon, v.sort, v.match_tags::jsonb from (values
  ('systems',      'Systems',      'Operating systems, schedulers, concurrency and the machinery underneath software.', 'chip',     1, '["Systems","Linux Kernel","Operating Systems","OS","Concurrency"]'),
  ('c-cpp',        'C / C++',      'Low-level code, memory, performance and the languages closest to the hardware.',      'code',     2, '["C","C++","Cpp"]'),
  ('linux-kernel', 'Linux Kernel', 'Scheduling classes, kernel modules and life inside the Linux kernel.',                 'terminal', 3, '["Linux Kernel","Kernel"]'),
  ('networking',   'Networking',   'Protocols, congestion control and moving bytes between machines.',                     'network',  4, '["Networking","Networks","TCP"]'),
  ('hpc',          'HPC',          'Parallel computing, co-scheduling and squeezing performance out of clusters.',         'cluster',  5, '["HPC","MPI","OpenMP","Parallel Computing"]'),
  ('ai-genai',     'AI / GenAI',   'LLM agents, evaluation, tooling and applied generative AI.',                          'spark',    6, '["GenAI","AI","LLM","MCP","Machine Learning","ML"]'),
  ('gpus-cuda',    'GPUs & CUDA',  'GPU architecture, CUDA kernels and accelerator programming.',                          'gpu',      7, '["CUDA","GPU","GPUs"]')
) as v(id, name, description, icon, sort, match_tags)
where (select yes from _first_run)
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Atomic batch operations on posts.meta, called by the server via PostgREST
-- (POST /rest/v1/rpc/<name>). Each is a single UPDATE, so it applies to every
-- matching post or to none. Neither touches content, tags or updated_at.
-- -----------------------------------------------------------------------------

-- Featured order: ids[1] gets featuredOrder 1, ids[2] gets 2, ... Only posts that
-- are currently featured (published or draft) are changed. Returns rows changed.
create or replace function public.blog_set_featured_order(ids text[])
returns integer
language sql
security invoker
set search_path = public
as $$
  with target as (
    select o.id, o.ord::int as ord from unnest(ids) with ordinality as o(id, ord)
  ), changed as (
    update public.posts p
       set meta = jsonb_set(p.meta, '{featuredOrder}', to_jsonb(t.ord))
      from target t
     where p.id = t.id
       and p.meta -> 'featured' = 'true'::jsonb
       and (p.meta -> 'featuredOrder') is distinct from to_jsonb(t.ord)
    returning 1
  )
  select count(*)::int from changed;
$$;

-- Removes the given category ids from every post that lists them explicitly
-- (order of the remaining ids is kept). Posts without an explicit list are not
-- touched. Returns rows changed.
create or replace function public.blog_strip_categories(remove text[])
returns integer
language sql
security invoker
set search_path = public
as $$
  with changed as (
    update public.posts p
       set meta = jsonb_set(p.meta, '{categories}', coalesce((
             select jsonb_agg(e.value order by e.ord)
               from jsonb_array_elements(p.meta -> 'categories') with ordinality as e(value, ord)
              where not ((e.value #>> '{}') = any(remove))
           ), '[]'::jsonb))
     where jsonb_typeof(p.meta -> 'categories') = 'array'
       and exists (select 1 from jsonb_array_elements_text(p.meta -> 'categories') c(v) where c.v = any(remove))
    returning 1
  )
  select count(*)::int from changed;
$$;

revoke all on function public.blog_set_featured_order(text[]) from public, anon, authenticated;
revoke all on function public.blog_strip_categories(text[]) from public, anon, authenticated;
grant execute on function public.blog_set_featured_order(text[]) to service_role;
grant execute on function public.blog_strip_categories(text[]) to service_role;

insert into public.app_migrations (version) values ('20261209000000_blog_categories') on conflict (version) do nothing;

commit;
