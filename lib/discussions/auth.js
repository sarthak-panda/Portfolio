'use strict';
/**
 * Reader sign-in with GitHub, through Supabase Auth, as a server-side (BFF) flow:
 *
 *   1. GET /auth/github?return=/blog/<id>
 *      The server makes a PKCE verifier, keeps it in a short-lived signed
 *      HttpOnly cookie, and redirects to Supabase's /authorize with the S256
 *      challenge. Supabase runs the OAuth dance with GitHub (and its own `state`).
 *   2. GET /auth/github/callback?code=...
 *      The server exchanges the code together with the verifier from the cookie
 *      (so a code minted for another browser is useless here: login-CSRF safe),
 *      reads the GitHub identity Supabase returns, stores it, revokes the
 *      Supabase session (we never keep its tokens) and sets our own signed
 *      member cookie.
 *
 * The member cookie carries only { user id, session version, expiry }, signed
 * with HMAC-SHA256. Identity (login, name, avatar) is always loaded from the
 * database, never from anything the browser sends. Signing out bumps the
 * session version, which revokes every outstanding cookie for that member.
 */
const crypto = require('node:crypto');

const MEMBER_COOKIE = 'sp_member';
const FLOW_COOKIE = 'sp_oauth';
const MEMBER_TTL_MS = 30 * 24 * 3600 * 1000;
const FLOW_TTL_MS = 10 * 60 * 1000;
const RETURN_RE = /^\/blog(?:\/[A-Za-z0-9_-]{1,80})?\/?$/;

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function createSigner(secret) {
  const key = crypto.createHash('sha256').update(String(secret)).digest();
  const mac = (purpose, data) => crypto.createHmac('sha256', key).update(`${purpose}.${data}`).digest('base64url');
  return {
    /** Signs a small JSON payload for one purpose (a token for one purpose is never valid for another). */
    sign(payload, purpose) {
      const data = b64url(JSON.stringify({ ...payload, t: payload.t || Date.now() }));
      return `${data}.${mac(purpose, data)}`;
    },
    verify(token, purpose) {
      if (typeof token !== 'string' || token.length > 4096) return null;
      const [data, sig] = token.split('.');
      if (!data || !sig) return null;
      const expected = Buffer.from(mac(purpose, data));
      const given = Buffer.from(sig);
      if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
      try { return JSON.parse(Buffer.from(data, 'base64url').toString('utf-8')); } catch { return null; }
    },
  };
}

function cookie(name, value, { maxAgeSec, path = '/', sameSite = 'Strict', secure }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', `SameSite=${sameSite}`, `Max-Age=${maxAgeSec}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function safeReturn(p) {
  const s = String(p || '');
  return RETURN_RE.test(s) ? s.replace(/\/$/, '') || '/blog' : '/blog';
}

