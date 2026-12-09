'use strict';
/**
 * A small in-process stand-in for Supabase's PostgREST + Storage, enough for lib/store.js and
 * lib/categories.js: the `posts` and `blog_categories` tables, the two blog RPC functions from
 * supabase/migrations/20261209000000_blog_categories.sql, and fault injection for tests.
 *
 *   const mock = await createMockPostgrest({ key: 'k' });
 *   mock.url            -> base URL to use as SUPABASE_URL
 *   mock.state          -> { posts: Map, categories: Map, files: Map, calls }
 *   mock.faults         -> { down, categoriesTable, rpc, failPatches: n | null, failRpc }
 */
const http = require('node:http');

function createMockPostgrest({ key = 'k' } = {}) {
  const state = { posts: new Map(), categories: new Map(), files: new Map(), calls: 0, patches: 0, rpcCalls: 0 };
  // rpc: whether the SQL functions are installed; failPatches: fail every PATCH after this many succeed (null = never)
  const faults = { down: false, categoriesTable: true, rpc: true, failPatches: null, failRpc: false };

  const server = http.createServer((req, res) => {
    state.calls += 1;
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const u = new URL(req.url, 'http://x');
      const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
      if (faults.down) return send(503, { message: 'down' });
      if (req.headers.apikey !== key) return send(401, {});
      const json = () => JSON.parse(body.toString() || 'null');
      const idEq = (u.searchParams.get('id') || '').replace(/^eq\./, '');

      const table = (rows, order) => {
        if (req.method === 'POST') {
          const out = [];
          for (const r of [].concat(json())) if (!rows.has(r.id)) { rows.set(r.id, r); out.push(r); }
          return send(201, /return=representation/.test(req.headers.prefer || '') ? out : undefined);
        }
        if (req.method === 'PATCH') {
          if (faults.failPatches !== null && state.patches >= faults.failPatches) return send(500, { message: 'injected failure' });
          state.patches += 1;
          if (!rows.has(idEq)) return send(200, []);
          rows.set(idEq, { ...rows.get(idEq), ...json() });
          return send(200, [rows.get(idEq)]);
        }
        if (req.method === 'DELETE') { const r = rows.get(idEq); rows.delete(idEq); return send(200, r ? [r] : []); }
        let list = [...rows.values()].sort(order);
        if (idEq) list = list.filter((r) => r.id === idEq);
        const rg = (req.headers.range || '').match(/^(\d+)-(\d+)$/);
        if (rg) list = list.slice(+rg[1], +rg[2] + 1);
        const lim = Number(u.searchParams.get('limit')); if (lim) list = list.slice(0, lim);
        const sel = u.searchParams.get('select') || '*';
        if (sel !== '*') list = list.map((r) => Object.fromEntries(sel.split(',').map((k) => [k, r[k]])));
        return send(200, list);
      };

      if (u.pathname === '/rest/v1/posts') return table(state.posts, (a, b) => b.created_at.localeCompare(a.created_at));
      if (u.pathname === '/rest/v1/blog_categories') {
        if (!faults.categoriesTable) return send(404, { code: 'PGRST205', message: "Could not find the table 'public.blog_categories'" });
        return table(state.categories, (a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
      }
      const rpc = u.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
      if (rpc && req.method === 'POST') {
        if (!faults.rpc) return send(404, { code: 'PGRST202', message: `Could not find the function public.${rpc[1]}` });
        state.rpcCalls += 1;
        if (faults.failRpc) return send(500, { message: 'injected failure (transaction rolled back)' }); // all-or-nothing: nothing applied
        const args = json();
        let n = 0;
        if (rpc[1] === 'blog_set_featured_order') {
          args.ids.forEach((id, i) => {
            const r = state.posts.get(id);
            if (r && r.meta.featured === true && r.meta.featuredOrder !== i + 1) { r.meta = { ...r.meta, featuredOrder: i + 1 }; n += 1; }
          });
          return send(200, n);
        }
        if (rpc[1] === 'blog_strip_categories') {
          for (const r of state.posts.values()) {
            const c = r.meta.categories;
            if (Array.isArray(c) && c.some((x) => args.remove.includes(x))) { r.meta = { ...r.meta, categories: c.filter((x) => !args.remove.includes(x)) }; n += 1; }
          }
          return send(200, n);
        }
        return send(404, { code: 'PGRST202' });
      }
      const put = u.pathname.match(/^\/storage\/v1\/object\/b\/(.+)$/);
      if (put && req.method === 'POST') { state.files.set(put[1], body); return send(200, {}); }
      if (u.pathname === '/storage/v1/object/list/b') return send(200, [...state.files.keys()].map((name) => ({ name, created_at: '2020-01-01T00:00:00Z' })));
      if (u.pathname === '/storage/v1/object/b' && req.method === 'DELETE') { for (const n of json().prefixes) state.files.delete(n); return send(200, []); }
      return send(404, {});
    });
  });

  /** Loads seed/categories.json the way the migration does. */
  const seedCategories = (list) => {
    for (const c of list) {
      state.categories.set(c.id, { id: c.id, name: c.name, description: c.description || '', icon: c.icon || '', sort: c.order ?? 9999, match_tags: c.matchTags || [], created_at: '2026-12-09T00:00:00Z', updated_at: '2026-12-09T00:00:00Z' });
    }
  };

  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, state, faults, seedCategories, close: () => server.close(),
  })));
}

module.exports = { createMockPostgrest };
