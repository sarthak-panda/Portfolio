#!/usr/bin/env node
'use strict';
// Blog discovery tests (categories, featured posts, combined filters + paging, drafts, backups,
// category clean-up, ordering reliability). The same API suite runs twice: on the file backend
// and on the Supabase backend (against an in-process PostgREST mock with fault injection).
// The real-database run lives in scripts/test-blog-db.js (npm run test:db). Run with: npm test
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sec = require('../lib/security');
const { resolvePostCategories, normalizeCategory, ICONS } = require('../lib/categories');
const { createMockPostgrest } = require('./lib/mock-postgrest');
const { POSTS } = require('./discovery/fixtures');
const suite = require('./discovery/suite');

const ROOT = path.join(__dirname, '..');
let failures = 0;
let passes = 0;
const ok = (cond, name) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); if (cond) passes++; else failures++; };

async function boot(extraEnv) {
  const PORT = 20000 + Math.floor(Math.random() * 20000);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-discovery-'));
  fs.writeFileSync(path.join(dataDir, 'blogs.json'), JSON.stringify(POSTS));
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: 'test',
      ADMIN_USERNAME: 'sarthak', ADMIN_PASSWORD_HASH: await sec.hashPassword('discovery-pass-123'), ADMIN_TOTP_SECRET: '',
      SUPABASE_URL: '', SUPABASE_SERVICE_KEY: '', ...extraEnv,
    },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  const BASE = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* retry */ } await new Promise((r) => setTimeout(r, 100)); }
  return { BASE, stop: () => { proc.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

(async () => {
  /* ---------- unit checks ---------- */
  const reg = [{ id: 'kern', matchTags: ['linux kernel'] }, { id: 'ai', matchTags: ['GenAI'] }];
  ok(resolvePostCategories({ tags: ['Linux Kernel'] }, reg).ids.join() === 'kern', 'legacy post is matched to categories by tag (case-insensitive)');
  ok(resolvePostCategories({ tags: ['Linux Kernel'], categories: [] }, reg).ids.length === 0, 'explicit empty categories win over tag matching');
  ok(resolvePostCategories({ tags: [], categories: ['ai', 'gone'] }, reg).ids.join() === 'ai', 'unknown (deleted) category ids are ignored');
  ok(normalizeCategory({ name: '  ' }).error && normalizeCategory({ name: 'X', icon: '<svg>' }).value.icon === '', 'category validation rejects empty names and unknown icons');
  const iconFile = fs.readFileSync(path.join(ROOT, 'public', 'blog-icons.js'), 'utf-8');
  ok(ICONS.every((k) => new RegExp(`\\b${k}: svg\\(`).test(iconFile)), 'every server-side icon key has a client icon');
  const migration = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261209000000_blog_categories.sql'), 'utf-8');
  const starter = JSON.parse(fs.readFileSync(path.join(ROOT, 'seed', 'categories.json'), 'utf-8'));
  ok(starter.every((c) => migration.includes(`('${c.id}',`) && migration.includes(`'${c.name}'`)), 'migration seeds the same starter categories as seed/categories.json');

  /* ---------- file backend ---------- */
  let app = await boot({});
  let out = await suite({ BASE: app.BASE, adminUser: 'sarthak', adminPass: 'discovery-pass-123', label: '[file] ' });
  failures += out.failures; passes += out.passes;
  app.stop();

  /* ---------- Supabase backend (mock PostgREST with fault injection) ---------- */
  const mock = await createMockPostgrest({ key: 'k' });
  mock.seedCategories(starter); // what the migration inserts
  app = await boot({ SUPABASE_URL: mock.url, SUPABASE_SERVICE_KEY: 'k' });
  out = await suite({ BASE: app.BASE, adminUser: 'sarthak', adminPass: 'discovery-pass-123', label: '[supabase-mock] ', faults: mock.faults });
  failures += out.failures; passes += out.passes;
  ok(mock.state.posts.get('n1').meta.categories.join() === 'networking', '[supabase-mock] category assignments are persisted in posts.meta');
  app.stop();
  mock.close();

  console.log(failures ? `\n${failures} discovery test(s) failed, ${passes} passed` : `\nAll ${passes} discovery tests passed (file + Supabase backends)`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
