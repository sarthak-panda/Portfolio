-- =============================================================================
-- Discussions: comments, replies, reactions, reports, GitHub members, settings.
--
-- Run in Supabase: SQL Editor -> New query -> paste this whole file -> Run.
-- Requires scripts/supabase.sql (the `posts` table) to have been run first.
--
-- Safe to run more than once: every statement is create-if-missing or
-- create-or-replace. Nothing here drops a table, deletes rows or rewrites
-- existing data. (Triggers are dropped and recreated, which touches no data.)
--
-- Access model: the browser never talks to Supabase. The Node backend uses the
-- service-role key, so every table has RLS enabled with NO policies for
-- anon / authenticated (deny by default), and explicit grants for service_role.
-- The explicit grants are what prevent the `42501 permission denied` error seen
-- earlier on public.posts: newer Supabase projects do not always grant new
-- tables (or their identity sequences) to service_role automatically.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 0. Migration bookkeeping + the posts permission fix
-- -----------------------------------------------------------------------------
create table if not exists public.app_migrations (
  version    text primary key,
  applied_at timestamptz not null default now()
);
alter table public.app_migrations enable row level security;

grant usage on schema public to service_role;
grant select, insert, update, delete on table public.posts to service_role;
grant select, insert on table public.app_migrations to service_role;

-- -----------------------------------------------------------------------------
-- 1. Members: GitHub identities that signed in through Supabase Auth
-- -----------------------------------------------------------------------------
create table if not exists public.comment_users (
  id              uuid primary key,                    -- auth.users.id
  github_id       bigint not null unique,
  github_login    text not null check (github_login ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$'),
  display_name    text not null check (char_length(display_name) between 1 and 100),
  avatar_url      text check (avatar_url is null or avatar_url ~ '^https://'),
  email           text check (email is null or char_length(email) <= 254),   -- private, never shown
  trusted         boolean not null default false,      -- may be auto-approved
  banned          boolean not null default false,      -- may not post or react
  session_version integer not null default 1,          -- bump to revoke every session
  created_at      timestamptz not null default now(),
  last_login_at   timestamptz not null default now()
);
create index if not exists comment_users_login_idx on public.comment_users (lower(github_login));

-- Removing someone from Supabase Auth removes their member row too
-- (their comments stay, keeping their name snapshot; see comments.user_id).
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'users')
     and not exists (select 1 from pg_constraint where conname = 'comment_users_auth_user_fk') then
    alter table public.comment_users
      add constraint comment_users_auth_user_fk foreign key (id) references auth.users (id) on delete cascade;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Comments
--    Two visual levels: parent_id is the thread root (null for top-level).
--    reply_to_id is the comment actually being answered (root or a reply in the
--    same thread), so "Charlie replying to Bob" stays inside Alice's thread.
-- -----------------------------------------------------------------------------
create table if not exists public.comments (
  id              uuid primary key default gen_random_uuid(),
  post_id         text not null references public.posts (id) on delete cascade,
  parent_id       uuid references public.comments (id) on delete cascade,
  reply_to_id     uuid references public.comments (id) on delete set null,
  author_kind     text not null check (author_kind in ('member', 'guest', 'admin')),
  user_id         uuid references public.comment_users (id) on delete set null,
  author_name     text not null check (char_length(author_name) between 1 and 100),
  author_login    text check (author_login is null or author_login ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$'),
  author_avatar   text check (author_avatar is null or author_avatar ~ '^(https://|/)'),
  guest_email     text check (guest_email is null or char_length(guest_email) <= 254),
  content         text not null check (char_length(content) between 1 and 6000),
  pending_content text check (pending_content is null or char_length(pending_content) between 1 and 6000),
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'deleted')),
  pinned          boolean not null default false,
  reply_count     integer not null default 0,           -- approved replies (maintained by trigger)
  reaction_counts jsonb not null default '{}'::jsonb,   -- {"+1": 3, "heart": 1} (maintained by trigger)
  open_reports    integer not null default 0,           -- unresolved reports (maintained by trigger)
  client_token    text check (client_token is null or char_length(client_token) between 8 and 64),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),   -- changes only when content/status/pin change
  edited_at       timestamptz,
  deleted_at      timestamptz,
  deleted_by      text check (deleted_by is null or deleted_by in ('author', 'admin')),
  moderated_at    timestamptz,
  constraint comments_not_own_parent   check (parent_id is null or parent_id <> id),
  constraint comments_not_own_target   check (reply_to_id is null or reply_to_id <> id),
  constraint comments_target_in_thread check (reply_to_id is null or parent_id is not null),
  constraint comments_pin_top_level    check (not pinned or parent_id is null),
  constraint comments_guest_identity   check (
    (author_kind = 'guest' and user_id is null and guest_email is not null)
    or (author_kind <> 'guest' and guest_email is null)),
  constraint comments_deleted_state    check ((status = 'deleted') = (deleted_at is not null))
);

