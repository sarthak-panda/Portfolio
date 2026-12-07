#!/usr/bin/env node
'use strict';
/**
 * Discussions against a REAL database: a throwaway PostgreSQL cluster set up
 * like Supabase (anon / authenticated / service_role roles, an `auth` schema,
 * no default privileges), PostgREST in front of it, and the mock Supabase Auth.
 *
 *   1. applies scripts/supabase.sql, then the discussions migration TWICE
 *      (idempotency), and checks the posts 42501 permission problem is fixed
 *   2. SQL-level checks: constraints, triggers, RLS + grants per role, cascades
 *   3. PostgREST checks with anon / authenticated / service_role JWTs
 *   4. boots server.js in Supabase mode and runs the full API suite
 *
 * Needs PostgreSQL binaries (PG_BIN, or `pg_config --bindir`) and PostgREST
 * (POSTGREST_BIN or `postgrest` on PATH). Skips cleanly if they are missing.
 *   npm run test:db
 */
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sec = require('../lib/security');
const { createMockGoTrue } = require('./discussions/mock-gotrue');
const suite = require('./discussions/suite');

const ROOT = path.join(__dirname, '..');
const MIGRATION = path.join(ROOT, 'supabase', 'migrations', '20261208000000_discussions.sql');

function findPgBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  try { return execFileSync('pg_config', ['--bindir']).toString().trim(); } catch { /* try known paths */ }
  for (const v of ['17', '16', '15']) { const d = `/usr/lib/postgresql/${v}/bin`; if (fs.existsSync(path.join(d, 'initdb'))) return d; }
  return null;
}
function findPostgrest() {
  if (process.env.POSTGREST_BIN) return process.env.POSTGREST_BIN;
  const r = spawnSync('sh', ['-c', 'command -v postgrest']);
  return r.status === 0 ? r.stdout.toString().trim() : null;
}

const PG_BIN = findPgBin();
const POSTGREST = findPostgrest();
if (!PG_BIN || !fs.existsSync(path.join(PG_BIN, 'initdb')) || !POSTGREST) {
  console.log('SKIP  test:db needs PostgreSQL binaries (PG_BIN) and PostgREST (POSTGREST_BIN). Nothing was tested.');
  process.exit(0);
}

const isRoot = process.getuid && process.getuid() === 0;
const asPg = (bin, args, opts = {}) => (isRoot ? spawnSync('runuser', ['-u', 'postgres', '--', path.join(PG_BIN, bin), ...args], opts) : spawnSync(path.join(PG_BIN, bin), args, opts));

let failures = 0;
let passes = 0;
const ok = (cond, name, extra = '') => {
  if (cond) passes += 1; else failures += 1;
  console.log(`${cond ? 'PASS' : 'FAIL'}  [db] ${name}${cond ? '' : `  ${String(extra).slice(0, 400)}`}`);
};

