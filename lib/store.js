'use strict';
/**
 * Blog storage with two interchangeable backends.
 *
 *  - file     (default): JSON file + uploads folder under DATA_DIR. Fine locally or with a persistent disk.
 *  - supabase (SUPABASE_URL + SUPABASE_SERVICE_KEY set): Postgres table via PostgREST + Storage bucket,
 *             spoken to over plain fetch(), so there are no npm dependencies. Survives redeploys on any host.
 *
 * On top of either backend sits a small cache layer:
 *  - the post *index* (every field except the body) is held in memory and refreshed in the background,
 *    so listing, search and paging never touch the database per request;
 *  - single posts live in a short-lived LRU;
 *  - if the backend is unreachable, the last good copy is served (stale-if-error) and /health reports it.
 */
const fs = require('node:fs');
const path = require('node:path');

const INDEX_TTL_MS = 60 * 1000;
const POST_TTL_MS = 60 * 1000;
const POST_CACHE_MAX = 64;

// Newest first; ties broken by id so paging with a (createdAt, id) cursor is deterministic.
const byNewest = (a, b) => (new Date(b.createdAt) - new Date(a.createdAt)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const summarize = (p) => {
  const { content, ...rest } = p; // eslint-disable-line no-unused-vars
  return { ...rest, published: p.published !== false };
};

/* ------------------------------------------------------------------ file backend */
function fileBackend({ dataDir, seedFiles }) {
  const blogsFile = path.join(dataDir, 'blogs.json');
  const uploadsDir = path.join(dataDir, 'uploads');
  let cache = null; // { mtimeMs, posts }
  let queue = Promise.resolve();

  const ensure = () => {
    fs.mkdirSync(uploadsDir, { recursive: true });
    if (!fs.existsSync(blogsFile)) {
      const seed = seedFiles.find((f) => fs.existsSync(f));
      if (seed) fs.copyFileSync(seed, blogsFile); else fs.writeFileSync(blogsFile, '[]\n', 'utf-8');
    }
  };
  const load = () => {
    ensure();
    const st = fs.statSync(blogsFile);
    if (cache && cache.mtimeMs === st.mtimeMs) return cache.posts;
    let posts = [];
    try { const p = JSON.parse(fs.readFileSync(blogsFile, 'utf-8')); if (Array.isArray(p)) posts = p; } catch { /* keep [] */ }
    cache = { mtimeMs: st.mtimeMs, posts };
    return posts;
  };
  const save = (posts) => {
    queue = queue.then(() => {
      const tmp = `${blogsFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(posts, null, 2) + '\n', 'utf-8');
      fs.renameSync(tmp, blogsFile);
      cache = null;
    });
    return queue;
  };

  return {
    name: 'file',
    persistent: Boolean(process.env.DATA_DIR),
    uploadsDir,
    async init() { ensure(); },
    async list() { return load().map(summarize); },
    async get(id) { return load().find((p) => p.id === id) || null; },
    async all() { return load().slice(); },
    async create(post) { const posts = load().slice(); posts.unshift(post); await save(posts); return post; },
    async update(post) {
      const posts = load().slice();
      const i = posts.findIndex((p) => p.id === post.id);
      if (i === -1) return null;
      posts[i] = post; await save(posts); return post;
    },
    async remove(id) {
      const posts = load();
      const next = posts.filter((p) => p.id !== id);
      if (next.length === posts.length) return false;
      await save(next); return true;
    },
    async importMany(posts) {
      const have = new Set(load().map((p) => p.id));
      const add = posts.filter((p) => !have.has(p.id));
      if (add.length) await save([...add, ...load()]);
      return add.length;
    },
    async putImage(name, buf) { ensure(); fs.writeFileSync(path.join(uploadsDir, name), buf); },
    imagePath(name) { return path.join(uploadsDir, name); },
    async getImage(name) { try { return fs.readFileSync(path.join(uploadsDir, name)); } catch { return null; } },
    async pruneImages(referenced, minAgeMs) {
      try {
        for (const name of fs.readdirSync(uploadsDir)) {
          const file = path.join(uploadsDir, name);
          if (Date.now() - fs.statSync(file).mtimeMs > minAgeMs && !referenced.includes(`/uploads/${name}`)) fs.unlinkSync(file);
        }
      } catch { /* best effort */ }
    },
    async ping() { load(); return true; },
  };
}

/* ------------------------------------------------------------------ supabase backend */
function supabaseBackend({ url, key, bucket, seedFiles }) {
  const base = url.replace(/\/+$/, '');
  const rest = `${base}/rest/v1/posts`;
  // Legacy service_role keys are JWTs (eyJ...) and go in both headers; the newer sb_secret_... keys are not JWTs and must only be sent as `apikey`.
  const headers = (extra = {}) => ({ apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), ...extra });

  async function call(method, target, { body, extra, retries = 2, raw = false } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const res = await fetch(target, {
          method,
          headers: headers(extra),
          body,
          signal: AbortSignal.timeout(8000),
        });
        if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const err = new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
          err.permanent = true;
          throw err;
        }
        if (raw) return res;
        const text = await res.text();
        return text ? JSON.parse(text) : null;
      } catch (e) {
        lastErr = e;
        if (e.permanent) break;
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  const toRow = (p) => {
    const { id, createdAt, updatedAt, published, content, ...meta } = p;
    return { id, created_at: createdAt, updated_at: updatedAt, published: published !== false, meta, content };
  };
  const fromRow = (r) => ({
    ...r.meta, id: r.id, createdAt: r.created_at, updatedAt: r.updated_at, published: r.published, ...(r.content !== undefined ? { content: r.content } : {}),
  });
  const q = encodeURIComponent;

  return {
    name: 'supabase',
    persistent: true,
    async init() {
      // First boot against an empty table: import the committed posts so nothing is lost.
      const head = await call('GET', `${rest}?select=id&limit=1`);
      if (head && head.length === 0) {
        for (const f of seedFiles) {
          let posts = [];
          try { posts = JSON.parse(fs.readFileSync(f, 'utf-8')); } catch { continue; }
          if (Array.isArray(posts) && posts.length) {
            await this.importMany(posts);
            console.log(`[store] imported ${posts.length} seed post(s) from ${path.basename(path.dirname(f))}/${path.basename(f)} into Supabase`);
            break;
          }
        }
      }
    },
    /** Inserts posts, skipping ids that already exist. */
    async importMany(posts) {
      for (let i = 0; i < posts.length; i += 50) {
        await call('POST', rest, { body: JSON.stringify(posts.slice(i, i + 50).map(toRow)), extra: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' } });
      }
      return posts.length;
    },
    async list() {
      const out = [];
      for (let from = 0; ; from += 1000) {
        const page = await call('GET', `${rest}?select=id,created_at,updated_at,published,meta&order=created_at.desc`, { extra: { Range: `${from}-${from + 999}` } });
        out.push(...page.map(fromRow));
        if (page.length < 1000) break;
      }
      return out;
    },
    async get(id) {
      const rows = await call('GET', `${rest}?id=eq.${q(id)}&select=*&limit=1`);
      return rows && rows[0] ? fromRow(rows[0]) : null;
    },
    async all() {
      const out = [];
      for (let from = 0; ; from += 200) {
        const page = await call('GET', `${rest}?select=*&order=created_at.desc`, { extra: { Range: `${from}-${from + 199}` } });
        out.push(...page.map(fromRow));
        if (page.length < 200) break;
      }
      return out;
    },
    async create(post) {
      await call('POST', rest, { body: JSON.stringify(toRow(post)), extra: { 'Content-Type': 'application/json', Prefer: 'return=minimal' }, retries: 0 });
      return post;
    },
    async update(post) {
      const rows = await call('PATCH', `${rest}?id=eq.${q(post.id)}`, { body: JSON.stringify(toRow(post)), extra: { 'Content-Type': 'application/json', Prefer: 'return=representation' } });
      return rows && rows.length ? post : null;
    },
    async remove(id) {
      const rows = await call('DELETE', `${rest}?id=eq.${q(id)}`, { extra: { Prefer: 'return=representation' } });
      return Boolean(rows && rows.length);
    },
    async putImage(name, buf, type) {
      await call('POST', `${base}/storage/v1/object/${bucket}/${name}`, { body: buf, extra: { 'Content-Type': type, 'x-upsert': 'true' } });
    },
    imageUrl(name) { return `${base}/storage/v1/object/public/${bucket}/${name}`; },
    async getImage(name) {
      try {
        const res = await call('GET', `${base}/storage/v1/object/${bucket}/${name}`, { raw: true });
        return Buffer.from(await res.arrayBuffer());
      } catch { return null; }
    },
    async pruneImages(referenced, minAgeMs) {
      try {
        const files = await call('POST', `${base}/storage/v1/object/list/${bucket}`, { body: JSON.stringify({ prefix: '', limit: 1000 }), extra: { 'Content-Type': 'application/json' } });
        const stale = (files || []).filter((f) => f.name && Date.now() - new Date(f.created_at).getTime() > minAgeMs && !referenced.includes(`/uploads/${f.name}`)).map((f) => f.name);
        if (stale.length) await call('DELETE', `${base}/storage/v1/object/${bucket}`, { body: JSON.stringify({ prefixes: stale }), extra: { 'Content-Type': 'application/json' } });
      } catch { /* best effort */ }
    },
    async ping() { await call('GET', `${rest}?select=id&limit=1`, { retries: 0 }); return true; },
  };
}

/* ------------------------------------------------------------------ cache layer */
function createStore(opts) {
  const useDb = Boolean(opts.supabaseUrl && opts.supabaseKey);
  const backend = useDb
    ? supabaseBackend({ url: opts.supabaseUrl, key: opts.supabaseKey, bucket: opts.bucket || 'blog-uploads', seedFiles: opts.seedFiles })
    : fileBackend({ dataDir: opts.dataDir, seedFiles: opts.seedFiles });

  let index = null; // { at, posts }
  let indexLoad = null;
  let lastError = null;
  const postCache = new Map();

  const invalidate = (id) => { if (index) index.dirty = true; if (id) postCache.delete(id); else postCache.clear(); };

  async function loadIndex() {
    if (!indexLoad) {
      indexLoad = backend.list()
        .then((posts) => { index = { at: Date.now(), posts: posts.map(summarize).sort(byNewest) }; lastError = null; return index; })
        .catch((e) => { lastError = e.message; if (index) return index; throw e; }) // stale-if-error
        .finally(() => { indexLoad = null; });
    }
    return indexLoad;
  }

  return {
    backend: backend.name,
    persistent: backend.persistent,
    imageUrl: backend.imageUrl ? backend.imageUrl.bind(backend) : null,
    imagePath: backend.imagePath ? backend.imagePath.bind(backend) : null,

    async init() {
      try { await backend.init(); await loadIndex(); } catch (e) { lastError = `init: ${e.message}`; console.warn('[store] init problem:', e.message); }
    },

    /** Summaries, newest first. Stale data is returned immediately while a refresh runs in the background. */
    async summaries() {
      if (!index || index.dirty) return (await loadIndex()).posts; // after a write: read-your-writes, falling back to stale on error
      if (Date.now() - index.at > INDEX_TTL_MS) { loadIndex().catch(() => {}); return index.posts; }
      return index.posts;
    },

    async get(id) {
      const hit = postCache.get(id);
      if (hit && Date.now() - hit.at < POST_TTL_MS) { postCache.delete(id); postCache.set(id, hit); return hit.post; }
      try {
        const post = await backend.get(id);
        if (post) {
          postCache.set(id, { at: Date.now(), post });
          if (postCache.size > POST_CACHE_MAX) postCache.delete(postCache.keys().next().value);
        }
        return post;
      } catch (e) {
        lastError = e.message;
        if (hit) return hit.post;
        throw e;
      }
    },

    async importMany(posts) { const n = await backend.importMany(posts); invalidate(); return n; },
    async create(post) { const r = await backend.create(post); invalidate(post.id); return r; },
    async update(post) { const r = await backend.update(post); invalidate(post.id); return r; },
    async remove(id) { const r = await backend.remove(id); invalidate(id); return r; },
    all: () => backend.all(),

    putImage: (name, buf, type) => backend.putImage(name, buf, type),
    getImage: (name) => backend.getImage(name),
    pruneImages: async (minAgeMs) => {
      const referenced = (await backend.all()).map((p) => `${p.coverImage || ''}\n${p.content || ''}`).join('\n');
      return backend.pruneImages(referenced, minAgeMs);
    },

    async health() {
      try { await backend.ping(); lastError = null; } catch (e) { lastError = e.message; }
      return { backend: backend.name, persistent: backend.persistent, ok: !lastError, error: lastError, posts: index ? index.posts.length : null };
    },
  };
}

module.exports = { createStore, summarize, byNewest };
