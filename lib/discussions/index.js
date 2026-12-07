'use strict';
/**
 * Discussions: wiring + HTTP routes. server.js calls `handle()` for every
 * request; it returns true when it answered. Admin routes sit under /api/admin/,
 * which server.js already guards (admin session + CSRF) before we see them.
 */
const crypto = require('node:crypto');
const { fileRepo } = require('./repo-file');
const { supabaseRepo } = require('./repo-supabase');
const { createMemberAuth } = require('./auth');
const { createService, HttpError, REACTIONS, LIMITS } = require('./service');
const { createRateLimiter } = require('./ratelimit');

const UUID = '[0-9a-fA-F-]{36}';
const POST = '[a-zA-Z0-9_-]{1,80}';
const MAX_BODY = 64 * 1024;

function createTurnstile({ siteKey, secretKey }) {
  const enabled = Boolean(siteKey && secretKey);
  return {
    enabled,
    siteKey: enabled ? siteKey : null,
    async verify(token) {
      if (!enabled) return true;
      if (typeof token !== 'string' || !token || token.length > 2048) return false;
      try {
        const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ secret: secretKey, response: token }).toString(),
          signal: AbortSignal.timeout(8000),
        });
        const data = await res.json();
        return Boolean(data && data.success);
      } catch {
        return false;
      }
    },
  };
}