function jwt(payload, secret) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const data = `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ iss: 'supabase', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, ...payload })}`;
  return `${data}.${crypto.createHmac('sha256', secret).update(data).digest('base64url')}`;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-pg-'));
  const pgData = path.join(tmp, 'data');
  fs.mkdirSync(pgData);
  if (isRoot) execFileSync('chown', ['-R', 'postgres', tmp]);
  const pgPort = 30000 + Math.floor(Math.random() * 20000);
  const procs = [];
  const cleanup = () => {
    for (const p of procs) { try { p.kill(); } catch { /* gone */ } }
    asPg('pg_ctl', ['-D', pgData, '-m', 'immediate', 'stop'], { stdio: 'ignore' });
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  process.on('exit', cleanup);

  let r = asPg('initdb', ['-D', pgData, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'ignore' });
  if (r.status !== 0) throw new Error('initdb failed');
  r = asPg('pg_ctl', ['-D', pgData, '-l', path.join(tmp, 'pg.log'), '-w', '-o', `-p ${pgPort} -k ${tmp} -c listen_addresses=127.0.0.1`, 'start'], { stdio: 'ignore' });
  if (r.status !== 0) throw new Error(`postgres did not start: ${fs.readFileSync(path.join(tmp, 'pg.log'), 'utf-8')}`);

  /** Runs SQL as the superuser (optionally inside `set role`). Returns { ok, out, err, code }. */
  const sql = (text, { role } = {}) => {
    const script = `\\set VERBOSITY verbose\n${role ? `set role ${role};\n` : ''}${text}`;
    const res = asPg('psql', ['-h', tmp, '-p', String(pgPort), '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: script });
    const err = res.stderr.toString();
    const code = (err.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1] || null;
    return { ok: res.status === 0, out: res.stdout.toString().trim(), err, code };
  };
  const sqlFile = (file) => sql(fs.readFileSync(file, 'utf-8'));

  /* ---------------- a Supabase-shaped database ---------------- */
  const JWT_SECRET = crypto.randomBytes(32).toString('hex');
  let x = sql(`
    create role anon nologin noinherit;
    create role authenticated nologin noinherit;
    create role service_role nologin noinherit bypassrls;
    create role authenticator login noinherit password 'authpw';
    grant anon, authenticated, service_role to authenticator;
    grant usage on schema public to anon, authenticated, service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean);
  `);
  if (!x.ok) throw new Error(x.err);
  x = sqlFile(path.join(ROOT, 'scripts', 'supabase.sql'));
  ok(x.ok, 'baseline scripts/supabase.sql applies', x.err);
  x = sql('select count(*) from public.posts;', { role: 'service_role' });
  ok(!x.ok && x.code === '42501', 'reproduced: without explicit grants service_role gets 42501 on public.posts', x.err);

  x = sqlFile(MIGRATION);
  ok(x.ok, 'discussions migration applies', x.err);
  x = sql('select count(*) from public.posts;', { role: 'service_role' });
  ok(x.ok, 'migration grants service_role access to public.posts (42501 fixed)', x.err);

  // seed a post + member + comment, then re-run the migration: nothing may change
  sql("insert into auth.users (id) values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');"); // GoTrue's job
  x = sql(`
    insert into public.posts (id, meta, content) values ('p-sql', '{"title":"SQL"}', 'x'), ('p-other', '{"title":"Other"}', 'y');
    insert into public.comment_users (id, github_id, github_login, display_name) values
      ('11111111-1111-4111-8111-111111111111', 1, 'sqluser', 'SQL User'), ('22222222-2222-4222-8222-222222222222', 2, 'other', 'Other');
    insert into public.comments (id, post_id, author_kind, user_id, author_name, content, status)
      values ('aaaaaaaa-0000-4000-8000-000000000001', 'p-sql', 'member', '11111111-1111-4111-8111-111111111111', 'SQL User', 'root', 'approved');
    update public.discussion_settings set value = 'false' where key = 'guest_mode';
  `, { role: 'service_role' });
  ok(x.ok, 'service_role can write every discussions table', x.err);
  x = sqlFile(MIGRATION);
  ok(x.ok, 'migration is re-runnable', x.err);
  x = sql("select (select count(*) from public.comments)::text || '/' || (select value::text from public.discussion_settings where key = 'guest_mode');");
  ok(x.out === '1/false', 're-running keeps existing rows and settings untouched', x.out);
  x = sql("select version from public.app_migrations;");
  ok(x.out === '20261208000000_discussions', 'migration version recorded once', x.out);

  /* ---------------- constraints + triggers ---------------- */
  const SR = { role: 'service_role' };
  const ROOT_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
  const ins = (cols) => `insert into public.comments (post_id, author_kind, user_id, author_name, content, status, parent_id, reply_to_id, id)
    values ('${cols.post || 'p-sql'}', 'member', '11111111-1111-4111-8111-111111111111', 'SQL User', '${cols.content || 'c'}', '${cols.status || 'approved'}',
            ${cols.parent ? `'${cols.parent}'` : 'null'}, ${cols.replyTo ? `'${cols.replyTo}'` : 'null'}, ${cols.id ? `'${cols.id}'` : 'gen_random_uuid()'})`;
  x = sql(`${ins({ id: 'aaaaaaaa-0000-4000-8000-000000000002', parent: ROOT_ID })};`, SR);
  ok(x.ok, 'reply in the same thread accepted', x.err);
  x = sql(`${ins({ parent: 'aaaaaaaa-0000-4000-8000-000000000002' })};`, SR);
  ok(!x.ok && /top-level/.test(x.err), 'a third level (reply whose parent is a reply) is rejected', x.err);
  x = sql(`${ins({ post: 'p-other', parent: ROOT_ID })};`, SR);
  ok(!x.ok && /same post/.test(x.err), 'cross-post reply rejected by the database', x.err);
  x = sql(`${ins({ id: 'aaaaaaaa-0000-4000-8000-000000000009', parent: 'aaaaaaaa-0000-4000-8000-000000000009' })};`, SR);
  ok(!x.ok, 'a comment cannot be its own parent', x.err);
  x = sql(`update public.comments set reply_to_id = id where id = 'aaaaaaaa-0000-4000-8000-000000000002';`, SR);
  ok(!x.ok, 'a comment cannot reply to itself', x.err);
  x = sql(`${ins({ id: 'aaaaaaaa-0000-4000-8000-000000000003' })}; ${ins({ parent: ROOT_ID, replyTo: 'aaaaaaaa-0000-4000-8000-000000000003' })};`, SR);
  ok(!x.ok && /same thread/.test(x.err), 'reply target must be in the same thread', x.err);
  x = sql(`${ins({ replyTo: ROOT_ID })};`, SR);
  ok(!x.ok && x.code === '23514', 'reply target without a thread rejected (check constraint)', x.err);
  x = sql(`update public.comments set post_id = 'p-other' where id = '${ROOT_ID}';`, SR);
  ok(!x.ok && /cannot change/.test(x.err), 'thread position is immutable', x.err);
  x = sql(`insert into public.comments (post_id, author_kind, author_name, content) values ('p-sql', 'guest', 'G', 'no email');`, SR);
  ok(!x.ok && x.code === '23514', 'guest comments must carry a (private) email', x.err);
  x = sql(`update public.comments set status = 'deleted' where id = '${ROOT_ID}';`, SR);
  ok(!x.ok && x.code === '23514', 'deleted status requires deleted_at (consistent soft delete)', x.err);
  x = sql(`insert into public.comments (post_id, author_kind, author_name, content) values ('p-sql', 'member', 'X', '${'a'.repeat(6001)}');`, SR);
  ok(!x.ok && x.code === '23514', 'content length capped in the database', x.err);
  x = sql(`insert into public.comments (post_id, author_kind, author_name, content) values ('nope', 'member', 'X', 'x');`, SR);
  ok(!x.ok, 'comment on a missing post rejected', x.err);
  x = sql(`update public.posts set meta = '{"discussion":"closed"}' where id = 'p-other'; ${ins({ post: 'p-other' })};`, SR);
  ok(!x.ok && /closed/.test(x.err), 'closed discussion enforced in the database', x.err);
  x = sql(`select reply_count from public.comments where id = '${ROOT_ID}';`, SR);
  ok(x.out === '1', 'reply_count maintained by trigger', x.out);

  x = sql(`insert into public.comment_reactions (comment_id, user_id, reaction) values ('${ROOT_ID}', '11111111-1111-4111-8111-111111111111', '+1'), ('${ROOT_ID}', '22222222-2222-4222-8222-222222222222', '+1');
           select reaction_counts::text from public.comments where id = '${ROOT_ID}';`, SR);
  ok(x.ok && x.out === '{"+1": 2}', 'reaction counts maintained by trigger (identity sequence usable by service_role)', x.err || x.out);
  x = sql(`insert into public.comment_reactions (comment_id, user_id, reaction) values ('${ROOT_ID}', '11111111-1111-4111-8111-111111111111', '+1');`, SR);
  ok(!x.ok && x.code === '23505', 'unique (comment_id, user_id, reaction)', x.err);
  x = sql(`insert into public.comment_reactions (comment_id, user_id, reaction) values ('${ROOT_ID}', '11111111-1111-4111-8111-111111111111', 'poop');`, SR);
  ok(!x.ok && x.code === '23514', 'unknown reaction rejected', x.err);
  x = sql(`${ins({ id: 'aaaaaaaa-0000-4000-8000-000000000004', status: 'pending' })}; insert into public.comment_reactions (comment_id, user_id, reaction) values ('aaaaaaaa-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'eyes');`, SR);
  ok(!x.ok && /published comments/.test(x.err), 'no reactions on unpublished comments', x.err);

  // concurrent reactions from many sessions: exact count
  const users = Array.from({ length: 12 }, (_, i) => `33333333-0000-4000-8000-${String(i).padStart(12, '0')}`);
  sql(users.map((u, i) => `insert into auth.users (id) values ('${u}'); insert into public.comment_users (id, github_id, github_login, display_name) values ('${u}', ${100 + i}, 'u${i}', 'U${i}');`).join('\n'));
  await Promise.all(users.map((u) => new Promise((resolve) => {
    const script = `set role service_role; insert into public.comment_reactions (comment_id, user_id, reaction) values ('${ROOT_ID}', '${u}', 'rocket');`;
    const args = ['-h', tmp, '-p', String(pgPort), '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-c', script];
    const p = isRoot ? spawn('runuser', ['-u', 'postgres', '--', path.join(PG_BIN, 'psql'), ...args]) : spawn(path.join(PG_BIN, 'psql'), args);
    p.on('exit', resolve);
  })));
  x = sql(`select reaction_counts->>'rocket' from public.comments where id = '${ROOT_ID}';`);
  ok(x.out === '12', '12 concurrent sessions: reaction count exactly 12 (row lock, no lost updates, no deadlock)', x.out);

  /* ---------------- privileges + RLS ---------------- */
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['comments', 'comment_users', 'comment_reactions', 'comment_reports', 'discussion_settings', 'post_comment_counts']) {
      x = sql(`select count(*) from public.${table};`, { role });
      ok(!x.ok && x.code === '42501', `${role} cannot read ${table}`, x.err || x.out);
    }
    x = sql(`insert into public.comments (post_id, author_kind, author_name, content) values ('p-sql', 'member', 'x', 'x');`, { role });
    ok(!x.ok && x.code === '42501', `${role} cannot insert comments`, x.err);
  }
  x = sql("select string_agg(relname || '=' || relrowsecurity, ',' order by relname) from pg_class where relnamespace = 'public'::regnamespace and relname in ('comments','comment_users','comment_reactions','comment_reports','discussion_settings');");
  ok(!x.out.includes('=f'), 'RLS enabled on every discussions table', x.out);
  x = sql("select count(*) from pg_policies where schemaname = 'public' and tablename like 'comment%';");
  ok(x.out === '0', 'no RLS policies: public API keys are denied by default', x.out);
  x = sql("select has_function_privilege('anon', 'public.comments_before_write()', 'execute');");
  ok(x.out === 'f', 'trigger functions not executable by anon');
  x = sql(`select count(*) from public.post_comment_counts;`, SR);
  ok(x.ok, 'service_role can read the comment-count view (security_invoker)', x.err);

  // cascade: deleting a post removes its discussion
  x = sql(`delete from public.posts where id = 'p-sql'; select count(*) from public.comments where post_id = 'p-sql';`, SR);
  ok(x.ok && x.out === '0', 'deleting a post cascades to its comments and reactions', x.err || x.out);
  sql("update public.discussion_settings set value = 'true' where key = 'guest_mode'; delete from public.posts; delete from public.comment_users; delete from auth.users;");

  /* ---------------- PostgREST in front, like Supabase ---------------- */
  const restPort = pgPort + 1;
  const rest = spawn(POSTGREST, [], {
    env: {
      ...process.env,
      PGRST_DB_URI: `postgres://authenticator:authpw@127.0.0.1:${pgPort}/postgres`,
      PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: JWT_SECRET,
      PGRST_SERVER_PORT: String(restPort), PGRST_SERVER_HOST: '127.0.0.1', PGRST_LOG_LEVEL: 'crit',
    },
    stdio: 'ignore',
  });
  procs.push(rest);
  const SERVICE_KEY = jwt({ role: 'service_role' }, JWT_SECRET);
  const ANON_KEY = jwt({ role: 'anon' }, JWT_SECRET);
  const AUTHED_KEY = jwt({ role: 'authenticated', sub: '11111111-1111-4111-8111-111111111111' }, JWT_SECRET);

  const gotrue = createMockGoTrue({
    onUser: async (u) => { sql(`insert into auth.users (id, email) values ('${u.id}', '${u.email}') on conflict do nothing;`); },
  });
  const gateway = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const body = Buffer.concat(chunks);
      if (req.url.startsWith('/auth/v1/')) { if ((await gotrue.handle(req, res, body)) === false) { res.writeHead(404); res.end(); } return; }
      if (req.url.startsWith('/storage/v1/')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('[]'); return; }
      if (!req.url.startsWith('/rest/v1/')) { res.writeHead(404); res.end(); return; }
      const headers = { ...req.headers };
      delete headers.host;
      if (!headers.authorization && headers.apikey) headers.authorization = `Bearer ${headers.apikey}`; // Supabase's gateway does this
      const up = http.request({ host: '127.0.0.1', port: restPort, path: req.url.slice('/rest/v1'.length), method: req.method, headers }, (ur) => { res.writeHead(ur.statusCode, ur.headers); ur.pipe(res); });
      up.on('error', () => { res.writeHead(502); res.end(); });
      up.end(body);
    });
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const SB = `http://127.0.0.1:${gateway.address().port}`;
  for (let i = 0; i < 80; i++) { try { const t = await fetch(`${SB}/rest/v1/`, { headers: { apikey: SERVICE_KEY } }); if (t.status < 500) break; } catch { /* retry */ } await new Promise((rs) => setTimeout(rs, 100)); }

  let res = await fetch(`${SB}/rest/v1/comments?select=id`, { headers: { apikey: ANON_KEY } });
  ok(res.status === 401 || res.status === 403, 'PostgREST: anon key cannot read comments', res.status);
  res = await fetch(`${SB}/rest/v1/comments?select=id`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${AUTHED_KEY}` } });
  ok(res.status === 401 || res.status === 403, 'PostgREST: signed-in Supabase users cannot read comments directly', res.status);
  res = await fetch(`${SB}/rest/v1/comment_users?select=email`, { headers: { apikey: ANON_KEY } });
  ok(res.status === 401 || res.status === 403, 'PostgREST: member emails unreachable with public keys', res.status);
  res = await fetch(`${SB}/rest/v1/comments`, { method: 'POST', headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ post_id: 'x', author_kind: 'member', author_name: 'x', content: 'x' }) });
  ok(res.status === 401 || res.status === 403, 'PostgREST: anon key cannot insert comments', res.status);
  res = await fetch(`${SB}/rest/v1/comments?select=id`, { headers: { apikey: SERVICE_KEY } });
  ok(res.status === 200, 'PostgREST: service role can read comments', res.status);

  /* ---------------- the app, in Supabase mode ---------------- */
  const PORT = 20000 + Math.floor(Math.random() * 9000);
  const BASE = `http://127.0.0.1:${PORT}`;
  const secret = 'db-test-session-secret-0123456789';
  const app = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(PORT), NODE_ENV: 'test', TRUST_PROXY: '1', DATA_DIR: path.join(tmp, 'appdata'),
      ADMIN_USERNAME: 'sarthak', ADMIN_PASSWORD_HASH: await sec.hashPassword('admin-password-123'), ADMIN_TOTP_SECRET: '',
      SUPABASE_URL: SB, SUPABASE_SERVICE_KEY: SERVICE_KEY, SUPABASE_AUTH_URL: '', DISCUSSION_SESSION_SECRET: secret,
      TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  procs.push(app);
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* retry */ } await new Promise((rs) => setTimeout(rs, 100)); }
  const health = await (await fetch(`${BASE}/health`)).json();
  ok(health.storage.backend === 'supabase' && health.storage.ok && health.discussions.backend === 'supabase' && health.discussions.ok, 'app runs on the Supabase backend', JSON.stringify(health));

  const out = await suite({ BASE, AUTH: `${SB}/auth/v1`, secret, adminUser: 'sarthak', adminPass: 'admin-password-123', gotrue, label: '[db] ' });
  failures += out.failures;
  passes += out.passes;

  x = sql("select count(*) from public.comment_users where email is not null;");
  ok(Number(x.out) > 0, 'member emails are stored (privately) for verified GitHub emails');
  x = sql("select count(*) from public.comments where author_kind = 'guest' and guest_email <> lower(guest_email);");
  ok(x.out === '0', 'guest emails normalised');
  x = sql("select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'comments' and column_name ~ 'ip';");
  ok(x.out === '0', 'no IP addresses stored');

  console.log(failures ? `\n${failures} test(s) failed, ${passes} passed` : `\nAll ${passes} database + API tests passed (PostgreSQL + PostgREST)`);
  gateway.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