create index if not exists comments_threads_idx   on public.comments (post_id, created_at, id) where parent_id is null;
create index if not exists comments_replies_idx   on public.comments (parent_id, created_at) where parent_id is not null;
create index if not exists comments_user_idx      on public.comments (user_id, created_at desc);
create index if not exists comments_queue_idx     on public.comments (status, created_at desc);
create index if not exists comments_reported_idx  on public.comments (created_at desc) where open_reports > 0;
create index if not exists comments_edits_idx     on public.comments (created_at desc) where pending_content is not null;
create index if not exists comments_reply_to_idx  on public.comments (reply_to_id) where reply_to_id is not null;
create unique index if not exists comments_client_token_key on public.comments (client_token) where client_token is not null;

-- -----------------------------------------------------------------------------
-- 3. Reactions (GitHub members only)
-- -----------------------------------------------------------------------------
create table if not exists public.comment_reactions (
  id         bigint generated always as identity primary key,
  comment_id uuid not null references public.comments (id) on delete cascade,
  user_id    uuid not null references public.comment_users (id) on delete cascade,
  reaction   text not null check (reaction in ('+1', 'heart', 'rocket', 'eyes', 'tada')),
  created_at timestamptz not null default now(),
  constraint comment_reactions_once unique (comment_id, user_id, reaction)
);
create index if not exists comment_reactions_user_idx on public.comment_reactions (user_id, comment_id);

-- -----------------------------------------------------------------------------
-- 4. Reports
-- -----------------------------------------------------------------------------
create table if not exists public.comment_reports (
  id          bigint generated always as identity primary key,
  comment_id  uuid not null references public.comments (id) on delete cascade,
  reporter_id uuid not null references public.comment_users (id) on delete cascade,
  reason      text not null check (reason in ('spam', 'abuse', 'off-topic', 'other')),
  note        text check (note is null or char_length(note) <= 500),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  constraint comment_reports_once unique (comment_id, reporter_id)
);
create index if not exists comment_reports_open_idx on public.comment_reports (comment_id) where resolved_at is null;

