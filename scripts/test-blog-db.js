#!/usr/bin/env node
'use strict';
/**
 * Blog categories + featured posts against a REAL database: a throwaway PostgreSQL cluster set up
 * like Supabase (anon / authenticated / service_role, no default privileges) with PostgREST in front.
 *
 *   1. applies scripts/supabase.sql, the discussions migration, then the categories migration TWICE,
 *      editing/deleting starter rows in between (idempotency: edits kept, deletions not undone)
 *   2. SQL checks: constraints, RLS + grants, the two batch functions (atomic, field-preserving)
 *   3. PostgREST checks: public keys cannot read categories or call the functions
 *   4. boots server.js in Supabase mode and runs the shared discovery API suite
 *
 * Needs PostgreSQL binaries (PG_BIN, or `pg_config --bindir`) and PostgREST (POSTGREST_BIN or
 * `postgrest` on PATH). Skips cleanly if they are missing.   npm run test:db
 */
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sec = require('../lib/security');
const { POSTS } = require('./discovery/fixtures');
const suite = require('./discovery/suite');

const ROOT = path.join(__dirname, '..');
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations');
const CATS = path.join(MIGRATIONS, '20261209000000_blog_categories.sql');

function findPgBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  try { return execFileSync('pg_config', ['--bindir'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* try known paths */ }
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
  console.log('SKIP  test-blog-db needs PostgreSQL binaries (PG_BIN) and PostgREST (POSTGREST_BIN). Nothing was tested.');
  process.exit(0);
}
const isRoot = process.getuid && process.getuid() === 0;
const asPg = (bin, args, opts = {}) => (isRoot ? spawnSync('runuser', ['-u', 'postgres', '--', path.join(PG_BIN, bin), ...args], opts) : spawnSync(path.join(PG_BIN, bin), args, opts));

let failures = 0;
let passes = 0;
const ok = (cond, name, extra = '') => {
  if (cond) passes += 1; else failures += 1;
  console.log(`${cond ? 'PASS' : 'FAIL'}  [blog-db] ${name}${cond ? '' : `  ${String(extra).slice(0, 400)}`}`);
};
function jwt(payload, secret) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const data = `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ iss: 'supabase', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, ...payload })}`;
  return `${data}.${crypto.createHmac('sha256', secret).update(data).digest('base64url')}`;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-blogdb-'));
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
  if (r.status !== 0) throw new Error('postgres did not start');

  const sql = (text, { role } = {}) => {
    const script = `\\set VERBOSITY verbose\n${role ? `set role ${role};\n` : ''}${text}`;
    const res = asPg('psql', ['-h', tmp, '-p', String(pgPort), '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: script });
    const err = res.stderr.toString();
    return { ok: res.status === 0, out: res.stdout.toString().trim(), err, code: (err.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1] || null };
  };
  const sqlFile = (file) => sql(fs.readFileSync(file, 'utf-8'));
  const SR = { role: 'service_role' };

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
    -- Supabase grants new functions to the API roles by default; reproduce that so the migration's revoke is tested
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  `);
  if (!x.ok) throw new Error(x.err);
  ok(sqlFile(path.join(ROOT, 'scripts', 'supabase.sql')).ok, 'baseline scripts/supabase.sql applies');
  x = sqlFile(path.join(MIGRATIONS, '20261208000000_discussions.sql'));
  ok(x.ok, 'discussions migration applies', x.err);

  /* ---------------- migration: first run ---------------- */
  x = sql("insert into public.posts (id, meta, content) values ('legacy', '{\"title\":\"Legacy\",\"tags\":[\"HPC\"]}', 'old body');", SR);
  x = sqlFile(CATS);
  ok(x.ok, 'categories migration applies on a database that already has posts', x.err);
  x = sql('select count(*) from public.blog_categories;');
  ok(x.out === '7', 'starter categories inserted on first run', x.out);
  x = sql("select meta::text, content from public.posts where id = 'legacy';");
  ok(x.out === '{"tags": ["HPC"], "title": "Legacy"}|old body', 'existing posts are not modified by the migration', x.out);

  /* ---------------- migration: idempotency ---------------- */
  sql("update public.blog_categories set name = 'Systems Programming', description = 'edited' where id = 'systems'; delete from public.blog_categories where id = 'networking'; insert into public.blog_categories (id, name) values ('mine', 'Mine');", SR);
  x = sqlFile(CATS);
  ok(x.ok, 'categories migration is re-runnable', x.err);
  x = sqlFile(CATS);
  ok(x.ok, 'and re-runnable again', x.err);
  x = sql("select string_agg(id || ':' || name, ',' order by id) from public.blog_categories;");
  ok(x.out.includes('systems:Systems Programming') && !x.out.includes('networking') && x.out.includes('mine:Mine') && x.out.split(',').length === 7, 're-running keeps edits, does not recreate deleted starters, keeps custom rows', x.out);
  x = sql("select count(*) from public.app_migrations where version = '20261209000000_blog_categories';");
  ok(x.out === '1', 'migration version recorded once', x.out);

  /* ---------------- constraints, RLS, grants ---------------- */
  ok(sql("insert into public.blog_categories (id, name) values ('Bad Id', 'x');", SR).code === '23514', 'invalid category ids rejected by the database');
  ok(sql("insert into public.blog_categories (id, name) values ('dupe', 'MINE');", SR).code === '23505', 'category names are unique case-insensitively');
  ok(sql("insert into public.blog_categories (id, name, match_tags) values ('m2', 'M2', '{}');", SR).code === '23514', 'match_tags must be a JSON array');
  ok(sql('select count(*) from public.blog_categories;', { role: 'anon' }).code === '42501', 'anon cannot read categories');
  ok(sql("select public.blog_set_featured_order(array['x']);", { role: 'anon' }).code === '42501', 'anon cannot execute blog_set_featured_order (default Supabase grant revoked)');
  ok(sql("select public.blog_strip_categories(array['x']);", { role: 'authenticated' }).code === '42501', 'authenticated cannot execute blog_strip_categories');
  x = sql('select relrowsecurity from pg_class where oid = \'public.blog_categories\'::regclass;');
  ok(x.out === 't', 'row level security is on');

  /* ---------------- batch functions ---------------- */
  x = sql(`
    insert into public.posts (id, updated_at, meta, content) values
      ('f1', '2026-01-01', '{"title":"F1","featured":true,"featuredOrder":1,"tags":["a"]}', 'c1'),
      ('f2', '2026-01-01', '{"title":"F2","featured":true,"featuredOrder":2}', 'c2'),
      ('f3', '2026-01-01', '{"title":"F3","featured":true}', 'c3'),
      ('nf', '2026-01-01', '{"title":"NF","featured":false,"categories":["a","gone","b","gone"]}', 'c4');
  `, SR);
  x = sql("select public.blog_set_featured_order(array['f3','nf','f1','f2']);", SR);
  ok(x.ok && x.out === '3', 'blog_set_featured_order changes only featured posts (returns rows changed)', x.err || x.out);
  x = sql("select string_agg(id || '=' || coalesce(meta->>'featuredOrder','-'), ',' order by id) from public.posts where id in ('f1','f2','f3','nf');");
  ok(x.out === 'f1=3,f2=4,f3=1,nf=-', 'featured positions follow the array order', x.out);
  x = sql("select public.blog_set_featured_order(array['f3','nf','f1','f2']);", SR);
  ok(x.out === '0', 'reapplying the same order changes nothing (idempotent)', x.out);
  x = sql("select string_agg(distinct updated_at::date::text || content || (meta->'tags')::text, ',') from public.posts where id = 'f1';");
  ok(x.out === '2026-01-01c1["a"]', 'reordering leaves content, tags and updated_at untouched', x.out);
  x = sql("select public.blog_strip_categories(array['gone']);", SR);
  ok(x.out === '1', 'blog_strip_categories touches only posts that list the id', x.out);
  x = sql("select (meta->'categories')::text, updated_at::date, content from public.posts where id = 'nf';");
  ok(x.out === '["a", "b"]|2026-01-01|c4', 'stripping keeps the remaining ids in order and leaves the rest of the post alone', x.out);
  x = sql("select count(*) from public.posts where meta ? 'categories';");
  ok(x.out === '1', 'posts without a categories list are never given one', x.out);
  // atomicity: a failure inside the same transaction rolls the whole reorder back
  x = sql("begin; select public.blog_set_featured_order(array['f1','f2','f3']); select 1/0; commit;", SR);
  const after = sql("select meta->>'featuredOrder' from public.posts where id = 'f1';");
  ok(!x.ok && after.out === '3', 'a reorder that fails mid-transaction leaves no partial state', after.out);

  // reset to a clean, freshly-migrated state for the API suite
  sql("delete from public.posts; delete from public.blog_categories; delete from public.app_migrations where version = '20261209000000_blog_categories';");
  x = sqlFile(CATS);
  ok(x.ok && sql('select count(*) from public.blog_categories;').out === '7', 'fresh run seeds the starters again');

  /* ---------------- PostgREST ---------------- */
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
  const gateway = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.url.startsWith('/storage/v1/')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('[]'); return; }
      if (!req.url.startsWith('/rest/v1/')) { res.writeHead(404); res.end(); return; }
      const headers = { ...req.headers };
      delete headers.host;
      if (!headers.authorization && headers.apikey) headers.authorization = `Bearer ${headers.apikey}`; // Supabase's gateway does this
      const up = http.request({ host: '127.0.0.1', port: restPort, path: req.url.slice('/rest/v1'.length), method: req.method, headers }, (ur) => { res.writeHead(ur.statusCode, ur.headers); ur.pipe(res); });
      up.on('error', () => { res.writeHead(502); res.end(); });
      up.end(Buffer.concat(chunks));
    });
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const SB = `http://127.0.0.1:${gateway.address().port}`;
  for (let i = 0; i < 80; i++) { try { const t = await fetch(`${SB}/rest/v1/`, { headers: { apikey: SERVICE_KEY } }); if (t.status < 500) break; } catch { /* retry */ } await new Promise((rs) => setTimeout(rs, 100)); }

  let res = await fetch(`${SB}/rest/v1/blog_categories?select=id`, { headers: { apikey: ANON_KEY } });
  ok(res.status === 401 || res.status === 403, 'PostgREST: anon key cannot read categories', res.status);
  res = await fetch(`${SB}/rest/v1/rpc/blog_strip_categories`, { method: 'POST', headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' }, body: '{"remove":["x"]}' });
  ok(res.status === 401 || res.status === 403 || res.status === 404, 'PostgREST: anon key cannot call the batch functions', res.status);
  res = await fetch(`${SB}/rest/v1/rpc/blog_set_featured_order`, { method: 'POST', headers: { apikey: SERVICE_KEY, 'Content-Type': 'application/json' }, body: '{"ids":[]}' });
  ok(res.status === 200 && (await res.text()) === '0', 'PostgREST: service role can call blog_set_featured_order', res.status);

  /* ---------------- the app, in Supabase mode, with the shared suite ---------------- */
  const PORT = 20000 + Math.floor(Math.random() * 9000);
  const BASE = `http://127.0.0.1:${PORT}`;
  const appData = path.join(tmp, 'appdata');
  fs.mkdirSync(appData);
  fs.writeFileSync(path.join(appData, 'blogs.json'), JSON.stringify(POSTS)); // imported into the empty posts table on boot
  const app = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(PORT), NODE_ENV: 'test', DATA_DIR: appData,
      ADMIN_USERNAME: 'sarthak', ADMIN_PASSWORD_HASH: await sec.hashPassword('admin-password-123'), ADMIN_TOTP_SECRET: '',
      SUPABASE_URL: SB, SUPABASE_SERVICE_KEY: SERVICE_KEY, SUPABASE_AUTH_URL: '', DISCUSSION_SESSION_SECRET: 'blog-db-session-secret-0123456789',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  procs.push(app);
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* retry */ } await new Promise((rs) => setTimeout(rs, 100)); }
  const health = await (await fetch(`${BASE}/health`)).json();
  ok(health.storage.backend === 'supabase' && health.storage.ok && health.categories.backend === 'supabase' && health.categories.available, 'app runs on Supabase for posts and categories', JSON.stringify(health));

  const out = await suite({ BASE, adminUser: 'sarthak', adminPass: 'admin-password-123', label: '[blog-db] ' });
  failures += out.failures;
  passes += out.passes;

  x = sql("select (meta->'categories')::text from public.posts where id = 'n1';");
  ok(x.out === '["networking"]', 'category assignments are stored in posts.meta in the real database', x.out);
  x = sql("select count(*) from public.posts where meta->'categories' ? 'film-and-anime' or meta->'categories' ? 'ghost-cat';");
  ok(x.out === '0', 'no dangling category ids left in the database after deletion + reconcile', x.out);

  console.log(failures ? `\n${failures} test(s) failed, ${passes} passed` : `\nAll ${passes} blog database + API tests passed (PostgreSQL + PostgREST)`);
  gateway.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