/** Extracts a trustworthy GitHub identity from the Supabase user object returned by the token exchange. */
function githubIdentity(user) {
  if (!user || typeof user !== 'object' || !user.id) return null;
  const identities = Array.isArray(user.identities) ? user.identities : [];
  const gh = identities.find((i) => i && i.provider === 'github');
  const provider = (user.app_metadata && user.app_metadata.provider) || '';
  if (!gh && provider !== 'github') return null;
  const md = { ...(gh && gh.identity_data ? gh.identity_data : {}), ...(user.user_metadata || {}) };
  const login = String(md.user_name || md.preferred_username || '').trim();
  const githubId = Number(md.provider_id || md.sub || (gh && gh.id));
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(login) || !Number.isSafeInteger(githubId) || githubId <= 0) return null;
  const name = String(md.full_name || md.name || login).replace(/[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, 100) || login;
  const avatar = /^https:\/\/avatars\.githubusercontent\.com\/[^\s"'<>]+$/.test(String(md.avatar_url || ''))
    ? String(md.avatar_url) : `https://avatars.githubusercontent.com/u/${githubId}?v=4`;
  const verified = Boolean(user.email_confirmed_at || md.email_verified);
  const email = verified && typeof user.email === 'string' && user.email.length <= 254 ? user.email.toLowerCase() : null;
  return { id: user.id, github_id: githubId, github_login: login, display_name: name, avatar_url: avatar, email };
}

function createMemberAuth({ authUrl, apiKey, secret, publicSiteUrl, trustProxy, repo }) {
  const signer = createSigner(secret);
  const enabled = Boolean(authUrl && apiKey);
  const authBase = authUrl ? authUrl.replace(/\/+$/, '') : '';
  const memberCache = new Map(); // id -> { at, row }

  const isHttps = (req) => Boolean(req.socket.encrypted) || (trustProxy && req.headers['x-forwarded-proto'] === 'https');
  function origin(req) {
    if (publicSiteUrl) return publicSiteUrl.replace(/\/+$/, '');
    const host = String((trustProxy && req.headers['x-forwarded-host']) || req.headers.host || '').split(',')[0].trim();
    if (!/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host)) return null;
    return `${isHttps(req) ? 'https' : 'http'}://${host}`;
  }
  const readCookie = (req, name) => {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return ''; } }
    }
    return '';
  };

  async function authFetch(pathAndQuery, { method = 'POST', body, bearer } = {}) {
    const res = await fetch(`${authBase}${pathAndQuery}`, {
      method,
      headers: { apikey: apiKey, 'Content-Type': 'application/json', Accept: 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { ok: res.ok, status: res.status, data };
  }

  async function loadMember(id) {
    const hit = memberCache.get(id);
    if (hit && Date.now() - hit.at < 60000) return hit.row;
    const row = await repo.getMember(id);
    memberCache.set(id, { at: Date.now(), row });
    if (memberCache.size > 5000) memberCache.delete(memberCache.keys().next().value);
    return row;
  }

  return {
    enabled,
    signer,
    MEMBER_COOKIE,
    forget(id) { memberCache.delete(id); },

    /** Step 1: returns the redirect target and the flow cookie. */
    start(req, returnPath) {
      if (!enabled) return { error: 'GitHub sign-in is not configured on this server.' };
      const o = origin(req);
      if (!o) return { error: 'Cannot determine this site\'s address.' };
      const verifier = b64url(crypto.randomBytes(32));
      const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
      const flow = signer.sign({ v: verifier, r: safeReturn(returnPath), n: b64url(crypto.randomBytes(9)) }, 'oauth-flow');
      const q = new URLSearchParams({ provider: 'github', redirect_to: `${o}/auth/github/callback`, code_challenge: challenge, code_challenge_method: 's256' });
      return {
        location: `${authBase}/authorize?${q.toString()}`,
        cookie: cookie(FLOW_COOKIE, flow, { maxAgeSec: FLOW_TTL_MS / 1000, path: '/auth/github', sameSite: 'Lax', secure: isHttps(req) }),
      };
    },

    /** Step 2: exchanges the code. Always returns where to send the browser next, plus cookies. */
    async finish(req, query) {
      const clearFlow = cookie(FLOW_COOKIE, '', { maxAgeSec: 0, path: '/auth/github', sameSite: 'Lax', secure: isHttps(req) });
      const flow = signer.verify(readCookie(req, FLOW_COOKIE), 'oauth-flow');
      const back = (status) => `${flow ? flow.r : '/blog'}?discuss=${status}#discussion`;
      if (!enabled) return { location: back('signin-unavailable'), cookies: [clearFlow] };
      if (!flow || Date.now() - flow.t > FLOW_TTL_MS) return { location: back('signin-expired'), cookies: [clearFlow] };
      const code = String(query.get('code') || '');
      if (!code || code.length > 512) return { location: back(query.get('error') ? 'signin-cancelled' : 'signin-failed'), cookies: [clearFlow] };

      let session;
      try {
        const r = await authFetch('/token?grant_type=pkce', { body: { auth_code: code, code_verifier: flow.v } });
        if (!r.ok || !r.data || !r.data.user) return { location: back('signin-failed'), cookies: [clearFlow] };
        session = r.data;
      } catch {
        return { location: back('signin-failed'), cookies: [clearFlow] };
      }
      // We only need the identity: end the Supabase session right away so no refresh token lingers.
      if (session.access_token) authFetch('/logout?scope=local', { bearer: session.access_token }).catch(() => {});

      const identity = githubIdentity(session.user);
      if (!identity) return { location: back('signin-failed'), cookies: [clearFlow] };
      let member;
      try {
        member = await repo.upsertMember({ ...identity, last_login_at: new Date().toISOString() });
      } catch (e) {
        console.warn('[discussions] could not save member:', e.message);
        return { location: back('signin-failed'), cookies: [clearFlow] };
      }
      memberCache.delete(member.id);
      const token = signer.sign({ u: member.id, v: member.session_version || 1, x: Date.now() + MEMBER_TTL_MS }, 'member');
      return {
        location: back('signed-in'),
        cookies: [clearFlow, cookie(MEMBER_COOKIE, token, { maxAgeSec: MEMBER_TTL_MS / 1000, secure: isHttps(req) })],
      };
    },

    /** Returns the signed-in member row, or null (expired, tampered, revoked or unknown). */
    async member(req) {
      const raw = readCookie(req, MEMBER_COOKIE);
      if (!raw) return null;
      const p = signer.verify(raw, 'member');
      if (!p || typeof p.u !== 'string' || !(p.x > Date.now())) return null;
      const row = await loadMember(p.u);
      if (!row || (row.session_version || 1) !== p.v) return null;
      return row;
    },

    async signOut(req) {
      const m = await this.member(req).catch(() => null);
      if (m) {
        await repo.updateMember(m.id, { session_version: (m.session_version || 1) + 1 }).catch(() => {});
        memberCache.delete(m.id);
      }
      return cookie(MEMBER_COOKIE, '', { maxAgeSec: 0, secure: isHttps(req) });
    },
    hasCookie: (req) => Boolean(readCookie(req, MEMBER_COOKIE)),
  };
}

module.exports = { createMemberAuth, createSigner, githubIdentity, safeReturn };
