'use strict';
// Exercises the Supabase backend (posts + category registry) against an in-process mock of PostgREST + Storage,
// and the batch operations (featured order, category cleanup) on both backends, including interrupted writes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../lib/store');
const { createCategories } = require('../lib/categories');
const { createMockPostgrest } = require('./lib/mock-postgrest');

let pass = 0; let fail = 0;
const ok = (c, m, extra = '') => { if (c) { pass += 1; console.log('PASS ', m); } else { fail += 1; console.log('FAIL ', m, extra); } };
const SEED = path.join(__dirname, '..', 'seed', 'blogs.json');
const CAT_SEED = path.join(__dirname, '..', 'seed', 'categories.json');

const fx = (id, extra = {}) => ({ id, title: id, summary: 's', tags: ['a'], readTime: '1 min read', content: `body of ${id}`, published: true, createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z', ...extra });

(async () => {
  const mock = await createMockPostgrest({ key: 'k' });
  const rows = mock.state.posts;
  const store = createStore({ supabaseUrl: mock.url, supabaseKey: 'k', bucket: 'b', seedFiles: [SEED] });
  await store.init();
  ok(store.backend === 'supabase' && store.persistent, 'supabase backend selected');
  ok(rows.size === 2, 'empty table is seeded from committed posts');
  let list = await store.summaries();
  ok(list.length === 2 && !('content' in list[0]) && list[0].createdAt >= list[1].createdAt, 'index is summaries only, newest first');

  const post = fx('p1', { title: 'T' });
  await store.create(post);
  ok((await store.summaries())[0].id === 'p1', 'create shows up immediately (cache invalidated)');
  const got = await store.get('p1');
  ok(got.content === 'body of p1' && got.tags[0] === 'a' && got.createdAt === post.createdAt, 'get round-trips every field');
  const before = mock.state.calls; await store.get('p1'); ok(mock.state.calls === before, 'repeat reads served from cache');
  await store.update({ ...post, title: 'T2' });
  ok((await store.get('p1')).title === 'T2', 'update works');

  mock.faults.down = true;
  ok((await store.get('p1')).title === 'T2', 'stale post served while backend is down');
  ok((await store.summaries()).length === 3, 'stale index served while backend is down');
  const h = await store.health(); ok(h.ok === false && h.error, 'health reports the outage');
  let threw = false; try { await store.create({ ...post, id: 'p2' }); } catch { threw = true; }
  ok(threw, 'writes fail loudly when backend is down (never silently dropped)');
  mock.faults.down = false;
  ok((await store.health()).ok === true, 'health recovers');

  await store.putImage('abc.png', Buffer.from('x'), 'image/png');
  ok(mock.state.files.has('abc.png'), 'image uploaded to storage bucket');
  await store.pruneImages(0);
  ok(!mock.state.files.has('abc.png'), 'unreferenced image pruned');
  ok(await store.importMany([{ ...post, id: 'p9' }, { ...post, id: 'p9' }]) === 1 && rows.has('p9') && await store.importMany([{ ...post, id: 'p9' }]) === 0, 'importMany inserts, tolerates duplicates and reports only what it added');
  ok(await store.remove('p1') === true && await store.remove('p1') === false, 'delete works, second delete reports missing');

  // ---- categories + featured live in meta (no schema change) ----
  await store.create(fx('c1', { categories: ['hpc', 'systems'], featured: true, featuredOrder: 2 }));
  ok(rows.get('c1').meta.categories.join() === 'hpc,systems' && rows.get('c1').meta.featured === true, 'categories / featured are stored in posts.meta');
  const c1 = await store.get('c1');
  ok(c1.categories.join() === 'hpc,systems' && c1.featuredOrder === 2, 'categories / featured round-trip through the Supabase backend');

  // ---- featured order: atomic RPC ----
  for (const id of ['f1', 'f2', 'f3']) await store.create(fx(id, { featured: true, featuredOrder: null }));
  await store.create(fx('nf', { featured: false }));
  let rpcBefore = mock.state.rpcCalls; let patchesBefore = mock.state.patches;
  let r = await store.setFeaturedOrder(['f3', 'f1', 'f2', 'nf']);
  ok(r.atomic && r.updated === 3 && mock.state.rpcCalls === rpcBefore + 1 && mock.state.patches === patchesBefore, 'featured order is one atomic RPC call');
  ok(rows.get('f3').meta.featuredOrder === 1 && rows.get('f2').meta.featuredOrder === 3 && rows.get('nf').meta.featuredOrder === undefined, 'RPC sets positions and ignores non-featured posts');
  mock.faults.failRpc = true;
  threw = null; try { await store.setFeaturedOrder(['f1', 'f2', 'f3']); } catch (e) { threw = e; }
  ok(threw && !threw.partial && rows.get('f3').meta.featuredOrder === 1, 'a failed RPC changes nothing (all-or-nothing)');
  mock.faults.failRpc = false;

  // ---- featured order: fallback when the SQL function is missing, interrupted midway ----
  mock.faults.rpc = false;
  mock.faults.failPatches = mock.state.patches + 1; // the first write succeeds, every later one fails
  threw = null; try { await store.setFeaturedOrder(['f1', 'f2', 'f3']); } catch (e) { threw = e; }
  ok(threw && threw.partial && threw.failed.join() === 'f2,f3' && threw.updated === 1, 'interrupted fallback reports exactly which posts failed', JSON.stringify(threw && { f: threw.failed, u: threw.updated }));
  ok(rows.get('f1').meta.featuredOrder === 1 && rows.get('f2').meta.featuredOrder === 3, 'partial state is visible, not silently claimed as done');
  const pub = (await store.summaries()).filter((p) => p.featured).map((p) => p.featuredOrder);
  ok(pub.filter((n) => n === 1).length === 2, 'partial state only produces a tie (public sort still works, ties broken by date)');
  mock.faults.failPatches = null;
  r = await store.setFeaturedOrder(['f1', 'f2', 'f3']);
  ok(!r.atomic && ['f1', 'f2', 'f3'].every((id, i) => rows.get(id).meta.featuredOrder === i + 1), 'retrying the same request converges on the intended order');
  r = await store.setFeaturedOrder(['f1', 'f2', 'f3']);
  ok(r.updated === 0, 'reapplying is a no-op (idempotent)');
  // transient failure while the fallback runs: storage recovers mid-operation and the retries carry it through
  mock.faults.failPatches = mock.state.patches;
  const pending = store.setFeaturedOrder(['f3', 'f2', 'f1']);
  setTimeout(() => { mock.faults.failPatches = null; }, 100);
  r = await pending;
  ok(['f3', 'f2', 'f1'].every((id, i) => rows.get(id).meta.featuredOrder === i + 1), 'fallback rides out a transient storage failure');

  // ---- category cleanup (strip) ----
  mock.faults.rpc = true;
  await store.create(fx('s1', { categories: ['gone', 'keep'], tags: ['x', 'y'], updatedAt: '2027-02-02T00:00:00Z' }));
  await store.create(fx('s2', { categories: ['gone'] }));
  await store.create(fx('s3')); // legacy: no categories field
  r = await store.stripCategories(['gone']);
  const s1 = await store.get('s1');
  ok(r.atomic && r.updated === 2, 'category cleanup is one atomic RPC');
  ok(s1.categories.join() === 'keep' && s1.tags.join() === 'x,y' && s1.content === 'body of s1' && s1.updatedAt === '2027-02-02T00:00:00Z', 'cleanup keeps other categories, tags, content and updatedAt');
  ok((await store.get('s2')).categories.length === 0 && !('categories' in (await store.get('s3'))), 'explicit lists become empty; legacy posts are untouched');
  mock.faults.rpc = false;
  await store.update({ ...(await store.get('s1')), categories: ['gone2', 'keep'] });
  mock.faults.failPatches = mock.state.patches; // every write fails
  threw = null; try { await store.stripCategories(['gone2']); } catch (e) { threw = e; }
  ok(threw && threw.partial && threw.failed.join() === 's1', 'fallback cleanup reports failures');
  mock.faults.failPatches = null;
  r = await store.stripCategories(['gone2']);
  ok(!r.atomic && r.updated === 1 && (await store.get('s1')).categories.join() === 'keep', 'fallback cleanup succeeds on retry');
  mock.faults.rpc = true;

  // ---- same batch operations on the file backend ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-store-'));
  fs.writeFileSync(path.join(dir, 'blogs.json'), JSON.stringify([fx('a', { featured: true }), fx('b', { featured: true }), fx('c', { categories: ['x', 'y'], updatedAt: '2027-03-03T00:00:00Z' }), fx('d')]));
  const fstore = createStore({ dataDir: dir, seedFiles: [] });
  await fstore.init();
  let writes = 0;
  const realRename = fs.renameSync;
  fs.renameSync = (...a) => { writes += 1; return realRename(...a); };
  r = await fstore.setFeaturedOrder(['b', 'a', 'd']);
  ok(r.atomic && r.updated === 2 && writes === 1, 'file backend: featured order is a single atomic file write');
  r = await fstore.stripCategories(['x']);
  const fc = await fstore.get('c');
  ok(r.updated === 1 && writes === 2 && fc.categories.join() === 'y' && fc.updatedAt === '2027-03-03T00:00:00Z' && !('categories' in await fstore.get('d')), 'file backend: cleanup in one write, other fields untouched');
  fs.renameSync = () => { throw new Error('disk full'); };
  threw = false; try { await fstore.setFeaturedOrder(['a', 'b']); } catch { threw = true; }
  fs.renameSync = realRename;
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'blogs.json'), 'utf-8'));
  ok(threw && onDisk.find((p) => p.id === 'b').featuredOrder === 1 && onDisk.find((p) => p.id === 'a').featuredOrder === 2, 'file backend: a failed write leaves the previous order fully intact');
  fs.rmSync(dir, { recursive: true, force: true });

  // ---- category registry on Supabase ----
  mock.faults.categoriesTable = false;
  let cats = createCategories({ supabaseUrl: mock.url, supabaseKey: 'k', seedFile: CAT_SEED });
  await cats.init();
  ok(cats.backend === 'supabase' && !cats.available && (await cats.list()).length === 7, 'missing categories table: starter list served read-only');
  ok(cats.health().available === false && /blog_categories/.test(cats.health().error || ''), 'health explains the missing migration');
  let rejected = null; try { await cats.create({ name: 'X' }); } catch (e) { rejected = e; }
  ok(rejected && rejected.status === 503 && /migration|20261209/.test(rejected.message), 'writes are refused with a clear migration message');

  mock.faults.categoriesTable = true;
  cats = createCategories({ supabaseUrl: mock.url, supabaseKey: 'k', seedFile: CAT_SEED });
  await cats.init();
  ok(cats.available && (await cats.list()).length === 0, 'table present: registry comes from the database');
  const c = await cats.create({ name: 'GPUs & CUDA', icon: 'gpu', matchTags: 'CUDA, GPU' });
  ok(c.id === 'gpus-and-cuda' && mock.state.categories.get(c.id).match_tags.length === 2 && mock.state.categories.get(c.id).sort === 1, 'create maps to snake_case columns');
  ok((await cats.list())[0].name === 'GPUs & CUDA', 'created category is listed immediately');
  ok((await cats.update(c.id, { description: 'Kernels' })).description === 'Kernels', 'update');
  ok(await cats.importMany([{ id: 'hpc', name: 'HPC' }, { id: c.id, name: 'dup' }]) === 1, 'importMany skips existing ids');
  ok(await cats.remove('hpc') === true && await cats.remove('hpc') === false, 'remove');

  mock.close(); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