-- -----------------------------------------------------------------------------
-- 5. Settings (changed from the admin dashboard, no redeploy needed)
-- -----------------------------------------------------------------------------
create table if not exists public.discussion_settings (
  key        text primary key check (key in ('enabled', 'guest_mode', 'auto_approve_trusted')),
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.discussion_settings (key, value) values
  ('enabled', 'true'::jsonb), ('guest_mode', 'true'::jsonb), ('auto_approve_trusted', 'false'::jsonb)
on conflict (key) do nothing;

-- Approved comments per post (for the blog listing / article header).
create or replace view public.post_comment_counts with (security_invoker = true) as
  select post_id, count(*)::int as comments
  from public.comments
  where status = 'approved'
  group by post_id;

-- -----------------------------------------------------------------------------
-- 6. Integrity triggers (the server validates too; these are the backstop)
-- -----------------------------------------------------------------------------
create or replace function public.comments_before_write() returns trigger
language plpgsql set search_path = public as $$
declare
  p   record;
  t   record;
  pst record;
begin
  if tg_op = 'UPDATE' then
    if new.post_id is distinct from old.post_id
       or new.parent_id is distinct from old.parent_id
       or new.author_kind is distinct from old.author_kind
       or new.created_at is distinct from old.created_at
       or (new.reply_to_id is distinct from old.reply_to_id and new.reply_to_id is not null)
       or (new.user_id is distinct from old.user_id and new.user_id is not null) then
      raise exception 'A comment''s thread position and author cannot change' using errcode = 'check_violation';
    end if;
    if new.content is distinct from old.content or new.pending_content is distinct from old.pending_content
       or new.status is distinct from old.status or new.pinned is distinct from old.pinned then
      new.updated_at := clock_timestamp();
    end if;
    return new;
  end if;

  -- INSERT
  select id, published, meta into pst from public.posts where id = new.post_id;
  if not found then
    raise exception 'Post does not exist' using errcode = 'foreign_key_violation';
  end if;
  if new.author_kind <> 'admin' then
    if not pst.published then
      raise exception 'Post is not published' using errcode = 'check_violation';
    end if;
    if coalesce(pst.meta ->> 'discussion', 'open') <> 'open' then
      raise exception 'Discussion is closed for this post' using errcode = 'check_violation';
    end if;
  end if;

  if new.parent_id is not null then
    select id, post_id, parent_id into p from public.comments where id = new.parent_id;
    if not found then
      raise exception 'Parent comment does not exist' using errcode = 'foreign_key_violation';
    end if;
    if p.post_id <> new.post_id then
      raise exception 'A reply must belong to the same post as its thread' using errcode = 'check_violation';
    end if;
    if p.parent_id is not null then
      raise exception 'Replies attach to the top-level comment of a thread' using errcode = 'check_violation';
    end if;
  end if;

  if new.reply_to_id is not null then
    select id, post_id, parent_id into t from public.comments where id = new.reply_to_id;
    if not found then
      raise exception 'Reply target does not exist' using errcode = 'foreign_key_violation';
    end if;
    -- coalesce: a top-level target has parent_id NULL, and NULL must not slip through as "unknown"
    if new.parent_id is null or t.post_id <> new.post_id
       or not (t.id = new.parent_id or coalesce(t.parent_id = new.parent_id, false)) then
      raise exception 'Reply target must be in the same thread' using errcode = 'check_violation';
    end if;
  end if;

  new.created_at      := clock_timestamp();
  new.updated_at      := new.created_at;
  new.reply_count     := 0;
  new.reaction_counts := '{}'::jsonb;
  new.open_reports    := 0;
  return new;
end $$;

-- Keeps the root's approved reply count exact. The row lock (FOR NO KEY UPDATE,
-- compatible with the KEY SHARE lock the FK check holds) serialises concurrent
-- writers, and the count runs as a new statement so it sees committed rows.
create or replace function public.comments_after_write() returns trigger
language plpgsql set search_path = public as $$
declare
  root uuid;
begin
  if tg_op = 'DELETE' then
    root := old.parent_id;
  elsif tg_op = 'INSERT' then
    root := new.parent_id;
  elsif new.status is distinct from old.status then
    root := new.parent_id;
  end if;
  if root is not null then
    perform 1 from public.comments where id = root for no key update;
    update public.comments
       set reply_count = (select count(*) from public.comments r where r.parent_id = root and r.status = 'approved')
     where id = root;
  end if;
  return null;
end $$;

create or replace function public.comment_reactions_before_insert() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from public.comments where id = new.comment_id and status = 'approved') then
    raise exception 'Only published comments can receive reactions' using errcode = 'check_violation';
  end if;
  new.created_at := clock_timestamp();
  return new;
end $$;

