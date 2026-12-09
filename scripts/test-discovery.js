#!/usr/bin/env node
'use strict';
// Blog discovery tests: categories, featured posts, combined filters, cursor paging,
// backwards compatibility with old posts and old backups. Boots the server against a
// temp data dir seeded with throwaway fixture posts. Run with: npm test
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sec = require('../lib/security');
const { resolvePostCategories, normalizeCategory, ICONS } = require('../lib/categories');

const PORT = 20000 + Math.floor(Math.random() * 20000);
const BASE = `http://127.0.0.1:${PORT}`;
let failures = 0;
let passes = 0;
const ok = (cond, name, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`); if (cond) passes++; else failures++; };

// Fixture posts written in the pre-category format (no categories / featured fields).
const at = (d) => `2026-${d}T10:00:00.000Z`;
const legacy = [
  { id: 'k1', title: 'Kernel scheduler', summary: 'Gang scheduling with IPIs', tags: ['Linux Kernel', 'C'], content: 'x', readTime: '12 min read', createdAt: at('05-01'), updatedAt: at('05-01') },
  { id: 'k2', title: 'Kernel tracing', summary: 'eBPF probes', tags: ['Linux Kernel'], content: 'x', readTime: '3 min read', createdAt: at('06-01'), updatedAt: at('06-01') },
  { id: 'g1', title: 'Agent evals', summary: 'LLM judge', tags: ['GenAI', 'Python'], content: 'x', readTime: '14 min read', createdAt: at('07-01'), updatedAt: at('07-01') },
  { id: 'n1', title: 'Congestion control', summary: 'TCP Cubic', tags: ['Networking'], content: 'x', readTime: '5 min read', createdAt: at('08-01'), updatedAt: at('08-01') },
  { id: 'm1', title: 'Off topic', summary: 'films', tags: ['Movies'], content: 'x', readTime: '1 min read', createdAt: at('09-01'), updatedAt: at('09-01') },
  // three posts sharing one timestamp: paging must neither skip nor repeat them
  { id: 't-a', title: 'Tie A', summary: 's', tags: ['C'], content: 'x', createdAt: at('04-01'), updatedAt: at('04-01') },
  { id: 't-b', title: 'Tie B', summary: 's', tags: ['C'], content: 'x', createdAt: at('04-01'), updatedAt: at('04-01') },
  { id: 't-c', title: 'Tie C', summary: 's', tags: ['C'], content: 'x', createdAt: at('04-01'), updatedAt: at('04-01') },
  { id: 'd1', title: 'Hidden draft', summary: 'secret', tags: ['GenAI'], content: 'x', published: false, featured: true, featuredOrder: 1, createdAt: at('10-01'), updatedAt: at('10-01') },
];

(async () => {
  // unit checks
  const reg = [{ id: 'kern', matchTags: ['linux kernel'] }, { id: 'ai', matchTags: ['GenAI'] }];
  ok(resolvePostCategories({ tags: ['Linux Kernel'] }, reg).ids.join() === 'kern', 'legacy post is matched to categories by tag (case-insensitive)');
  ok(resolvePostCategories({ tags: ['Linux Kernel'], categories: [] }, reg).ids.length === 0, 'explicit empty categories win over tag matching');
  ok(resolvePostCategories({ tags: [], categories: ['ai', 'gone'] }, reg).ids.join() === 'ai', 'unknown (deleted) category ids are ignored');
  ok(normalizeCategory({ name: '  ' }).error && normalizeCategory({ name: 'X', icon: '<svg>' }).value.icon === '', 'category validation rejects empty names and unknown icons');
  const iconFile = fs.readFileSync(path.join(__dirname, '..', 'public', 'blog-icons.js'), 'utf-8');
  ok(ICONS.every((k) => new RegExp(`\\b${k}: svg\\(`).test(iconFile)), 'every server-side icon key has a client icon');

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-discovery-'));
  fs.writeFileSync(path.join(dataDir, 'blogs.json'), JSON.stringify(legacy));
  const hash = await sec.hashPassword('discovery-pass-123');
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ADMIN_USERNAME: 'sarthak', ADMIN_PASSWORD_HASH: hash, ADMIN_TOTP_SECRET: '', SUPABASE_URL: '', SUPABASE_SERVICE_KEY: '' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const cleanup = () => { proc.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); };
  process.on('exit', cleanup);
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* retry */ } await new Promise((r) => setTimeout(r, 100)); }

  const H = { 'X-Requested-With': 'sp-admin', 'Content-Type': 'application/json' };
  const get = async (u, headers) => (await fetch(BASE + u, { headers })).json();
  const send = (method, u, body, headers = A) => fetch(BASE + u, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let A;

  // ---- public discovery ----
  let d = await get('/api/blog/discover');
  ok(d.total === 8, 'discover counts only published posts', String(d.total));
  ok(d.featuredMode === 'auto' && d.featured.map((p) => p.id).join() === 'm1,n1', 'no curated picks: newest published posts are auto-featured (never the draft)', JSON.stringify(d.featured.map((p) => p.id)));
  const catIds = d.categories.map((c) => c.id);
  ok(catIds.includes('linux-kernel') && !catIds.includes('gpus-cuda'), 'only categories with published posts are listed', catIds.join());
  ok(d.categories.find((c) => c.id === 'linux-kernel').count === 2, 'category counts are exact');
  ok(d.categories.find((c) => c.id === 'c-cpp').count === 4, 'a post can be in several categories', JSON.stringify(d.categories));
  ok(d.tags[0].name === 'C' && d.tags[0].count === 4 && !d.tags.some((t) => t.name === 'GenAI' && t.count > 1), 'tag counts come from published posts only', JSON.stringify(d.tags));
  ok(d.sections.some((s) => s.id === 'deep-dives' && s.posts.length === 2) && !d.sections.some((s) => s.id === 'recently-updated'), 'shelves only appear when enough real posts qualify', JSON.stringify(d.sections.map((s) => [s.id, s.posts.length])));
  ok(!JSON.stringify(d).includes('Hidden draft'), 'drafts never leak through discover');

  // ---- filters ----
  let r = await get('/api/blogs?category=linux-kernel');
  ok(r.total === 2 && r.posts.every((p) => p.categories.includes('linux-kernel')), 'category filter');
  r = await get('/api/blogs?category=linux-kernel&tag=C');
  ok(r.total === 1 && r.posts[0].id === 'k1', 'category + tag filters combine', JSON.stringify(r.posts.map((p) => p.id)));
  r = await get('/api/blogs?category=c-cpp&q=tie');
  ok(r.total === 3, 'category + search combine');
  r = await get('/api/blogs?q=gang%20ipis');
  ok(r.total === 1 && r.posts[0].id === 'k1', 'multi-word search matches all terms across title/summary');
  r = await get('/api/blogs?q=networking');
  ok(r.posts.some((p) => p.id === 'n1'), 'search matches tags');
  r = await get('/api/blogs?q=secret');
  ok(r.total === 0, 'search never returns drafts');
  r = await get('/api/blogs?exclude=m1,g1&limit=50');
  ok(r.total === 6 && !r.posts.some((p) => ['m1', 'g1'].includes(p.id)), 'exclude removes featured posts from Latest');

  // ---- cursor paging (incl. identical timestamps) ----
  const seen = [];
  let cursor = '';
  for (let i = 0; i < 10; i++) {
    r = await get(`/api/blogs?limit=2${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`);
    seen.push(...r.posts.map((p) => p.id));
    if (!r.next) break;
    cursor = r.next;
  }
  ok(seen.length === 8 && new Set(seen).size === 8, 'paging visits every post exactly once, even with equal timestamps', seen.join());
  const page1 = await get('/api/blogs?limit=1&category=c-cpp&tag=C');
  const page2 = await get(`/api/blogs?limit=10&category=c-cpp&tag=C&before=${encodeURIComponent(page1.next)}`);
  ok(page1.total === 4 && page2.posts.length === 3 && !page2.posts.some((p) => p.id === page1.posts[0].id), 'paging stays consistent under combined filters');
  r = await get(`/api/blogs?limit=50&before=${encodeURIComponent(at('06-15'))}`);
  ok(r.posts.length === 5, 'legacy bare-date cursor still works');

  // ---- admin auth required ----
  ok((await fetch(`${BASE}/api/admin/categories`)).status === 401, 'category admin requires auth');
  ok((await send('POST', '/api/admin/categories', { name: 'x' }, H)).status === 401, 'creating a category requires auth');
  ok((await send('PUT', '/api/admin/blogs/k1/featured', { featured: true }, H)).status === 401, 'featuring requires auth');

  const login = await send('POST', '/api/auth/login', { username: 'sarthak', password: 'discovery-pass-123' }, H);
  A = { ...H, Cookie: (login.headers.get('set-cookie') || '').split(';')[0] };
  ok(login.status === 200, 'admin login');
  ok((await send('POST', '/api/admin/categories', { name: 'x' }, { ...A, 'X-Requested-With': '' })).status === 403, 'category writes need the CSRF header');

  // ---- category CRUD ----
  let res = await send('POST', '/api/admin/categories', { name: 'Film & Anime', description: 'Off duty', icon: 'film', matchTags: 'Movies, Anime' });
  const film = (await res.json()).category;
  ok(res.status === 201 && film.id === 'film-and-anime' && film.icon === 'film' && film.matchTags.length === 2, 'create category', JSON.stringify(film));
  res = await send('POST', '/api/admin/categories', { name: 'film & anime' });
  ok(res.status === 409, 'duplicate category names rejected');
  res = await send('POST', '/api/admin/categories', { name: '' });
  ok(res.status === 400, 'empty category name rejected');
  d = await get('/api/blog/discover');
  ok(d.categories.some((c) => c.id === 'film-and-anime' && c.count === 1), 'new category picks up matching legacy posts immediately');
  res = await send('PUT', '/api/admin/categories/film-and-anime', { name: 'Film', description: 'Movies' });
  ok(res.status === 200 && (await res.json()).category.name === 'Film', 'edit category');
  ok((await send('PUT', '/api/admin/categories/nope', { name: 'Y' })).status === 404, 'editing a missing category 404s');
  const admList = await get('/api/admin/categories', { Cookie: A.Cookie });
  ok(admList.available && admList.categories.find((c) => c.id === 'film-and-anime').published === 1, 'admin list includes empty categories and per-category counts');
  ok(admList.categories.some((c) => c.id === 'gpus-cuda' && c.published === 0), 'empty categories stay manageable in the admin');

  // ---- assigning categories through the existing post API ----
  res = await send('PUT', '/api/blogs/n1', { title: 'Congestion control', content: 'x', categories: ['networking', 'film-and-anime', 'does-not-exist', '<bad>'] });
  let post = (await res.json()).post;
  ok(res.status === 200 && post.categories.join() === 'networking,film-and-anime', 'post categories are saved and filtered to known ids', JSON.stringify(post.categories));
  res = await send('PUT', '/api/blogs/n1', { title: 'Congestion control v2', content: 'x' });
  post = (await res.json()).post;
  ok(post.categories.join() === 'networking,film-and-anime', 'saving without categories keeps the existing ones (older clients)');
  r = await get('/api/blogs?category=film-and-anime');
  ok(r.total === 2, 'explicit + tag-matched posts both appear in a category');
  let one = await get('/api/blogs/k1');
  ok(one.post.categoryNames && one.post.categoryNames['linux-kernel'] === 'Linux Kernel' && one.post.categoriesAuto === undefined, 'public post carries category names, not admin-only flags');
  one = await get('/api/blogs/k1', { Cookie: A.Cookie });
  ok(one.post.categoriesAuto === true, 'admin sees that a post\'s categories were derived from tags');

  // ---- featured ----
  res = await send('PUT', '/api/admin/blogs/k2/featured', { featured: true, featuredOrder: 2 });
  ok(res.status === 200, 'mark featured');
  await send('PUT', '/api/admin/blogs/g1/featured', { featured: true, featuredOrder: 1 });
  d = await get('/api/blog/discover');
  ok(d.featuredMode === 'curated' && d.featured.map((p) => p.id).join() === 'g1,k2', 'curated featured posts in admin order; drafts excluded', JSON.stringify(d.featured.map((p) => p.id)));
  res = await send('PUT', '/api/admin/featured/order', { ids: ['k2', 'g1'] });
  d = await get('/api/blog/discover');
  ok(res.status === 200 && d.featured.map((p) => p.id).join() === 'k2,g1', 'reordering featured posts');
  await send('PUT', '/api/admin/blogs/k2/featured', { featured: false });
  await send('PUT', '/api/admin/blogs/g1/featured', { featured: false });
  d = await get('/api/blog/discover');
  ok(d.featuredMode === 'auto', 'unfeaturing everything falls back to automatic picks');
  ok((await send('PUT', '/api/admin/blogs/missing/featured', { featured: true })).status === 404, 'featuring a missing post 404s');
  res = await send('POST', '/api/blogs', { title: 'Brand new', content: 'Fresh', categories: ['hpc'], featured: true });
  const fresh = (await res.json()).post;
  d = await get('/api/blog/discover');
  ok(fresh.featured === true && d.featured[0].id === fresh.id && d.categories.some((c) => c.id === 'hpc'), 'new post can be created featured and categorised; Latest/featured update immediately');
  await send('DELETE', `/api/blogs/${fresh.id}`);

  // ---- delete category ----
  res = await send('DELETE', '/api/admin/categories/film-and-anime');
  ok(res.status === 200, 'delete category');
  r = await get('/api/blogs?category=film-and-anime');
  ok(r.total === 0, 'deleted category no longer matches anything');
  one = await get('/api/blogs/n1');
  ok(one.post.categories.join() === 'networking', 'posts referencing a deleted category keep working');

  // ---- backups: new format round-trips, old format still imports ----
  const backup = await get('/api/admin/export', { Cookie: A.Cookie });
  ok(backup.version === 3 && Array.isArray(backup.categories) && backup.categories.some((c) => c.id === 'linux-kernel'), 'export includes the category registry');
  await send('POST', '/api/admin/categories', { name: 'Temp' });
  await send('DELETE', '/api/admin/categories/systems');
  res = await send('POST', '/api/admin/import', backup);
  const imp = await res.json();
  ok(res.status === 200 && imp.categoriesAdded === 1, 'import restores missing categories without touching existing ones', JSON.stringify(imp));
  const oldBackup = [{ id: 'old-one', title: 'From 2025', content: 'Body', tags: ['HPC'], createdAt: '2025-01-01T00:00:00Z' }];
  res = await send('POST', '/api/admin/import', oldBackup);
  ok(res.status === 200 && (await res.json()).added === 1, 'old post-only backup still imports');
  r = await get('/api/blogs?category=hpc');
  ok(r.posts.some((p) => p.id === 'old-one'), 'imported legacy post is categorised by its tags');
  res = await send('POST', '/api/admin/import', { version: 2, posts: [{ id: 'v2-post', title: 'v2', content: 'b', featured: true, categories: ['hpc'] }], images: {} });
  one = await get('/api/blogs/v2-post');
  ok(res.status === 200 && one.post.featured === true && one.post.categories.join() === 'hpc', 'imported posts keep featured + categories');

  // ---- pages ----
  res = await fetch(`${BASE}/blog`);
  const html = await res.text();
  const bootJson = JSON.parse(html.match(/<script type="application\/json" id="blog-boot">([\s\S]*?)<\/script>/)[1]);
  ok(res.status === 200 && bootJson.discover && bootJson.latest && !html.includes('Hidden draft'), '/blog embeds discover + latest boot data without drafts');
  ok(bootJson.latest.posts.every((p) => !bootJson.discover.featured.some((f) => f.id === p.id)), 'boot Latest excludes the featured posts (no duplicates)');
  res = await fetch(`${BASE}/blog?category=hpc&tag=C`);
  ok(res.status === 200, '/blog with filter query params serves');
  res = await fetch(`${BASE}/blog/k1`);
  ok(res.status === 200 && (await res.text()).includes('"categoryNames"'), 'existing article URLs still work');
  const health = await get('/health');
  ok(health.categories && health.categories.ok === true, 'health reports category storage');

  console.log(failures ? `\n${failures} discovery test(s) failed, ${passes} passed` : `\nAll ${passes} discovery tests passed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
