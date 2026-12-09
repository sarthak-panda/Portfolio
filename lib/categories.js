'use strict';
/**
 * Blog category registry.
 *
 * Categories are editorial groupings that sit beside (not instead of) free-form tags:
 *   { id, name, description, icon, order, matchTags, createdAt, updatedAt }
 *
 * Posts reference categories by id in `post.categories`. Posts written before categories
 * existed have no `categories` field at all; for those (and only those) membership is
 * derived from the category's `matchTags`, so existing content is categorised on day one
 * without rewriting any stored post. As soon as a post is saved with an explicit list
 * (even an empty one), that list wins.
 *
 * Two backends, picked the same way as lib/store.js:
 *  - file:     DATA_DIR/categories.json, created from seed/categories.json on first run.
 *  - supabase: public.blog_categories (see supabase/migrations/20261209000000_blog_categories.sql).
 *              If that table does not exist yet, the seed list is served read-only and
 *              health()/admin report that the migration is needed.
 */
const fs = require('node:fs');
const path = require('node:path');

const ICONS = ['chip', 'code', 'terminal', 'network', 'cluster', 'spark', 'gpu', 'book', 'layers', 'database', 'shield', 'globe', 'film', 'compass'];
const TTL_MS = 60 * 1000;
const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/\+\+/g, 'pp').replace(/#/g, 'sharp').replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

function cleanTags(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(',');
  const seen = new Set();
  const out = [];
  for (const t of list) {
    const v = String(t).trim().slice(0, 24);
    if (v && !seen.has(v.toLowerCase())) { seen.add(v.toLowerCase()); out.push(v); }
  }
  return out.slice(0, 20);
}

/** Validates admin input. `partial` keeps missing fields out (for updates). */
function normalizeCategory(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) return { error: 'A category needs a name.' };
    out.name = name;
  }
  if (!partial || body.description !== undefined) out.description = String(body.description || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!partial || body.icon !== undefined) out.icon = ICONS.includes(body.icon) ? body.icon : '';
  if (!partial || body.matchTags !== undefined) out.matchTags = cleanTags(body.matchTags);
  if (body.order !== undefined && body.order !== null && body.order !== '') {
    const n = Number(body.order);
    if (Number.isFinite(n)) out.order = Math.max(0, Math.min(9999, Math.round(n)));
  }
  return { value: out };
}

const byOrder = (a, b) => (a.order ?? 9999) - (b.order ?? 9999) || a.name.localeCompare(b.name);

function sanitizeStored(c) {
  if (!c || typeof c !== 'object' || !ID_RE.test(String(c.id || ''))) return null;
  const n = normalizeCategory(c);
  if (n.error) return null;
  return {
    id: c.id, ...n.value, order: Number.isFinite(Number(c.order)) ? Number(c.order) : 9999,
    createdAt: c.createdAt || null, updatedAt: c.updatedAt || null,
  };
}

function readSeed(seedFile) {
  try {
    const list = JSON.parse(fs.readFileSync(seedFile, 'utf-8'));
    return Array.isArray(list) ? list.map(sanitizeStored).filter(Boolean) : [];
  } catch { return []; }
}

/* ------------------------------------------------------------------ file backend */
function fileBackend({ dataDir, seedFile }) {
  const file = path.join(dataDir, 'categories.json');
  let queue = Promise.resolve();
  const ensure = () => {
    fs.mkdirSync(dataDir, { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(readSeed(seedFile), null, 2) + '\n', 'utf-8');
  };
  const load = () => {
    ensure();
    try { const l = JSON.parse(fs.readFileSync(file, 'utf-8')); return Array.isArray(l) ? l.map(sanitizeStored).filter(Boolean) : []; } catch { return []; }
  };
  const save = (list) => {
    queue = queue.then(() => {
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2) + '\n', 'utf-8');
      fs.renameSync(tmp, file);
    });
    return queue;
  };
  return {
    name: 'file',
    async init() { ensure(); },
    async list() { return load(); },
    async insert(cat) { const l = load(); if (l.some((c) => c.id === cat.id)) return false; l.push(cat); await save(l); return true; },
    async update(id, patch) {
      const l = load(); const i = l.findIndex((c) => c.id === id);
      if (i === -1) return null;
      l[i] = { ...l[i], ...patch, id }; await save(l); return l[i];
    },
    async remove(id) { const l = load(); const next = l.filter((c) => c.id !== id); if (next.length === l.length) return false; await save(next); return true; },
  };
}

