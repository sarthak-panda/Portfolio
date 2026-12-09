'use strict';
// Exercises the Supabase backend against an in-process mock of PostgREST + Storage.
const http = require('node:http');
const path = require('node:path');
const { createStore } = require('../lib/store');
const { createCategories } = require('../lib/categories');

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log('PASS ', m); } else { fail += 1; console.log('FAIL ', m); } };

const rows = new Map(); const files = new Map(); let down = false; let calls = 0;
const catRows = new Map(); let catTable = false; // false = migration not applied yet
const mock = http.createServer((req, res) => {
  calls += 1;
  const chunks = []; req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks); const u = new URL(req.url, 'http://x');
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
    if (down) return send(503, { message: 'down' });
    if (req.headers.apikey !== 'k' || req.headers.authorization) return send(401, {}); // key 'k' is not a JWT: must be apikey only
    if (u.pathname === '/rest/v1/blog_categories') {
      if (!catTable) return send(404, { code: 'PGRST205', message: "Could not find the table 'public.blog_categories'" });
      const idEq = (u.searchParams.get('id') || '').replace(/^eq\./, '');
      if (req.method === 'POST') { const out = []; for (const r of [].concat(JSON.parse(body))) if (!catRows.has(r.id)) { catRows.set(r.id, r); out.push(r); } return send(201, out); }
      if (req.method === 'PATCH') { if (!catRows.has(idEq)) return send(200, []); catRows.set(idEq, { ...catRows.get(idEq), ...JSON.parse(body) }); return send(200, [catRows.get(idEq)]); }
      if (req.method === 'DELETE') { const r = catRows.get(idEq); catRows.delete(idEq); return send(200, r ? [r] : []); }
      return send(200, [...catRows.values()]);
    }
    if (u.pathname === '/rest/v1/posts') {
      const idEq = (u.searchParams.get('id') || '').replace(/^eq\./, '');
      if (req.method === 'POST') { for (const r of [].concat(JSON.parse(body))) if (!rows.has(r.id)) rows.set(r.id, r); return send(201); }
      if (req.method === 'PATCH') { if (!rows.has(idEq)) return send(200, []); rows.set(idEq, { ...rows.get(idEq), ...JSON.parse(body) }); return send(200, [rows.get(idEq)]); }
      if (req.method === 'DELETE') { const r = rows.get(idEq); rows.delete(idEq); return send(200, r ? [r] : []); }
      let list = [...rows.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (idEq) list = list.filter((r) => r.id === idEq);
      const lim = Number(u.searchParams.get('limit')); if (lim) list = list.slice(0, lim);
      const rg = (req.headers.range || '').match(/^(\d+)-(\d+)$/); if (rg) list = list.slice(+rg[1], +rg[2] + 1);
      const sel = u.searchParams.get('select') || '*';
      if (sel !== '*') list = list.map((r) => Object.fromEntries(sel.split(',').map((k) => [k, r[k]])));
      return send(200, list);
    }
    const put = u.pathname.match(/^\/storage\/v1\/object\/b\/(.+)$/);
    if (put && req.method === 'POST') { files.set(put[1], body); return send(200, {}); }
    if (u.pathname === '/storage/v1/object/list/b') return send(200, [...files.keys()].map((name) => ({ name, created_at: '2020-01-01T00:00:00Z' })));
    if (u.pathname === '/storage/v1/object/b' && req.method === 'DELETE') { for (const n of JSON.parse(body).prefixes) files.delete(n); return send(200, []); }
    return send(404, {});
  });
});

(async () => {
  await new Promise((r) => mock.listen(0, r));
  const store = createStore({ supabaseUrl: `http://127.0.0.1:${mock.address().port}`, supabaseKey: 'k', bucket: 'b', seedFiles: [path.join(__dirname, '..', 'seed', 'blogs.json')] });
  await store.init();
  ok(store.backend === 'supabase' && store.persistent, 'supabase backend selected');
  ok(rows.size === 2, 'empty table is seeded from committed posts');
  let list = await store.summaries();
  ok(list.length === 2 && !('content' in list[0]) && list[0].createdAt >= list[1].createdAt, 'index is summaries only, newest first');

  const post = { id: 'p1', title: 'T', summary: 's', tags: ['a'], readTime: '1 min read', content: 'body', published: true, createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z' };
  await store.create(post);
  ok((await store.summaries())[0].id === 'p1', 'create shows up immediately (cache invalidated)');
  const got = await store.get('p1');
  ok(got.content === 'body' && got.tags[0] === 'a' && got.createdAt === post.createdAt, 'get round-trips every field');
  const before = calls; await store.get('p1'); ok(calls === before, 'repeat reads served from cache');
  await store.update({ ...post, title: 'T2' });
  ok((await store.get('p1')).title === 'T2', 'update works');

  down = true;
  ok((await store.get('p1')).title === 'T2', 'stale post served while backend is down');
  ok((await store.summaries()).length === 3, 'stale index served while backend is down');
  const h = await store.health(); ok(h.ok === false && h.error, 'health reports the outage');
  let threw = false; try { await store.create({ ...post, id: 'p2' }); } catch { threw = true; }
  ok(threw, 'writes fail loudly when backend is down (never silently dropped)');
  down = false;
  ok((await store.health()).ok === true, 'health recovers');

  await store.putImage('abc.png', Buffer.from('x'), 'image/png');
  ok(files.has('abc.png'), 'image uploaded to storage bucket');
  await store.pruneImages(0);
  ok(!files.has('abc.png'), 'unreferenced image pruned');
  ok(await store.importMany([{ ...post, id: 'p9' }, { ...post, id: 'p9' }]) === 2 && rows.has('p9'), 'importMany inserts and tolerates duplicates');
  ok(await store.remove('p1') === true && await store.remove('p1') === false, 'delete works, second delete reports missing');

  // ---- category registry on Supabase ----
  const seedFile = path.join(__dirname, '..', 'seed', 'categories.json');
  let cats = createCategories({ supabaseUrl: `http://127.0.0.1:${mock.address().port}`, supabaseKey: 'k', seedFile });
  await cats.init();
  ok(cats.backend === 'supabase' && !cats.available && (await cats.list()).length === 7, 'missing categories table: starter list served read-only');
  ok(cats.health().available === false && /blog_categories/.test(cats.health().error || ''), 'health explains the missing migration');
  let rejected = null; try { await cats.create({ name: 'X' }); } catch (e) { rejected = e; }
  ok(rejected && rejected.status === 503 && /migration|20261209/.test(rejected.message), 'writes are refused with a clear migration message');

  catTable = true;
  cats = createCategories({ supabaseUrl: `http://127.0.0.1:${mock.address().port}`, supabaseKey: 'k', seedFile });
  await cats.init();
  ok(cats.available && (await cats.list()).length === 0, 'table present: registry comes from the database');
  const c = await cats.create({ name: 'GPUs & CUDA', icon: 'gpu', matchTags: 'CUDA, GPU' });
  ok(c.id === 'gpus-and-cuda' && catRows.get(c.id).match_tags.length === 2 && catRows.get(c.id).sort === 1, 'create maps to snake_case columns');
  ok((await cats.list())[0].name === 'GPUs & CUDA', 'created category is listed immediately');
  ok((await cats.update(c.id, { description: 'Kernels' })).description === 'Kernels', 'update');
  ok(await cats.importMany([{ id: 'hpc', name: 'HPC' }, { id: c.id, name: 'dup' }]) === 1, 'importMany skips existing ids');
  ok(await cats.remove('hpc') === true && await cats.remove('hpc') === false, 'remove');

  mock.close(); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