function createDiscussions(opts) {
  const { store, env = process.env, dataDir, trustProxy, ownerLogin } = opts;
  const useDb = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY);
  const repo = useDb ? supabaseRepo({ url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_KEY }) : fileRepo({ dataDir });

  // Stable across restarts when a secret or the service key exists; otherwise per process (local dev).
  const secret = env.DISCUSSION_SESSION_SECRET
    || (env.SUPABASE_SERVICE_KEY ? crypto.createHmac('sha256', env.SUPABASE_SERVICE_KEY).update('sp-discussions-session-v1').digest('hex') : crypto.randomBytes(32).toString('hex'));
  const authUrl = env.SUPABASE_AUTH_URL || (env.SUPABASE_URL ? `${env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1` : '');
  const auth = createMemberAuth({
    authUrl: env.GITHUB_LOGIN === 'off' ? '' : authUrl,
    apiKey: env.SUPABASE_SERVICE_KEY || '',
    secret,
    publicSiteUrl: env.PUBLIC_SITE_URL || '',
    trustProxy,
    repo,
  });
  const turnstile = createTurnstile({ siteKey: env.TURNSTILE_SITE_KEY, secretKey: env.TURNSTILE_SECRET_KEY });
  const limiter = createRateLimiter();
  const owner = { login: ownerLogin, name: env.DISCUSSION_AUTHOR_NAME || 'Sarthak Panda', avatar: '/profile.jpg' };
  const service = createService({ repo, store, owner, limiter, signer: auth.signer, turnstile });

  async function viewerOf(req, ctx) {
    let member = null;
    let memberError = false;
    try { member = await auth.member(req); } catch { memberError = true; }
    return { member, memberError, isAdmin: ctx.isAdmin(req) };
  }

  const memberDto = (m) => (m ? {
    login: m.github_login, name: m.display_name, avatar: m.avatar_url, profileUrl: `https://github.com/${m.github_login}`, banned: Boolean(m.banned),
  } : null);

  /** Reads at most `limit` bytes; past that, drains the rest so a clean 413 can still be sent. */
  function readLimited(req, limit) {
    return new Promise((resolve, reject) => {
      if (Number(req.headers['content-length']) > limit) { req.resume(); reject(new Error('PAYLOAD_TOO_LARGE')); return; }
      let size = 0;
      let over = false;
      const chunks = [];
      req.on('data', (c) => {
        if (over) return;
        size += c.length;
        if (size > limit) { over = true; chunks.length = 0; reject(new Error('PAYLOAD_TOO_LARGE')); return; }
        chunks.push(c);
      });
      req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
      req.on('error', reject);
    });
  }

  async function readJson(req) {
    const buf = await readLimited(req, MAX_BODY);
    const raw = buf.toString('utf-8').trim();
    if (!raw) return {};
    try {
      const v = JSON.parse(raw);
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('x');
      return v;
    } catch {
      throw new HttpError(400, 'Invalid request');
    }
  }

  function fail(res, ctx, err) {
    if (err instanceof HttpError) {
      const headers = err.extra && err.extra.retryAfter ? { 'Retry-After': String(err.extra.retryAfter) } : {};
      return ctx.sendJson(res, err.status, { error: err.message, ...(err.extra || {}) }, headers);
    }
    if (err && err.message === 'PAYLOAD_TOO_LARGE') return ctx.sendJson(res, 413, { error: 'That request is too large.' }, { Connection: 'close' });
    console.warn('[discussions] storage error:', err && err.message);
    return ctx.sendJson(res, 503, { error: 'Discussion is temporarily unavailable. Please try again shortly.' }, { 'Retry-After': '5' });
  }

  const publicWriteOk = (req, ctx) => ctx.passesCsrf(req, 'sp-discuss') || ctx.passesCsrf(req, 'sp-admin');

  /** Returns true when the request was handled. */
  async function handle(req, res, ctx, urlPath, method) {
    let m;
    try {
      /* ---------------- sign-in ---------------- */
      if (urlPath === '/auth/github' && method === 'GET') {
        const url = new URL(req.url, 'http://x');
        const r = auth.start(req, url.searchParams.get('return'));
        if (r.error) { res.writeHead(302, { Location: '/blog?discuss=signin-unavailable#discussion', 'Cache-Control': 'no-store' }); res.end(); return true; }
        res.writeHead(302, { Location: r.location, 'Set-Cookie': r.cookie, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end();
        return true;
      }
      if (urlPath === '/auth/github/callback' && method === 'GET') {
        const url = new URL(req.url, 'http://x');
        const r = await auth.finish(req, url.searchParams);
        res.writeHead(302, { Location: r.location, 'Set-Cookie': r.cookies, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end();
        return true;
      }

      /* ---------------- session ---------------- */
      if (urlPath === '/api/discuss/session' && method === 'GET') {
        const viewer = await viewerOf(req, ctx);
        let s = { enabled: true, guestMode: false };
        let available = true;
        try { s = await service.settings(); } catch { available = false; }
        const headers = {};
        if (!viewer.member && !viewer.memberError && auth.hasCookie(req)) headers['Set-Cookie'] = `${auth.MEMBER_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
        return ctx.sendJson(res, 200, {
          available,
          member: memberDto(viewer.member),
          admin: viewer.isAdmin,
          github: auth.enabled,
          enabled: s.enabled,
          guestMode: s.guestMode,
          turnstileSiteKey: turnstile.siteKey,
          formToken: auth.signer.sign({}, 'form'),
          reactions: REACTIONS,
          limits: { content: LIMITS.content },
        }, headers), true;
      }
      if (urlPath === '/api/discuss/logout' && method === 'POST') {
        if (!publicWriteOk(req, ctx)) return ctx.sendJson(res, 403, { error: 'Forbidden' }), true;
        const c = await auth.signOut(req);
        return ctx.sendJson(res, 200, { member: null }, { 'Set-Cookie': c }), true;
      }
      if (urlPath === '/api/discuss/receipts' && method === 'POST') {
        if (!publicWriteOk(req, ctx)) return ctx.sendJson(res, 403, { error: 'Forbidden' }), true;
        const body = await readJson(req);
        return ctx.sendJson(res, 200, await service.receipts(body.receipts)), true;
      }

      /* ---------------- comments on a post ---------------- */
      if ((m = urlPath.match(new RegExp(`^/api/blogs/(${POST})/comments$`)))) {
        const viewer = await viewerOf(req, ctx);
        if (method === 'GET') {
          const sp = new URL(req.url, 'http://x').searchParams;
          const data = await service.list(m[1], viewer, { cursor: sp.get('cursor') || '', sort: sp.get('sort') || 'oldest', limit: sp.get('limit') });
          return ctx.sendJson(res, 200, data), true;
        }
        if (method === 'POST') {
          if (!publicWriteOk(req, ctx)) return ctx.sendJson(res, 403, { error: 'Forbidden' }), true;
          const body = await readJson(req);
          const out = await service.create(viewer, m[1], body, { ip: ctx.clientIp(req) });
          return ctx.sendJson(res, out.duplicate ? 200 : 201, out), true;
        }
        return false;
      }

      if ((m = urlPath.match(new RegExp(`^/api/comments/(${UUID})$`)))) {
        if (method !== 'PATCH' && method !== 'DELETE') return false;
        if (!publicWriteOk(req, ctx)) return ctx.sendJson(res, 403, { error: 'Forbidden' }), true;
        const viewer = await viewerOf(req, ctx);
        if (method === 'PATCH') return ctx.sendJson(res, 200, await service.edit(viewer, m[1], await readJson(req))), true;
        return ctx.sendJson(res, 200, await service.removeOwn(viewer, m[1])), true;
      }

      if ((m = urlPath.match(new RegExp(`^/api/comments/(${UUID})/reactions/([^/]{1,16})$`)))) {
        if (method !== 'PUT' && method !== 'DELETE') return false;
        if (!publicWriteOk(req, ctx)) return ctx.sendJson(res, 403, { error: 'Forbidden' }), true;
        let reaction;
        try { reaction = decodeURIComponent(m[2]); } catch { reaction = ''; }
        const viewer = await viewerOf(req, ctx);
        return ctx.sendJson(res, 200, await service.react(viewer, m[1], reaction, method === 'PUT')), true;
      }

      if ((m = urlPath.match(new RegExp(`^/api/comments/(${UUID})/report$`))) && method === 'POST') {
        if (!publicWriteOk(req, ctx)) return ctx.sendJson(res, 403, { error: 'Forbidden' }), true;
        const viewer = await viewerOf(req, ctx);
        return ctx.sendJson(res, 200, await service.report(viewer, m[1], await readJson(req))), true;
      }

      /* ---------------- administration (guarded by server.js) ---------------- */
      if (urlPath.startsWith('/api/admin/')) {
        if (!ctx.isAdmin(req)) return ctx.sendJson(res, 401, { error: 'Unauthorized' }), true; // belt and braces
        const sp = new URL(req.url, 'http://x').searchParams;
        if (urlPath === '/api/admin/comments' && method === 'GET') {
          return ctx.sendJson(res, 200, await service.adminList({ queue: sp.get('queue'), postId: sp.get('post') || '', cursor: sp.get('cursor') || '' })), true;
        }
        if (urlPath === '/api/admin/comments/counts' && method === 'GET') {
          return ctx.sendJson(res, 200, { counts: await service.adminCounts(sp.get('post') || '') }), true;
        }
        if (urlPath === '/api/admin/comments/bulk' && method === 'POST') {
          const body = await readJson(req);
          return ctx.sendJson(res, 200, await service.bulk(body.ids, body.action)), true;
        }
        if ((m = urlPath.match(new RegExp(`^/api/admin/comments/(${UUID})/moderate$`))) && method === 'POST') {
          const body = await readJson(req);
          return ctx.sendJson(res, 200, await service.moderate(m[1], String(body.action || ''))), true;
        }
        if ((m = urlPath.match(new RegExp(`^/api/admin/comments/(${UUID})$`))) && method === 'DELETE') {
          return ctx.sendJson(res, 200, await service.purge(m[1])), true;
        }
        if ((m = urlPath.match(new RegExp(`^/api/admin/members/(${UUID})$`))) && method === 'PATCH') {
          const out = await service.setMember(m[1], await readJson(req));
          auth.forget(m[1]);
          return ctx.sendJson(res, 200, out), true;
        }
        if (urlPath === '/api/admin/discussion/settings') {
          if (method === 'GET') return ctx.sendJson(res, 200, { settings: await service.settings(), github: auth.enabled, turnstile: turnstile.enabled, storage: repo.name }), true;
          if (method === 'PUT') return ctx.sendJson(res, 200, { settings: await service.updateSettings(await readJson(req)) }), true;
        }
        if ((m = urlPath.match(new RegExp(`^/api/admin/blogs/(${POST})/discussion$`))) && method === 'PUT') {
          const body = await readJson(req);
          return ctx.sendJson(res, 200, await service.setPostMode(m[1], String(body.mode || ''))), true;
        }
      }
      return false;
    } catch (err) {
      fail(res, ctx, err);
      return true;
    }
  }

  return {
    handle,
    storage: repo.name,
    githubEnabled: auth.enabled,
    turnstile,
    async init() { try { await repo.init(); } catch (e) { console.warn('[discussions] init problem:', e.message); } },
    async health() { try { await repo.ping(); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; } },
    /** Approved comment counts by post id, or null if unavailable (never throws). */
    async counts() { try { return await service.countsByPost(); } catch { return null; } },
    async onPostDeleted(postId) { try { await repo.onPostDeleted(postId); } catch (e) { console.warn('[discussions] cleanup failed:', e.message); } },
  };
}

module.exports = { createDiscussions };
