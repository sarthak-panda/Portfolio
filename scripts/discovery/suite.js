'use strict';
/**
 * Blog discovery API suite, run against every storage backend:
 *   scripts/test-discovery.js  -> file backend + mock PostgREST (npm test)
 *   scripts/test-blog-db.js    -> real PostgreSQL + PostgREST with the migrations applied (npm run test:db)
 * The server must have been started with scripts/discovery/fixtures.js as its posts and the
 * starter categories (seed/categories.json, or the migration's rows) as its registry.
 */
const fs = require('node:fs');
const path = require('node:path');
const { resolvePostCategories } = require('../../lib/categories');
const { POSTS, DRAFT_MARKERS } = require('./fixtures');

const STARTER = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'seed', 'categories.json'), 'utf-8'));
const byNewest = (a, b) => (new Date(b.createdAt) - new Date(a.createdAt)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

module.exports = async function suite({ BASE, adminUser, adminPass, label = '', faults = null }) {
  let failures = 0;
  let passes = 0;
  const ok = (cond, name, extra = '') => {
    if (cond) passes += 1; else failures += 1;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${name}${cond ? '' : `  ${String(extra).slice(0, 500)}`}`);
  };
  const H = { 'X-Requested-With': 'sp-admin', 'Content-Type': 'application/json' };
  let A = H;
  let res;
  let body;
  const get = async (u, headers) => (await fetch(BASE + u, { headers })).json();
  const send = (method, u, body, headers = A) => fetch(BASE + u, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const noDrafts = (text) => DRAFT_MARKERS.filter((m) => text.includes(m));

  /* ------------------------------------------------------------------ expected results (local model) */
  const registry = STARTER.map((c) => ({ id: c.id, name: c.name, matchTags: c.matchTags }));
  const published = POSTS.filter((p) => p.published !== false).sort(byNewest);
  const cats = (p) => resolvePostCategories(p, registry).ids;
  function expected({ q = '', category = '', tag = '' }) {
    const names = new Map(registry.map((c) => [c.id, c.name]));
    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return published.filter((p) => (!tag || p.tags.includes(tag))
      && (!category || cats(p).includes(category))
      && terms.every((t) => `${p.title} ${p.summary} ${p.tags.join(' ')} ${cats(p).map((id) => names.get(id)).join(' ')}`.toLowerCase().includes(t)))
      .map((p) => p.id);
  }
  async function pageAll(params, limit) {
    const ids = [];
    let cursor = '';
    let total = null;
    for (let i = 0; i < 40; i += 1) {
      const sp = new URLSearchParams({ ...params, limit: String(limit) });
      if (cursor) sp.set('before', cursor);
      const r = await get(`/api/blogs?${sp}`);
      if (total === null) total = r.total;
      ids.push(...r.posts.map((p) => p.id));
      if (!r.next) break;
      cursor = r.next;
    }
    return { ids, total };
  }

  /* ------------------------------------------------------------------ combined filters x pagination */
  let mismatches = [];
  let combos = 0;
  for (const q of ['', 'kernel', 'tie', 'c', 'gang ipis', 'secret', 'zzz']) {
    for (const category of ['', 'linux-kernel', 'c-cpp', 'hpc', 'systems', 'gpus-cuda', 'ai-genai']) {
      for (const tag of ['', 'C', 'Linux Kernel', 'DraftOnly']) {
        const want = expected({ q, category, tag });
        const params = Object.fromEntries(Object.entries({ q, category, tag }).filter(([, v]) => v));
        for (const limit of [1, 3, 50]) {
          combos += 1;
          const got = await pageAll(params, limit);
          if (got.ids.join() !== want.join() || got.total !== want.length) mismatches.push({ params, limit, got: got.ids.join(), want: want.join() });
        }
      }
    }
  }
  ok(!mismatches.length, `search x category x tag x page size: ${combos} combinations page to exactly the expected posts, in order, without gaps or repeats`, JSON.stringify(mismatches.slice(0, 3)));
  const tie = await pageAll({ tag: 'C' }, 1);
  ok(tie.ids.filter((id) => id.startsWith('t-')).join() === 't-a,t-b,t-c', 'posts sharing a timestamp page deterministically one at a time');
  let r = await get(`/api/blogs?limit=50&before=${encodeURIComponent('2026-06-15T00:00:00.000Z')}`);
  ok(r.posts.map((p) => p.id).join() === published.filter((p) => p.createdAt < '2026-06-15').map((p) => p.id).join(), 'legacy bare-date cursor still works');

  /* ------------------------------------------------------------------ categories resolve the same on every backend */
  let d = await get('/api/blog/discover');
  const wantCounts = Object.fromEntries(registry.map((c) => [c.id, published.filter((p) => cats(p).includes(c.id)).length]).filter(([, n]) => n));
  const gotCounts = Object.fromEntries(d.categories.map((c) => [c.id, c.count]));
  ok(JSON.stringify(gotCounts) === JSON.stringify(wantCounts), 'category counts match (legacy tag matching + explicit + explicit-empty)', `${JSON.stringify(gotCounts)} vs ${JSON.stringify(wantCounts)}`);
  ok(!d.categories.some((c) => c.id === 'gpus-cuda'), 'a category whose only post is a draft is hidden');
  ok(d.total === published.length && d.featuredMode === 'auto', 'featured drafts alone do not switch the page to curated mode');
  ok(d.sections.some((s) => s.id === 'deep-dives' && s.posts.map((p) => p.id).join() === 'g1,k1'), 'Deep dives shelf built from real posts only');

  /* ------------------------------------------------------------------ drafts never leak */
  const pub = [
    '/api/blog/discover', '/api/blogs', '/api/blogs?limit=50', '/api/blogs?q=secret', '/api/blogs?q=draft', '/api/blogs?tag=DraftOnly',
    '/api/blogs?category=gpus-cuda', '/api/blogs?category=networking', '/api/blogs?q=unreleased', '/blog', '/blog?category=gpus-cuda',
  ];
  let leaks = [];
  for (const u of pub) { const t = await (await fetch(BASE + u)).text(); const hit = noDrafts(t); if (hit.length) leaks.push(`${u}: ${hit.join(',')}`); }
  ok(!leaks.length, 'no public listing, search, filter, discover payload or page contains a draft', leaks.join(' | '));
  ok((await fetch(`${BASE}/api/blogs/d1`)).status === 404 && (await fetch(`${BASE}/blog/d1`)).status === 404, 'draft post URL and API 404 publicly');
  ok(!d.tags.some((t) => t.name === 'DraftOnly') && d.tags.find((t) => t.name === 'Networking').count === 1, 'tag counts ignore drafts');

  /* ------------------------------------------------------------------ admin: auth + CSRF */
  ok((await fetch(`${BASE}/api/admin/categories`)).status === 401, 'category admin requires auth');
  ok((await send('POST', '/api/admin/categories', { name: 'x' }, H)).status === 401, 'creating a category requires auth');
  ok((await send('PUT', '/api/admin/featured/order', { ids: ['k1'] }, H)).status === 401, 'featured ordering requires auth');
  const login = await send('POST', '/api/auth/login', { username: adminUser, password: adminPass }, H);
  A = { ...H, Cookie: (login.headers.get('set-cookie') || '').split(';')[0] };
  ok(login.status === 200, 'admin login');
  ok((await send('POST', '/api/admin/categories', { name: 'x' }, { ...A, 'X-Requested-With': '' })).status === 403, 'category writes need the CSRF header');
  const adminGet = (u) => get(u, { Cookie: A.Cookie });

  /* ------------------------------------------------------------------ featured drafts */
  let adminPosts = (await adminGet('/api/admin/blogs')).posts;
  ok(adminPosts.find((p) => p.id === 'd1').featured === true, 'a draft can be featured in advance (visible to the admin)');
  await send('PUT', '/api/admin/blogs/k2/featured', { featured: true });
  await send('PUT', '/api/admin/blogs/g1/featured', { featured: true });
  adminPosts = (await adminGet('/api/admin/blogs')).posts;
  const ord = (id) => adminPosts.find((p) => p.id === id).featuredOrder;
  ok(ord('k2') === 4 && ord('g1') === 5, 'new picks are appended after existing ones, drafts included', `${ord('k2')} ${ord('g1')}`);
  res = await send('PUT', '/api/admin/featured/order', { ids: ['g1', 'd1', 'k2', 'd2'] });
  body = await res.json();
  d = await get('/api/blog/discover');
  ok(res.status === 200 && body.atomic === true, 'reordering is applied as one atomic operation', JSON.stringify(body));
  ok(d.featuredMode === 'curated' && d.featured.map((p) => p.id).join() === 'g1,k2', 'public carousel: published picks in admin order, drafts skipped', d.featured.map((p) => p.id).join());
  ok(!noDrafts(JSON.stringify(d)).length, 'curated discover payload still has no drafts');
  r = await get(`/api/blogs?limit=50&exclude=${d.featured.map((p) => p.id).join(',')}`);
  ok(r.total === published.length - 2, 'Latest excludes exactly the featured posts');
  // publishing a scheduled draft drops it into its reserved slot
  res = await send('PUT', '/api/blogs/d1', { title: 'Hidden draft', content: 'Now live', published: true });
  d = await get('/api/blog/discover');
  ok(res.status === 200 && d.featured.map((p) => p.id).join() === 'g1,d1,k2', 'publishing a featured draft places it at its scheduled position', d.featured.map((p) => p.id).join());
  res = await send('PUT', '/api/blogs/d1', { title: 'Hidden draft', content: 'Back to draft', published: false });
  d = await get('/api/blog/discover');
  ok(d.featured.map((p) => p.id).join() === 'g1,k2', 'unpublishing removes it from the carousel again');
  // carousel limit counts published posts only
  const many = ['n1', 'm1', 't-a', 't-b', 't-c', 'e1'];
  for (const id of many) await send('PUT', `/api/admin/blogs/${id}/featured`, { featured: true });
  d = await get('/api/blog/discover');
  ok(d.featured.length === 6 && d.featured.every((p) => p.published !== false) && d.featured[0].id === 'g1', 'carousel caps at 6 published posts; drafts do not use up slots');
  for (const id of many) await send('PUT', `/api/admin/blogs/${id}/featured`, { featured: false });

  /* ------------------------------------------------------------------ ordering reliability */
  res = await send('PUT', '/api/admin/featured/order', { ids: ['k2', 'g1'] });
  ok(res.status === 409, 'a stale ordering list (missing featured posts / changed meanwhile) is rejected, not half-applied', res.status);
  res = await send('PUT', '/api/admin/featured/order', { ids: ['k2', 'g1', 'd1', 'd2', 'zzz'] });
  ok(res.status === 409, 'ids that are not featured are rejected');
  const full = ['k2', 'd2', 'g1', 'd1'];
  res = await send('PUT', '/api/admin/featured/order', { ids: full });
  body = await res.json();
  res = await send('PUT', '/api/admin/featured/order', { ids: full });
  const again = await res.json();
  ok(body.updated > 0 && again.updated === 0, 'repeating an ordering request is a no-op (safe to retry)', JSON.stringify([body, again]));
  if (faults) {
    // storage without the SQL function, failing midway: the client is told precisely, and a retry converges
    faults.rpc = false;
    faults.failPatches = 0;
    res = await send('PUT', '/api/admin/featured/order', { ids: ['g1', 'k2', 'd1', 'd2'] });
    body = await res.json();
    ok(res.status === 503 && body.partial === true && body.failed.length > 0, 'interrupted ordering returns 503 + the posts that failed', JSON.stringify(body));
    d = await get('/api/blog/discover');
    ok(d.featured.length === 2 && d.featured.every((p) => ['g1', 'k2'].includes(p.id)), 'public carousel stays valid while ordering is partially applied');
    faults.failPatches = null;
    res = await send('PUT', '/api/admin/featured/order', { ids: ['g1', 'k2', 'd1', 'd2'] });
    body = await res.json();
    d = await get('/api/blog/discover');
    ok(res.status === 200 && body.atomic === false && d.featured.map((p) => p.id).join() === 'g1,k2', 'retrying after recovery converges on the requested order', JSON.stringify(body));
    adminPosts = (await adminGet('/api/admin/blogs')).posts;
    ok(['g1', 'k2', 'd1', 'd2'].every((id, i) => ord(id) === i + 1), 'every featured post (drafts too) ends at its requested position');
    faults.rpc = true;
    faults.failRpc = true;
    res = await send('PUT', '/api/admin/featured/order', { ids: ['d2', 'd1', 'k2', 'g1'] });
    adminPosts = (await adminGet('/api/admin/blogs')).posts;
    ok(res.status === 503 && ord('g1') === 1 && ord('d2') === 4, 'a failed atomic reorder leaves the previous order fully intact');
    faults.failRpc = false;
  }
  for (const id of ['k2', 'g1']) await send('PUT', `/api/admin/blogs/${id}/featured`, { featured: false });

  /* ------------------------------------------------------------------ category CRUD + assignment */
  res = await send('POST', '/api/admin/categories', { name: 'Film & Anime', description: 'Off duty', icon: 'film', matchTags: 'Movies, Anime' });
  const film = (await res.json()).category;
  ok(res.status === 201 && film.id === 'film-and-anime' && film.icon === 'film', 'create category', JSON.stringify(film));
  ok((await send('POST', '/api/admin/categories', { name: 'film & anime' })).status === 409, 'duplicate category names rejected');
  ok((await send('POST', '/api/admin/categories', { name: '' })).status === 400, 'empty category name rejected');
  d = await get('/api/blog/discover');
  ok(d.categories.some((c) => c.id === 'film-and-anime' && c.count === 1), 'new category picks up matching legacy posts immediately');
  res = await send('PUT', '/api/admin/categories/film-and-anime', { name: 'Film', description: 'Movies' });
  ok(res.status === 200 && (await res.json()).category.name === 'Film', 'edit category');
  ok((await send('PUT', '/api/admin/categories/nope', { name: 'Y' })).status === 404, 'editing a missing category 404s');

  res = await send('PUT', '/api/blogs/n1', { title: 'Congestion control', content: 'Body of n1', categories: ['networking', 'film-and-anime', 'does-not-exist', '<bad>'] });
  let post = (await res.json()).post;
  ok(res.status === 200 && post.categories.join() === 'networking,film-and-anime', 'post categories are saved and filtered to known ids', JSON.stringify(post.categories));
  res = await send('PUT', '/api/blogs/n1', { title: 'Congestion control', content: 'Body of n1 v2' });
  post = (await res.json()).post;
  ok(post.categories.join() === 'networking,film-and-anime', 'saving without categories keeps the existing ones (older clients)');
  let one = await get('/api/blogs/k1');
  ok(one.post.categoryNames && one.post.categoryNames['linux-kernel'] === 'Linux Kernel' && one.post.categoriesAuto === undefined, 'public post carries category names, not admin-only flags');
  one = await adminGet('/api/blogs/k1');
  ok(one.post.categoriesAuto === true, 'admin sees that a post\'s categories were derived from tags');
  const hpcBefore = (await get('/api/blog/discover')).categories.find((c) => c.id === 'hpc').count;
  res = await send('POST', '/api/blogs', { title: 'Brand new', content: 'Fresh', categories: ['hpc'], featured: true });
  const fresh = (await res.json()).post;
  d = await get('/api/blog/discover');
  ok(fresh.featured === true && d.featured[0].id === fresh.id && d.categories.find((c) => c.id === 'hpc').count === hpcBefore + 1, 'a new post can be created featured + categorised; discovery updates immediately');
  await send('DELETE', `/api/blogs/${fresh.id}`);

  /* ------------------------------------------------------------------ category deletion cleans up associations */
  await send('PUT', '/api/blogs/k2', { title: 'Kernel tracing', content: 'Body of k2', categories: ['film-and-anime'] });
  const before = await adminGet('/api/blogs/n1');
  res = await send('DELETE', '/api/admin/categories/film-and-anime');
  body = await res.json();
  ok(res.status === 200 && body.postsUpdated === 2 && !body.cleanupPending, 'deleting a category removes it from the posts that listed it', JSON.stringify(body));
  const after = await adminGet('/api/blogs/n1');
  ok(after.post.categories.join() === 'networking', 'other categories on the post are kept');
  ok(after.post.content === before.post.content && after.post.tags.join() === before.post.tags.join() && after.post.updatedAt === before.post.updatedAt && after.post.title === before.post.title, 'content, tags, title and updatedAt are untouched by the cleanup');
  one = await adminGet('/api/blogs/k2');
  ok(Array.isArray(one.post.categories) && one.post.categories.length === 0 && one.post.categoriesAuto === false, 'a post whose only category was deleted becomes explicitly uncategorised (no surprise re-matching by tag)');
  one = await adminGet('/api/blogs/k1');
  ok(one.post.categoriesAuto === true, 'legacy posts are not rewritten by a deletion');
  let adm = await adminGet('/api/admin/categories');
  ok(adm.orphans.posts === 0, 'no dangling category ids remain');
  ok((await send('DELETE', '/api/admin/categories/film-and-anime')).status === 404, 'deleting twice 404s');

  // orphans that arrive another way (old backup, interrupted cleanup) are reported and can be cleaned up explicitly
  await send('POST', '/api/admin/import', [{ id: 'orphan-post', title: 'Orphaned', content: 'Body', tags: ['T'], categories: ['ghost-cat', 'hpc'], createdAt: '2025-02-02T00:00:00Z' }]);
  adm = await adminGet('/api/admin/categories');
  ok(adm.orphans.posts === 1 && adm.orphans.ids.join() === 'ghost-cat', 'admin reports posts that reference missing categories', JSON.stringify(adm.orphans));
  ok((await get('/api/blogs/orphan-post')).post.categories.join() === 'hpc', 'orphaned ids are already invisible publicly');
  if (faults) {
    await send('POST', '/api/admin/categories', { name: 'Temp Cat' });
    await send('PUT', '/api/blogs/k1', { title: 'Kernel scheduler', content: 'Body of k1', categories: ['temp-cat', 'linux-kernel'] });
    faults.rpc = false; faults.failPatches = 0;
    res = await send('DELETE', '/api/admin/categories/temp-cat');
    body = await res.json();
    ok(res.status === 200 && body.cleanupPending === true, 'if cleanup is interrupted the category is still deleted and the leftover is flagged', JSON.stringify(body));
    adm = await adminGet('/api/admin/categories');
    ok(adm.orphans.ids.includes('temp-cat'), 'interrupted cleanup shows up as orphans');
    faults.failPatches = null; faults.rpc = true;
  }
  res = await send('POST', '/api/admin/categories/reconcile');
  body = await res.json();
  adm = await adminGet('/api/admin/categories');
  ok(res.status === 200 && adm.orphans.posts === 0 && (await adminGet('/api/blogs/orphan-post')).post.categories.join() === 'hpc', 'reconcile removes every dangling id and keeps valid ones', JSON.stringify(body));
  if (faults) ok((await adminGet('/api/blogs/k1')).post.categories.join() === 'linux-kernel', 'reconcile finishes an interrupted deletion');

  /* ------------------------------------------------------------------ backups */
  const backup = await adminGet('/api/admin/export');
  ok(backup.version === 3 && Array.isArray(backup.categories) && backup.categories.some((c) => c.id === 'linux-kernel'), 'export includes the category registry');
  await send('DELETE', '/api/admin/categories/systems');
  res = await send('POST', '/api/admin/import', backup);
  body = await res.json();
  adm = await adminGet('/api/admin/categories');
  ok(res.status === 200 && body.categoriesAdded === 1 && body.added === 0 && adm.categories.some((c) => c.id === 'systems') && adm.categories.length === backup.categories.length, 'v3 import restores a missing category without touching the others (and re-adds no posts)', JSON.stringify(body));
  const repoSeed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'seed', 'blogs.json'), 'utf-8'));
  res = await send('POST', '/api/admin/import', repoSeed);
  body = await res.json();
  ok(res.status === 200 && body.added === repoSeed.length, 'the repository\'s own post-only blogs.json (oldest backup format) imports', JSON.stringify(body));
  r = await get('/api/blogs?category=linux-kernel');
  ok(r.posts.some((p) => p.id === 'gang-scheduler-notes'), 'posts from an old backup are categorised by their tags');
  res = await send('POST', '/api/admin/import', { version: 2, exportedAt: '2026-11-01T00:00:00Z', posts: [{ id: 'v2-post', title: 'v2', content: 'b', tags: ['HPC'], createdAt: '2026-01-01T00:00:00Z' }], images: {} });
  ok(res.status === 200 && (await res.json()).added === 1, 'v2 backup (posts + images, no categories) imports');
  res = await send('POST', '/api/admin/import', { version: 3, posts: [{ id: 'v3-post', title: 'v3', content: 'b', featured: true, featuredOrder: 7, categories: ['hpc'], published: false }], categories: [], images: {} });
  one = await adminGet('/api/blogs/v3-post');
  ok(res.status === 200 && one.post.featured === true && one.post.featuredOrder === 7 && one.post.categories.join() === 'hpc' && one.post.published === false, 'imported posts keep featured, order, categories and draft status');
  ok((await fetch(`${BASE}/api/blogs/v3-post`)).status === 404, 'an imported featured draft stays private');

  /* ------------------------------------------------------------------ pages */
  res = await fetch(`${BASE}/blog`);
  const html = await res.text();
  const boot = JSON.parse(html.match(/<script type="application\/json" id="blog-boot">([\s\S]*?)<\/script>/)[1]);
  ok(res.status === 200 && boot.discover && boot.latest && !noDrafts(html).length, '/blog embeds discover + latest boot data without drafts');
  ok(boot.latest.posts.every((p) => !boot.discover.featured.some((f) => f.id === p.id)), 'boot Latest excludes the featured posts (no duplicates)');
  ok((await fetch(`${BASE}/blog/k1`)).status === 200, 'existing article URLs still work');
  const health = await get('/health');
  ok(health.categories && health.categories.ok === true && health.categories.available === true, 'health reports category storage');

  return { failures, passes };
};