create or replace function public.comment_reactions_after_write() returns trigger
language plpgsql set search_path = public as $$
declare
  cid uuid := coalesce(new.comment_id, old.comment_id);
begin
  perform 1 from public.comments where id = cid for no key update;
  update public.comments
     set reaction_counts = coalesce((
       select jsonb_object_agg(reaction, n)
         from (select reaction, count(*)::int as n from public.comment_reactions
                where comment_id = cid group by reaction) s), '{}'::jsonb)
   where id = cid;
  return null;
end $$;

create or replace function public.comment_reports_after_write() returns trigger
language plpgsql set search_path = public as $$
declare
  cid uuid := coalesce(new.comment_id, old.comment_id);
begin
  perform 1 from public.comments where id = cid for no key update;
  update public.comments
     set open_reports = (select count(*) from public.comment_reports where comment_id = cid and resolved_at is null)
   where id = cid;
  return null;
end $$;

drop trigger if exists comments_before_write on public.comments;
create trigger comments_before_write before insert or update on public.comments
  for each row execute function public.comments_before_write();

drop trigger if exists comments_after_write on public.comments;
create trigger comments_after_write after insert or update or delete on public.comments
  for each row execute function public.comments_after_write();

drop trigger if exists comment_reactions_before_insert on public.comment_reactions;
create trigger comment_reactions_before_insert before insert on public.comment_reactions
  for each row execute function public.comment_reactions_before_insert();

drop trigger if exists comment_reactions_after_write on public.comment_reactions;
create trigger comment_reactions_after_write after insert or delete on public.comment_reactions
  for each row execute function public.comment_reactions_after_write();

drop trigger if exists comment_reports_after_write on public.comment_reports;
create trigger comment_reports_after_write after insert or update or delete on public.comment_reports
  for each row execute function public.comment_reports_after_write();

-- -----------------------------------------------------------------------------
-- 7. Row Level Security + privileges
--    RLS on, no policies: anon / authenticated (the public API keys) get nothing.
--    service_role (server only) gets exactly the DML it needs.
-- -----------------------------------------------------------------------------
alter table public.comment_users       enable row level security;
alter table public.comments            enable row level security;
alter table public.comment_reactions   enable row level security;
alter table public.comment_reports     enable row level security;
alter table public.discussion_settings enable row level security;

revoke all on table public.comment_users, public.comments, public.comment_reactions,
                    public.comment_reports, public.discussion_settings, public.post_comment_counts,
                    public.app_migrations
  from public;

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on table public.comment_users, public.comments, public.comment_reactions, '
                     'public.comment_reports, public.discussion_settings, public.post_comment_counts, '
                     'public.app_migrations from %I', r);
      execute format('revoke all on sequence public.comment_reactions_id_seq, public.comment_reports_id_seq from %I', r);
      execute format('revoke execute on function public.comments_before_write(), public.comments_after_write(), '
                     'public.comment_reactions_before_insert(), public.comment_reactions_after_write(), '
                     'public.comment_reports_after_write() from %I', r);
    end if;
  end loop;
end $$;

revoke execute on function public.comments_before_write(), public.comments_after_write(),
  public.comment_reactions_before_insert(), public.comment_reactions_after_write(),
  public.comment_reports_after_write() from public;

grant select, insert, update, delete on table
  public.comment_users, public.comments, public.comment_reactions, public.comment_reports
  to service_role;
grant select, insert, update on table public.discussion_settings to service_role;
grant select on table public.post_comment_counts to service_role;
-- Identity columns draw from sequences; without USAGE inserts fail with 42501.
grant usage, select on sequence public.comment_reactions_id_seq, public.comment_reports_id_seq to service_role;

insert into public.app_migrations (version) values ('20261208000000_discussions') on conflict (version) do nothing;

commit;

-- Tell PostgREST about the new tables right away (otherwise it notices within a few minutes).
notify pgrst, 'reload schema';