/* ------------------------------------------------------------------ supabase backend */
function supabaseBackend({ url, key }) {
  const rest = `${url.replace(/\/+$/, '')}/rest/v1/blog_categories`;
  const headers = (extra = {}) => ({ apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), ...extra });
  async function call(method, target, { body, extra, retries = method === 'GET' ? 2 : 0 } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const res = await fetch(target, { method, headers: headers(extra), body, signal: AbortSignal.timeout(8000) });
        const text = await res.text();
        if (!res.ok) {
          let info = {}; try { info = JSON.parse(text); } catch { /* not json */ }
          const err = new Error(`HTTP ${res.status}${info.message ? `: ${info.message}` : ''}`);
          err.status = res.status;
          // PGRST205 / 42P01: the table is not there, i.e. the migration has not been run yet.
          err.missingTable = res.status === 404 || info.code === 'PGRST205' || info.code === '42P01';
          err.permanent = res.status < 500 && res.status !== 429;
          throw err;
        }
        return text ? JSON.parse(text) : null;
      } catch (e) {
        lastErr = e;
        if (e.permanent) break;
        if (attempt < retries) await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    }
    throw lastErr;
  }
  const toRow = (c) => ({
    id: c.id, name: c.name, description: c.description || '', icon: c.icon || '', sort: c.order ?? 9999,
    match_tags: c.matchTags || [], ...(c.createdAt ? { created_at: c.createdAt } : {}), ...(c.updatedAt ? { updated_at: c.updatedAt } : {}),
  });
  const patchRow = (p) => {
    const r = {};
    if (p.name !== undefined) r.name = p.name;
    if (p.description !== undefined) r.description = p.description;
    if (p.icon !== undefined) r.icon = p.icon;
    if (p.order !== undefined) r.sort = p.order;
    if (p.matchTags !== undefined) r.match_tags = p.matchTags;
    if (p.updatedAt !== undefined) r.updated_at = p.updatedAt;
    return r;
  };
  const fromRow = (r) => sanitizeStored({
    id: r.id, name: r.name, description: r.description, icon: r.icon, order: r.sort, matchTags: r.match_tags, createdAt: r.created_at, updatedAt: r.updated_at,
  });
  const q = encodeURIComponent;
  return {
    name: 'supabase',
    async init() { await this.list(); },
    async list() { return ((await call('GET', `${rest}?select=*&order=sort.asc,name.asc`)) || []).map(fromRow).filter(Boolean); },
    async insert(cat) {
      const rows = await call('POST', rest, { body: JSON.stringify(toRow(cat)), extra: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=representation' } });
      return Boolean(rows && rows.length);
    },
    async update(id, patch) {
      const rows = await call('PATCH', `${rest}?id=eq.${q(id)}`, { body: JSON.stringify(patchRow(patch)), extra: { 'Content-Type': 'application/json', Prefer: 'return=representation' } });
      return rows && rows[0] ? fromRow(rows[0]) : null;
    },
    async remove(id) {
      const rows = await call('DELETE', `${rest}?id=eq.${q(id)}`, { extra: { Prefer: 'return=representation' } });
      return Boolean(rows && rows.length);
    },
  };
}

/* ------------------------------------------------------------------ registry + cache */
function createCategories(opts) {
  const seedFile = opts.seedFile;
  const useDb = Boolean(opts.supabaseUrl && opts.supabaseKey);
  const backend = useDb ? supabaseBackend({ url: opts.supabaseUrl, key: opts.supabaseKey }) : fileBackend({ dataDir: opts.dataDir, seedFile });

  let cache = null; // { at, list }
  let loading = null;
  let lastError = null;
  let missingTable = false;

  async function load() {
    if (!loading) {
      loading = backend.list()
        .then((list) => { cache = { at: Date.now(), list: list.sort(byOrder) }; lastError = null; missingTable = false; return cache.list; })
        .catch((e) => {
          lastError = e.message;
          if (e.missingTable) { missingTable = true; cache = { at: Date.now(), list: readSeed(seedFile).sort(byOrder) }; return cache.list; }
          if (cache) return cache.list; // stale-if-error
          return [];
        })
        .finally(() => { loading = null; });
    }
    return loading;
  }
  const invalidate = () => { cache = null; };
  const writable = () => {
    if (missingTable) {
      const err = new Error('Categories table is missing: run supabase/migrations/20261209000000_blog_categories.sql in Supabase.');
      err.status = 503; throw err;
    }
  };

  async function list() {
    if (!cache) return load();
    if (Date.now() - cache.at > TTL_MS) load().catch(() => {});
    return cache.list;
  }

  async function uniqueId(name) {
    const base = slug(name) || 'category';
    const taken = new Set((await load()).map((c) => c.id));
    if (!taken.has(base)) return base;
    for (let i = 2; i < 1000; i += 1) { const id = `${base.slice(0, 36)}-${i}`; if (!taken.has(id)) return id; }
    return `${base.slice(0, 30)}-${Date.now().toString(36)}`;
  }

  return {
    backend: backend.name,
    ICONS,
    async init() { try { await backend.init(); } catch (e) { if (e.missingTable) missingTable = true; lastError = e.message; console.warn('[categories] init problem:', e.message); } await load(); },
    list,
    get available() { return !missingTable; },
    async create(input) {
      writable();
      const n = normalizeCategory(input);
      if (n.error) { const err = new Error(n.error); err.status = 400; throw err; }
      const now = new Date().toISOString();
      const all = await load();
      const cat = { id: await uniqueId(n.value.name), ...n.value, order: n.value.order ?? (all.reduce((m, c) => Math.max(m, c.order ?? 0), 0) + 1), createdAt: now, updatedAt: now };
      if (all.some((c) => c.name.toLowerCase() === cat.name.toLowerCase())) { const err = new Error('A category with that name already exists.'); err.status = 409; throw err; }
      await backend.insert(cat); invalidate();
      return cat;
    },
    async update(id, input) {
      writable();
      const n = normalizeCategory(input, { partial: true });
      if (n.error) { const err = new Error(n.error); err.status = 400; throw err; }
      if (n.value.name && (await load()).some((c) => c.id !== id && c.name.toLowerCase() === n.value.name.toLowerCase())) {
        const err = new Error('A category with that name already exists.'); err.status = 409; throw err;
      }
      const out = await backend.update(id, { ...n.value, updatedAt: new Date().toISOString() }); invalidate();
      return out;
    },
    async remove(id) { writable(); const r = await backend.remove(id); invalidate(); return r; },
    /** Restores categories from a backup; existing ids are left untouched. */
    async importMany(raw) {
      if (!Array.isArray(raw) || !raw.length) return 0;
      writable();
      const have = new Set((await load()).map((c) => c.id));
      let added = 0;
      for (const c of raw.map(sanitizeStored).filter(Boolean)) {
        if (have.has(c.id)) continue;
        if (await backend.insert(c)) { added += 1; have.add(c.id); }
      }
      invalidate();
      return added;
    },
    health() { return { backend: backend.name, ok: !lastError, available: !missingTable, error: lastError }; },
  };
}

/**
 * Category ids a post belongs to. Explicit `post.categories` wins; posts that never had the
 * field are matched by tag (case-insensitive) against each category's matchTags.
 */
function resolvePostCategories(post, registry) {
  const known = new Map(registry.map((c) => [c.id, c]));
  if (Array.isArray(post.categories)) return { ids: post.categories.filter((id) => known.has(id)), auto: false };
  const tags = new Set((post.tags || []).map((t) => String(t).toLowerCase()));
  if (!tags.size) return { ids: [], auto: true };
  return { ids: registry.filter((c) => (c.matchTags || []).some((t) => tags.has(t.toLowerCase()))).map((c) => c.id), auto: true };
}

module.exports = { createCategories, resolvePostCategories, normalizeCategory, ICONS, ID_RE, slug };
