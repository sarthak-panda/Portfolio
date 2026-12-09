'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { createStore, byNewest } = require('./lib/store');
const { createCategories, resolvePostCategories, ID_RE: CATEGORY_ID_RE } = require('./lib/categories');
const sec = require('./lib/security');
const { createDiscussions } = require('./lib/discussions');

/* ==========================================================================
   Configuration
   ========================================================================== */
const PORT = Number(process.env.PORT) || 10000;
const HOST = '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';
const GITHUB_USER = process.env.GITHUB_USERNAME || 'sarthak-panda';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';

const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').trim();
const ADMIN_TOTP_SECRET = (process.env.ADMIN_TOTP_SECRET || '').replace(/\s+/g, '');
// Preferred: ADMIN_PASSWORD_HASH (see `npm run hash-password`).
// Back-compat: BLOG_ADMIN_PASSWORD is hashed in memory at startup.
let adminPasswordHash = process.env.ADMIN_PASSWORD_HASH || '';
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64');

const PUBLIC_DIR = path.join(__dirname, 'public');
const SEED_BLOGS_FILE = path.join(__dirname, 'seed', 'blogs.json');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const store = createStore({
  dataDir: DATA_DIR,
  seedFiles: [path.join(DATA_DIR, 'blogs.json'), SEED_BLOGS_FILE, path.join(__dirname, 'data', 'blogs.json')],
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseKey: process.env.SUPABASE_SERVICE_KEY,
  bucket: process.env.SUPABASE_BUCKET,
});

const categories = createCategories({
  dataDir: DATA_DIR,
  seedFile: path.join(__dirname, 'seed', 'categories.json'),
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseKey: process.env.SUPABASE_SERVICE_KEY,
});

const SESSION_COOKIE = 'sp_session';
const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;      // 12 h of inactivity
const SESSION_ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days hard limit
const CACHE_TTL_MS = 10 * 60 * 1000;
const LEETCODE_USER = process.env.LEETCODE_USERNAME || 'panda-sarthak';
const LEETCODE_GRAPHQL = process.env.LEETCODE_GRAPHQL_URL || 'https://leetcode.com/graphql';
const LEETCODE_TTL_MS = 30 * 60 * 1000;
const MAX_JSON_BYTES = 512 * 1024;
const MAX_UPLOAD_BYTES = 6 * 1024 * 1024;
const TRUST_PROXY = process.env.TRUST_PROXY ? process.env.TRUST_PROXY !== '0' : IS_PROD;

const sessions = sec.createSessionStore({ idleMs: SESSION_IDLE_MS, absoluteMs: SESSION_ABSOLUTE_MS });
const discussions = createDiscussions({ store, env: process.env, dataDir: DATA_DIR, trustProxy: TRUST_PROXY, ownerLogin: GITHUB_USER });
const loginLimiter = sec.createLoginLimiter();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

let githubCache = { data: null, fetchedAt: 0 };

/* ==========================================================================
   Security headers
   ========================================================================== */
// Cloudflare Turnstile (optional guest-comment check) needs its script + iframe origin.
const TURNSTILE = discussions.turnstile.enabled ? ' https://challenges.cloudflare.com' : '';
const CSP = [
  "default-src 'self'",
  `script-src 'self'${TURNSTILE}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https:",
  "connect-src 'self' https://api.github.com https://github-contributions-api.jogruber.de",
  ...(TURNSTILE ? [`frame-src${TURNSTILE}`] : []),
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

function setSecurityHeaders(req, res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

function isHttps(req) {
  return Boolean(req.socket.encrypted) || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https');
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || 'unknown';
}

/* ==========================================================================
   Blog storage
   ========================================================================== */
const isPublished = (p) => p.published !== false;

function slugify(text) {
  const base = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString('hex');
  return base ? `${base}-${suffix}` : `post-${suffix}`;
}

function estimateReadTime(content) {
  const words = String(content || '').replace(/\$\$[\s\S]*?\$\$/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  return `${Math.max(1, Math.round(words / 200))} min read`;
}

function sanitizeTags(rawTags) {
  const list = Array.isArray(rawTags) ? rawTags : String(rawTags || '').split(',');
  return list.map((t) => String(t).trim().slice(0, 24)).filter(Boolean).slice(0, 6);
}

/** Only our own uploads or absolute https images may be used as a cover. */
function sanitizeImageUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return '';
  if (/^\/uploads\/[a-f0-9]{24}\.(png|jpg|webp|gif)$/.test(url)) return url;
  if (/^https:\/\/[^\s"'<>]+$/i.test(url) && url.length < 500) return url;
  return '';
}

function normalizePostInput(body) {
  const title = String(body.title || '').trim().slice(0, 140);
  const content = String(body.content || '').trim();
  if (!title || !content) return { error: 'Title and content are required' };
  const plain = content.replace(/```[\s\S]*?```/g, ' ').replace(/\$\$[\s\S]*?\$\$/g, ' ').replace(/[#`*_>\-\n$!\[\]()]+/g, ' ').replace(/\s+/g, ' ').trim();
  return {
    value: {
      title,
      content,
      summary: String(body.summary || '').trim().slice(0, 240) || plain.slice(0, 160),
      tags: sanitizeTags(body.tags),
      readTime: String(body.readTime || '').trim().slice(0, 24) || estimateReadTime(content),
      coverImage: sanitizeImageUrl(body.coverImage),
      published: body.published !== false,
      // comments: open | closed (read-only) | hidden. Omitted = keep the post's current setting.
      ...(['open', 'closed', 'hidden'].includes(body.discussion) ? { discussion: body.discussion } : {}),
      // Discovery fields. Each is only set when supplied, so older clients and old backups keep working.
      ...(body.categories !== undefined ? { categories: sanitizeCategoryIds(body.categories) } : {}),
      ...(typeof body.featured === 'boolean' ? { featured: body.featured } : {}),
      ...(body.featuredOrder !== undefined ? { featuredOrder: sanitizeFeaturedOrder(body.featuredOrder) } : {}),
    },
  };
}

function sanitizeCategoryIds(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(',');
  return [...new Set(list.map((c) => String(c).trim()).filter((c) => CATEGORY_ID_RE.test(c)))].slice(0, 8);
}

function sanitizeFeaturedOrder(raw) {
  if (raw === null || raw === '') return null;
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= 1 && n <= 999 ? n : null;
}

/** Drops category ids that are not in the registry (used on admin writes). */
async function knownCategoryIds(ids) {
  if (!Array.isArray(ids)) return ids;
  const known = new Set((await categories.list()).map((c) => c.id));
  return ids.filter((id) => known.has(id));
}

const pruneUploads = () => store.pruneImages(7 * 24 * 60 * 60 * 1000).catch(() => {});

/* ==========================================================================
   HTTP helpers
   ========================================================================== */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBody(req, MAX_JSON_BYTES);
  try {
    const raw = buf.toString('utf-8').trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error('INVALID_JSON');
  }
}

/** Sends a buffer, gzip-compressed when the client accepts it and it is worth it. */
function sendBuffer(res, status, headers, buf) {
  const accept = String((res.req && res.req.headers['accept-encoding']) || '');
  if (buf.length > 1024 && /\bgzip\b/.test(accept)) {
    return zlib.gzip(buf, { level: 6 }, (err, out) => {
      if (err) { res.writeHead(status, headers); return res.end(buf); }
      res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': out.length });
      res.end(out);
    });
  }
  res.writeHead(status, { ...headers, 'Content-Length': buf.length });
  return res.end(buf);
}

function sendJson(res, status, obj, extraHeaders = {}) {
  sendBuffer(res, status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  }, Buffer.from(JSON.stringify(obj)));
}

function parseCookies(req) {
  const map = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key) {
      try { map[key] = decodeURIComponent(part.slice(idx + 1).trim()); } catch { /* ignore */ }
    }
  }
  return map;
}

function sessionCookie(value, maxAgeSec, req) {
  const parts = [`${SESSION_COOKIE}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (isHttps(req)) parts.push('Secure');
  return parts.join('; ');
}

const getSessionId = (req) => parseCookies(req)[SESSION_COOKIE] || '';
const isAdmin = (req) => sessions.validate(getSessionId(req));

/** CSRF defence in depth: custom header + same-origin check on every state-changing request. */
function passesCsrf(req, expected = 'sp-admin') {
  if (req.headers['x-requested-with'] !== expected) return false;
  const origin = req.headers.origin;
  if (origin) {
    try {
      const host = req.headers['x-forwarded-host'] && TRUST_PROXY ? req.headers['x-forwarded-host'] : req.headers.host;
      if (new URL(origin).host !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.length > 6 && /^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return 'gif';
  return null;
}

const escapeAttr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* ==========================================================================
   Live GitHub proxy
   ========================================================================== */
async function fetchJson(url, headers = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

/* ---------- LeetCode (live solved count, proxied + cached; browsers can't call it directly) ---------- */
let leetcodeCache = { data: null, fetchedAt: 0 };

function parseLeetCode(json) {
  const user = json && json.data && json.data.matchedUser;
  const totals = json && json.data && json.data.allQuestionsCount;
  if (!user || !Array.isArray(totals)) throw new Error('unexpected LeetCode payload');
  const pick = (arr, d) => {
    const row = (arr || []).find((r) => r.difficulty === d);
    return row ? Number(row.count) || 0 : 0;
  };
  const solvedArr = user.submitStatsGlobal && user.submitStatsGlobal.acSubmissionNum;
  const solved = { all: pick(solvedArr, 'All'), easy: pick(solvedArr, 'Easy'), medium: pick(solvedArr, 'Medium'), hard: pick(solvedArr, 'Hard') };
  const total = { all: pick(totals, 'All'), easy: pick(totals, 'Easy'), medium: pick(totals, 'Medium'), hard: pick(totals, 'Hard') };
  if (!total.all) throw new Error('LeetCode total missing');
  return {
    live: true,
    username: LEETCODE_USER,
    solved,
    total,
    percent: Math.round((solved.all / total.all) * 1000) / 10,
    ranking: user.profile && user.profile.ranking ? Number(user.profile.ranking) : null,
    updatedAt: new Date().toISOString(),
  };
}

async function getLeetCodeData() {
  const now = Date.now();
  if (leetcodeCache.data && now - leetcodeCache.fetchedAt < LEETCODE_TTL_MS) return leetcodeCache.data;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(LEETCODE_GRAPHQL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Referer: 'https://leetcode.com',
        'User-Agent': 'Mozilla/5.0 (compatible; sarthak-panda-portfolio)',
      },
      body: JSON.stringify({
        query: `query stats($username: String!) {
          allQuestionsCount { difficulty count }
          matchedUser(username: $username) {
            profile { ranking }
            submitStatsGlobal { acSubmissionNum { difficulty count } }
          }
        }`,
        variables: { username: LEETCODE_USER },
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from LeetCode`);
    const payload = parseLeetCode(await res.json());
    leetcodeCache = { data: payload, fetchedAt: now };
    return payload;
  } catch (err) {
    if (leetcodeCache.data) return { ...leetcodeCache.data, stale: true }; // serve last good value
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

/* Contribution history: every year the account has data for (so the UI can switch years), falling back to the last 12 months. */
async function fetchContributions() {
  const headers = { 'User-Agent': 'sarthak-panda-portfolio' };
  const base = `https://github-contributions-api.jogruber.de/v4/${GITHUB_USER}`;
  try {
    const all = await fetchJson(`${base}?y=all`, headers);
    if (all && Array.isArray(all.contributions) && all.contributions.length > 300) return all;
  } catch { /* fall through to the last-year request */ }
  return fetchJson(`${base}?y=last`, headers);
}

function describeEvent(ev) {
  const p = ev.payload || {};
  const short = (t) => String(t || '').split('\n')[0].trim();
  switch (ev.type) {
    case 'PushEvent': {
      const msg = Array.isArray(p.commits) && p.commits.length ? short(p.commits[p.commits.length - 1].message) : '';
      const n = Number(p.size) || (Array.isArray(p.commits) ? p.commits.length : 0);
      return msg ? `${msg}${n > 1 ? ` (+${n - 1} more)` : ''}` : `Pushed ${n || ''} commit${n === 1 ? '' : 's'}`.replace('  ', ' ').trim();
    }
    case 'CreateEvent': return p.ref_type === 'repository' ? 'Created repository' : `Created ${p.ref_type || 'branch'}${p.ref ? ` ${p.ref}` : ''}`;
    case 'DeleteEvent': return `Deleted ${p.ref_type || 'branch'}${p.ref ? ` ${p.ref}` : ''}`;
    case 'PullRequestEvent': {
      const pr = p.pull_request || {};
      const verb = p.action === 'closed' && pr.merged ? 'Merged' : (p.action ? p.action[0].toUpperCase() + p.action.slice(1) : 'Updated');
      return `${verb} PR #${pr.number || p.number || ''}${pr.title ? `: ${short(pr.title)}` : ''}`.replace('# ', ' ').trim();
    }
    case 'PullRequestReviewEvent': return 'Reviewed a pull request';
    case 'IssuesEvent': return `${p.action ? p.action[0].toUpperCase() + p.action.slice(1) : 'Updated'} issue${p.issue && p.issue.title ? `: ${short(p.issue.title)}` : ''}`;
    case 'IssueCommentEvent': return 'Commented on an issue';
    case 'WatchEvent': return 'Starred this repository';
    case 'ForkEvent': return 'Forked this repository';
    case 'ReleaseEvent': return `Released ${p.release && p.release.tag_name ? p.release.tag_name : 'a new version'}`;
    default: return ev.type.replace(/Event$/, '');
  }
}

async function getGitHubData() {
  const now = Date.now();
  if (githubCache.data && now - githubCache.fetchedAt < CACHE_TTL_MS) {
    return githubCache.data;
  }

  const ghHeaders = {
    'User-Agent': 'sarthak-panda-portfolio',
    'Accept': 'application/vnd.github+json',
  };
  if (GITHUB_TOKEN) {
    ghHeaders.Authorization = `Bearer ${GITHUB_TOKEN}`;
  }

  const [profileRes, reposRes, eventsRes, contribRes] = await Promise.allSettled([
    fetchJson(`https://api.github.com/users/${GITHUB_USER}`, ghHeaders),
    fetchJson(`https://api.github.com/users/${GITHUB_USER}/repos?sort=updated&per_page=8`, ghHeaders),
    fetchJson(`https://api.github.com/users/${GITHUB_USER}/events/public?per_page=15`, ghHeaders),
    fetchContributions(),
  ]);

  const profile = profileRes.status === 'fulfilled'
    ? {
        login: profileRes.value.login || GITHUB_USER,
        publicRepos: profileRes.value.public_repos ?? 0,
        followers: profileRes.value.followers ?? 0,
        htmlUrl: profileRes.value.html_url || `https://github.com/${GITHUB_USER}`,
      }
    : { login: GITHUB_USER, publicRepos: 0, followers: 0, htmlUrl: `https://github.com/${GITHUB_USER}` };

  const repos = reposRes.status === 'fulfilled' && Array.isArray(reposRes.value)
    ? reposRes.value
        .filter((r) => !r.fork)
        .slice(0, 6)
        .map((r) => ({
          name: r.name,
          description: r.description || '',
          language: r.language || 'Code',
          stars: r.stargazers_count || 0,
          updatedAt: r.updated_at,
          url: r.html_url,
        }))
    : [];

  const events = eventsRes.status === 'fulfilled' && Array.isArray(eventsRes.value)
    ? eventsRes.value.slice(0, 8).map((ev) => {
        const repoName = (ev.repo && ev.repo.name) ? ev.repo.name.replace(`${GITHUB_USER}/`, '') : 'repository';
        const repoUrl = ev.repo ? `https://github.com/${ev.repo.name}` : `https://github.com/${GITHUB_USER}`;
        const summary = describeEvent(ev);
        return {
          type: ev.type,
          repo: repoName,
          url: repoUrl,
          summary: summary.slice(0, 80),
          createdAt: ev.created_at,
        };
      })
    : [];

  let contributions = null;
  if (contribRes.status === 'fulfilled' && contribRes.value && Array.isArray(contribRes.value.contributions)) {
    const days = contribRes.value.contributions
      .filter((d) => d && typeof d.date === 'string')
      .map((d) => ({ date: d.date, count: Number(d.count) || 0 }));
    const cutoff = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
    contributions = { total: days.reduce((acc, d) => acc + (d.date > cutoff ? d.count : 0), 0), days };
  }

  const payload = {
    username: GITHUB_USER,
    fetchedAt: new Date().toISOString(),
    live: Boolean(contributions || events.length || repos.length),
    profile,
    repos,
    events,
    contributions,
  };

  githubCache = { data: payload, fetchedAt: now };
  return payload;
}


/* ==========================================================================
   Static files & page routes
   ========================================================================== */
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.xml']);
const gzCache = new Map();

function sendFile(req, res, filePath, extraHeaders = {}) {
  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const etag = `W/"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=86400',
      ETag: etag,
      ...extraHeaders,
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const accept = String(req.headers['accept-encoding'] || '');
    if (COMPRESSIBLE.has(ext) && stats.size > 1024 && /\bgzip\b/.test(accept)) {
      const hit = gzCache.get(filePath);
      const send = (gz) => {
        res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': gz.length });
        res.end(req.method === 'HEAD' ? undefined : gz);
      };
      if (hit && hit.etag === etag) return send(hit.gz);
      return fs.readFile(filePath, (e2, raw) => {
        if (e2) { res.writeHead(500); return res.end(); }
        zlib.gzip(raw, { level: 9 }, (e3, gz) => {
          if (e3) { res.writeHead(200, headers); return res.end(raw); }
          gzCache.set(filePath, { etag, gz });
          send(gz);
        });
      });
    }
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

/* Asset versioning: index.html is rewritten so every first-party script/style/three.js URL carries ?v=<hash of mtimes+sizes>.
   Versioned URLs are cached for a year (immutable), so repeat visits and the preloader's warm-up cost no network at all. */
const VERSIONED = ['theme-init.js', 'styles.css', 'common.js', 'app.js', 'immersive.js', 'preload.js', 'vendor/three/three.module.min.js'];
let indexCache = null;
function renderIndex() {
  const sig = [];
  for (const f of [...VERSIONED, 'index.html']) {
    try { const st = fs.statSync(path.join(PUBLIC_DIR, f)); sig.push(`${f}:${st.size}:${Math.floor(st.mtimeMs)}`); } catch { sig.push(f); }
  }
  const key = sig.join('|');
  if (indexCache && indexCache.key === key) return indexCache;
  const v = crypto.createHash('sha1').update(key).digest('hex').slice(0, 10);
  let html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  for (const f of VERSIONED) {
    const esc = f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    html = html.replace(new RegExp(`((?:src|href)=")/?(${esc})(")`, 'g'), `$1/$2?v=${v}$3`);
  }
  indexCache = { key, v, html: Buffer.from(html), etag: `W/"i-${v}"` };
  return indexCache;
}

function serveIndex(req, res) {
  let page;
  try { page = renderIndex(); } catch { return sendFile(req, res, path.join(PUBLIC_DIR, 'index.html')); }
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ETag: page.etag };
  if (req.headers['if-none-match'] === page.etag) { res.writeHead(304, headers); return res.end(); }
  return sendBuffer(res, 200, headers, req.method === 'HEAD' ? Buffer.alloc(0) : page.html);
}

function serveStatic(req, res, urlPath) {
  if (urlPath === '/' || urlPath === '/index.html') return serveIndex(req, res);
  if (/[?&]v=[0-9a-f]{6,}/.test(req.url || '') && VERSIONED.includes(urlPath.replace(/^\//, ''))) {
    return sendFile(req, res, path.resolve(PUBLIC_DIR, '.' + urlPath), { 'Cache-Control': 'public, max-age=31536000, immutable' });
  }
  let cleanPath;
  try { cleanPath = decodeURIComponent(urlPath); } catch { cleanPath = '/'; }
  const target = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, target);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  sendFile(req, res, resolved);
}

function serveNotFoundPage(res) {
  fs.readFile(path.join(PUBLIC_DIR, '404.html'), (err, data) => {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(err ? 'Not Found' : data);
  });
}

/** JSON that is safe to embed inside a <script type="application/json"> block. */
const embedJson = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const LIST_PAGE_SIZE = 12;
const HOME_LATEST_SIZE = 6;
const FEATURED_MAX = 6;

/** Summaries (no bodies) with comment counts and resolved category ids, newest first. */
async function indexedPosts({ includeDrafts = false } = {}) {
  const [counts, registry, summaries] = await Promise.all([discussions.counts(), categories.list(), store.summaries()]);
  const posts = summaries.filter((p) => includeDrafts || isPublished(p)).map((p) => {
    const { ids, auto } = resolvePostCategories(p, registry);
    const out = { ...p, categories: ids };
    if (includeDrafts) out.categoriesAuto = auto;
    if (counts && p.discussion !== 'hidden') out.commentCount = counts.get(p.id) || 0;
    return out;
  });
  return { posts, registry };
}

/** Cursor = "<createdAt>~<id>" (older clients may send a bare ISO date, which still works). */
function afterCursor(posts, before) {
  const [iso, id] = String(before).split('~');
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return posts;
  return posts.filter((p) => {
    const pt = new Date(p.createdAt).getTime();
    return pt < t || (id !== undefined && pt === t && p.id > id);
  });
}

/** Filters / pages the in-memory index. Cheap enough to run per request even with thousands of posts. */
async function queryPosts({ q = '', tag = '', category = '', exclude = [], limit = 0, before = '', includeDrafts = false }) {
  const { posts: all, registry } = await indexedPosts({ includeDrafts });
  let posts = all;
  const tags = [...new Set(posts.flatMap((p) => p.tags || []))].sort((a, b) => a.localeCompare(b));
  if (tag) posts = posts.filter((p) => (p.tags || []).includes(tag));
  if (category) posts = posts.filter((p) => p.categories.includes(category));
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (terms.length) {
    const names = new Map(registry.map((c) => [c.id, c.name]));
    posts = posts.filter((p) => {
      const hay = `${p.title} ${p.summary || ''} ${(p.tags || []).join(' ')} ${p.categories.map((id) => names.get(id)).join(' ')}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }
  if (exclude.length) { const ex = new Set(exclude); posts = posts.filter((p) => !ex.has(p.id)); }
  const total = posts.length;
  if (before) posts = afterCursor(posts, before);
  let next = null;
  if (limit > 0 && posts.length > limit) {
    posts = posts.slice(0, limit);
    const last = posts[posts.length - 1];
    next = `${last.createdAt}~${last.id}`;
  }
  return { posts, next, total, tags };
}

const readMinutes = (p) => { const m = String(p.readTime || '').match(/\d+/); return m ? Number(m[0]) : 0; };

/**
 * Optional editorial shelves. Each one only appears when enough real posts qualify, so the
 * page grows new sections by itself as more is published (and never pads them).
 */
const SECTION_DEFS = [
  {
    id: 'deep-dives', title: 'Deep dives', description: 'Longer pieces worth setting time aside for.', min: 2, max: 8,
    pick: (posts) => posts.filter((p) => readMinutes(p) >= 10),
  },
  {
    id: 'recently-updated', title: 'Recently updated', description: 'Revised since they were first published.', min: 2, max: 6,
    pick: (posts) => posts
      .filter((p) => new Date(p.updatedAt) - new Date(p.createdAt) > 3 * 86400000)
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)),
  },
];
const COLLECTION_MIN = 4; // a category gets its own shelf once it holds this many posts

/** Everything the discovery page needs besides the paged lists: featured, categories, topics, shelves. */
async function discover() {
  const { posts, registry } = await indexedPosts();
  const curated = posts.filter((p) => p.featured === true)
    .sort((a, b) => (a.featuredOrder ?? 1e9) - (b.featuredOrder ?? 1e9) || byNewest(a, b));
  let featured;
  let featuredMode;
  if (curated.length) {
    featured = curated.slice(0, FEATURED_MAX);
    featuredMode = 'curated';
  } else {
    // Nothing hand-picked: spotlight the newest writing, preferring posts that have a cover image.
    const n = posts.length >= 9 ? 3 : posts.length >= 5 ? 2 : posts.length ? 1 : 0;
    const pool = posts.slice(0, Math.max(n * 2, 4));
    featured = [...pool.filter((p) => p.coverImage), ...pool.filter((p) => !p.coverImage)].slice(0, n).sort(byNewest);
    featuredMode = 'auto';
  }

  const cats = registry.map((c) => ({
    id: c.id, name: c.name, description: c.description || '', icon: c.icon || '',
    count: posts.filter((p) => p.categories.includes(c.id)).length,
  })).filter((c) => c.count > 0);

  const tagCount = new Map();
  for (const p of posts) for (const t of p.tags || []) tagCount.set(t, (tagCount.get(t) || 0) + 1);
  const tags = [...tagCount].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const sections = [];
  for (const def of SECTION_DEFS) {
    const picked = def.pick(posts);
    if (picked.length >= def.min) sections.push({ id: def.id, title: def.title, description: def.description, posts: picked.slice(0, def.max) });
  }
  const shelved = [];
  for (const c of [...cats].sort((a, b) => b.count - a.count).filter((c) => c.count >= COLLECTION_MIN)) {
    if (shelved.length >= 2) break;
    const inCat = posts.filter((p) => p.categories.includes(c.id)).slice(0, 8);
    // skip a collection that would mostly repeat one already shown (e.g. two categories that share the same posts)
    if (shelved.some((prev) => inCat.filter((p) => prev.has(p.id)).length / inCat.length > 0.6)) continue;
    shelved.push(new Set(inCat.map((p) => p.id)));
    sections.push({ id: `category-${c.id}`, title: `More in ${c.name}`, description: c.description, category: c.id, posts: inCat });
  }

  return { total: posts.length, featured, featuredMode, categories: cats, tags, sections };
}

/** Initial data for the /blog discovery page: the discover payload plus the first page of Latest. */
async function discoverBoot() {
  const d = await discover();
  const latest = await queryPosts({ limit: HOME_LATEST_SIZE, exclude: d.featured.map((p) => p.id) });
  return { discover: d, latest: { posts: latest.posts, next: latest.next, total: latest.total } };
}

/** Category ids that posts reference explicitly but that are no longer in the registry. */
async function orphanCategoryRefs(registry) {
  if (!categories.available) return { ids: [], posts: 0 };
  const known = new Set(registry.map((c) => c.id));
  const ids = new Set();
  let posts = 0;
  for (const p of await store.summaries()) {
    const gone = Array.isArray(p.categories) ? p.categories.filter((c) => !known.has(c)) : [];
    if (gone.length) { posts += 1; gone.forEach((c) => ids.add(c)); }
  }
  return { ids: [...ids], posts };
}

/** A full post with its resolved categories (and, for the admin, whether they were derived from tags). */
async function withCategories(post, { admin = false } = {}) {
  const registry = await categories.list();
  const { ids, auto } = resolvePostCategories(post, registry);
  return { ...post, categories: ids, ...(admin ? { categoriesAuto: auto } : {}), categoryNames: Object.fromEntries(registry.filter((c) => ids.includes(c.id)).map((c) => [c.id, c.name])) };
}

async function servePostPage(req, res, postId) {
  let html;
  try { html = await fs.promises.readFile(path.join(PUBLIC_DIR, 'blog.html'), 'utf-8'); } catch { return serveNotFoundPage(res); }
  let post = null;
  let boot;
  try {
    if (postId) {
      post = await store.get(postId);
      if (!post || !isPublished(post)) return serveNotFoundPage(res);
      const counts = await discussions.counts();
      boot = { post: { ...(await withCategories(post)), published: true, ...(counts && post.discussion !== 'hidden' ? { commentCount: counts.get(post.id) || 0 } : {}) } };
    } else {
      boot = await discoverBoot();
    }
  } catch (e) {
    console.warn('[blog] page data unavailable:', e.message); // page still renders; client fetches
  }
  let out = html;
  if (post) {
    const title = `${post.title} | Sarthak Panda`;
    out = out
      .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeAttr(title)}</title>`)
      .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${escapeAttr(post.summary)}" />`)
      .replace('</head>', () => [
        `  <meta property="og:type" content="article" />`,
        `  <meta property="og:title" content="${escapeAttr(post.title)}" />`,
        `  <meta property="og:description" content="${escapeAttr(post.summary)}" />`,
        post.coverImage ? `  <meta property="og:image" content="${escapeAttr(post.coverImage)}" />` : '',
        `  <meta name="twitter:card" content="${post.coverImage ? 'summary_large_image' : 'summary'}" />`,
        '</head>',
      ].filter(Boolean).join('\n'));
  }
  if (boot) out = out.replace('</head>', () => `  <script type="application/json" id="blog-boot">${embedJson(boot)}</script>\n</head>`);
  sendBuffer(res, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, Buffer.from(out));
}

/* ==========================================================================
   Request handler
   ========================================================================== */
const adminConfigured = () => Boolean(adminPasswordHash);

async function handleLogin(req, res) {
  const ip = clientIp(req);
  const wait = loginLimiter.retryAfter(ip);
  if (wait > 0) {
    return sendJson(res, 429, { error: 'Too many attempts. Please try again later.', retryAfter: wait }, { 'Retry-After': String(wait) });
  }
  if (!adminConfigured()) {
    return sendJson(res, 503, { error: 'Sign-in is not configured on this server.' });
  }

  const started = Date.now();
  let body;
  try { body = await readJsonBody(req); } catch { return sendJson(res, 400, { error: 'Invalid request' }); }

  const username = String(body.username || '');
  const password = String(body.password || '').slice(0, 512);
  const userOk = sec.safeEqualText(username.trim().toLowerCase(), ADMIN_USERNAME.toLowerCase());
  // Always run scrypt so timing does not reveal whether the username exists.
  const passOk = await sec.verifyPassword(password, userOk ? adminPasswordHash : DUMMY_HASH);
  // Only check (and consume) the one-time code once username + password are correct.
  let totpOk = true;
  if (ADMIN_TOTP_SECRET && userOk && passOk) totpOk = sec.verifyTotp(ADMIN_TOTP_SECRET, body.code);

  // Uniform minimum latency for every attempt.
  const elapsed = Date.now() - started;
  if (elapsed < 700) await new Promise((r) => setTimeout(r, 700 - elapsed));

  if (!(userOk && passOk && totpOk)) {
    loginLimiter.fail(ip);
    const needsCode = ADMIN_TOTP_SECRET && userOk && passOk && !totpOk;
    return sendJson(res, 401, {
      error: needsCode ? 'That verification code is not valid.' : 'Incorrect credentials.',
      field: needsCode ? 'code' : undefined,
    });
  }

  loginLimiter.success(ip);
  sessions.destroy(getSessionId(req));
  const sid = sessions.create();
  return sendJson(res, 200, { authenticated: true }, { 'Set-Cookie': sessionCookie(sid, SESSION_ABSOLUTE_MS / 1000, req) });
}

const discussionCtx = { sendJson, passesCsrf, isAdmin, clientIp };

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(req, res);
  const urlPath = (req.url || '/').split('?')[0];
  const method = req.method || 'GET';

  try {
    if (urlPath === '/health' && method === 'GET') {
      const [storage, discussionStorage] = await Promise.all([store.health(), discussions.health()]);
      return sendJson(res, 200, { status: 'ok', uptime: Math.round(process.uptime()), storage, categories: categories.health(), discussions: { backend: discussions.storage, ...discussionStorage } }); // always 200 so the host does not restart us over a DB blip
    }

    if (urlPath === '/api/github' && method === 'GET') {
      try {
        return sendJson(res, 200, await getGitHubData(), { 'Cache-Control': 'public, max-age=180' });
      } catch {
        return sendJson(res, 502, { error: 'GitHub fetch failed', live: false });
      }
    }

    if (urlPath === '/api/leetcode' && method === 'GET') {
      try {
        return sendJson(res, 200, await getLeetCodeData(), { 'Cache-Control': 'public, max-age=300' });
      } catch {
        return sendJson(res, 502, { live: false, error: 'LeetCode fetch failed' });
      }
    }

    /* ---------- Auth ---------- */
    if (urlPath === '/api/auth/status' && method === 'GET') {
      return sendJson(res, 200, {
        authenticated: isAdmin(req),
        configured: adminConfigured(),
        totpRequired: Boolean(ADMIN_TOTP_SECRET),
      });
    }
    if (urlPath === '/api/auth/login' && method === 'POST') {
      if (!passesCsrf(req)) return sendJson(res, 403, { error: 'Forbidden' });
      return handleLogin(req, res);
    }
    if (urlPath === '/api/auth/logout' && method === 'POST') {
      if (!passesCsrf(req)) return sendJson(res, 403, { error: 'Forbidden' });
      sessions.destroy(getSessionId(req));
      return sendJson(res, 200, { authenticated: false }, { 'Set-Cookie': sessionCookie('', 0, req) });
    }

    /* ---------- Public blog API ---------- */
    if (urlPath === '/api/blogs' && method === 'GET') {
      const sp = new URL(req.url, 'http://x').searchParams;
      const limit = Math.min(50, Math.max(0, parseInt(sp.get('limit') || '0', 10) || 0));
      const exclude = String(sp.get('exclude') || '').split(',').filter((id) => /^[a-zA-Z0-9_-]{1,80}$/.test(id)).slice(0, FEATURED_MAX * 2);
      try {
        const result = await queryPosts({
          q: String(sp.get('q') || '').slice(0, 120), tag: sp.get('tag') || '', category: sp.get('category') || '', exclude, limit, before: sp.get('before') || '',
        });
        return sendJson(res, 200, result, { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=300' });
      } catch {
        return sendJson(res, 503, { error: 'Blog storage is temporarily unavailable' }, { 'Retry-After': '5' });
      }
    }

    if (urlPath === '/api/blog/discover' && method === 'GET') {
      try {
        return sendJson(res, 200, await discover(), { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=300' });
      } catch {
        return sendJson(res, 503, { error: 'Blog storage is temporarily unavailable' }, { 'Retry-After': '5' });
      }
    }

    const blogMatch = urlPath.match(/^\/api\/blogs\/([a-zA-Z0-9_-]+)$/);
    if (blogMatch && method === 'GET') {
      let post;
      try { post = await store.get(blogMatch[1]); } catch { return sendJson(res, 503, { error: 'Blog storage is temporarily unavailable' }, { 'Retry-After': '5' }); }
      if (!post || (!isPublished(post) && !isAdmin(req))) return sendJson(res, 404, { error: 'Post not found' });
      const admin = isAdmin(req);
      return sendJson(res, 200, { post: { ...(await withCategories(post, { admin })), published: isPublished(post) } }, isPublished(post) && !admin ? { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=300' } : {});
    }

    /* ---------- Admin API (authenticated) ---------- */
    const isAdminRoute = urlPath.startsWith('/api/admin/') ||
      (urlPath === '/api/blogs' && method === 'POST') || (blogMatch && (method === 'PUT' || method === 'DELETE'));

    if (isAdminRoute) {
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Unauthorized' });
      if (method !== 'GET' && !passesCsrf(req)) return sendJson(res, 403, { error: 'Forbidden' });
    }

    if (urlPath === '/api/admin/blogs' && method === 'GET') {
      const posts = (await queryPosts({ includeDrafts: true })).posts;
      return sendJson(res, 200, { posts });
    }

    /* ---------- Categories + featured (admin) ---------- */
    if (urlPath === '/api/admin/categories' && method === 'GET') {
      const [registry, { posts }] = await Promise.all([categories.list(), indexedPosts({ includeDrafts: true })]);
      const list = registry.map((c) => {
        const inCat = posts.filter((p) => p.categories.includes(c.id));
        return { ...c, published: inCat.filter(isPublished).length, drafts: inCat.filter((p) => !isPublished(p)).length };
      });
      return sendJson(res, 200, { categories: list, icons: categories.ICONS, available: categories.available, backend: categories.backend, orphans: await orphanCategoryRefs(registry) });
    }
    if (urlPath === '/api/admin/categories' && method === 'POST') {
      let body;
      try { body = await readJsonBody(req); } catch { return sendJson(res, 400, { error: 'Invalid request' }); }
      try { return sendJson(res, 201, { category: await categories.create(body) }); }
      catch (e) { return sendJson(res, e.status || 503, { error: e.status ? e.message : 'Could not save: storage unavailable.' }); }
    }
    const catMatch = urlPath.match(/^\/api\/admin\/categories\/([a-z0-9-]{1,40})$/);
    if (catMatch && method === 'PUT') {
      let body;
      try { body = await readJsonBody(req); } catch { return sendJson(res, 400, { error: 'Invalid request' }); }
      try {
        const category = await categories.update(catMatch[1], body);
        return category ? sendJson(res, 200, { category }) : sendJson(res, 404, { error: 'Category not found' });
      } catch (e) { return sendJson(res, e.status || 503, { error: e.status ? e.message : 'Could not save: storage unavailable.' }); }
    }
    if (catMatch && method === 'DELETE') {
      // Registry first, then associations: if the cleanup fails, the leftover ids are harmless (unknown ids are
      // ignored everywhere) and show up as orphans in the admin, where one click removes them.
      let removed;
      try { removed = await categories.remove(catMatch[1]); } catch (e) { return sendJson(res, e.status || 503, { error: e.status ? e.message : 'Storage unavailable. Try again.' }); }
      if (!removed) return sendJson(res, 404, { error: 'Category not found' });
      try {
        const r = await store.stripCategories([catMatch[1]]);
        return sendJson(res, 200, { deleted: catMatch[1], postsUpdated: r.updated });
      } catch (e) {
        return sendJson(res, 200, { deleted: catMatch[1], postsUpdated: e.updated || 0, cleanupPending: true, warning: 'Category deleted, but some posts still reference it. Use “Clean up” on the Categories page to finish.' });
      }
    }
    if (urlPath === '/api/admin/categories/reconcile' && method === 'POST') {
      if (!categories.available) return sendJson(res, 503, { error: 'Categories table is missing: run the categories migration first.' });
      const { ids } = await orphanCategoryRefs(await categories.list());
      try {
        const r = await store.stripCategories(ids);
        return sendJson(res, 200, { removedIds: ids, postsUpdated: r.updated });
      } catch (e) {
        return sendJson(res, 503, { error: e.partial ? `${e.failed.length} post(s) could not be updated. Try again.` : 'Storage unavailable. Try again.', postsUpdated: e.updated || 0 });
      }
    }
    const featMatch = urlPath.match(/^\/api\/admin\/blogs\/([a-zA-Z0-9_-]+)\/featured$/);
    if (featMatch && method === 'PUT') {
      let body;
      try { body = await readJsonBody(req); } catch { return sendJson(res, 400, { error: 'Invalid request' }); }
      let post;
      try { post = await store.get(featMatch[1]); } catch { return sendJson(res, 503, { error: 'Storage unavailable. Try again.' }); }
      if (!post) return sendJson(res, 404, { error: 'Post not found' });
      const featured = body.featured === true;
      let order = featured ? sanitizeFeaturedOrder(body.featuredOrder ?? post.featuredOrder ?? null) : null;
      if (featured && order === null) {
        // new picks go to the end of the current list (drafts included, so a scheduled draft keeps its slot)
        const all = await store.summaries();
        order = Math.min(999, all.reduce((m, p) => (p.featured === true && p.id !== post.id ? Math.max(m, p.featuredOrder || 0) : m), 0) + 1);
      }
      const next = { ...post, featured, featuredOrder: order };
      try { await store.update(next); } catch { return sendJson(res, 503, { error: 'Storage unavailable. Try again.' }); }
      return sendJson(res, 200, { id: post.id, featured: next.featured, featuredOrder: next.featuredOrder });
    }
    if (urlPath === '/api/admin/featured/order' && method === 'PUT') {
      let body;
      try { body = await readJsonBody(req); } catch { return sendJson(res, 400, { error: 'Invalid request' }); }
      const raw = Array.isArray(body.ids) ? body.ids.map(String).filter((id) => /^[a-zA-Z0-9_-]{1,80}$/.test(id)) : [];
      const ids = [...new Set(raw)].slice(0, 100);
      if (!ids.length) return sendJson(res, 400, { error: 'Send the featured post ids in order.' });
      // The whole list is sent every time, so repeating a request (e.g. after a failure) converges on the same order.
      const featuredIds = new Set((await store.summaries()).filter((p) => p.featured === true).map((p) => p.id));
      const unknown = ids.filter((id) => !featuredIds.has(id));
      const missing = [...featuredIds].filter((id) => !ids.includes(id));
      // The list must be exactly the current featured set, so a stale page can never leave two posts sharing a slot.
      if (unknown.length || missing.length) return sendJson(res, 409, { error: 'The featured list changed in the meantime. Reload and try again.', unknown, missing });
      try {
        const r = await store.setFeaturedOrder(ids);
        return sendJson(res, 200, { ordered: ids.length, updated: r.updated, atomic: r.atomic });
      } catch (e) {
        if (e.partial) return sendJson(res, 503, { error: 'Some positions could not be saved. Retrying is safe.', partial: true, failed: e.failed, updated: e.updated });
        return sendJson(res, 503, { error: 'Storage unavailable. The order may not have been saved; retrying is safe.' });
      }
    }

    if (urlPath === '/api/admin/export' && method === 'GET') {
      // Full backup: posts plus every image they reference, so one file restores everything.
      const posts = await store.all();
      const refText = posts.map((p) => `${p.coverImage || ''}\n${p.content || ''}`).join('\n');
      const images = {};
      for (const m of new Set(refText.match(/\/uploads\/[a-f0-9]{24}\.(?:png|jpg|webp|gif)/g) || [])) {
        const name = m.slice('/uploads/'.length);
        const buf = await store.getImage(name);
        if (buf) images[name] = buf.toString('base64');
      }
      const cats = await categories.list();
      return sendJson(res, 200, { version: 3, exportedAt: new Date().toISOString(), posts, categories: cats, images }, { 'Content-Disposition': 'attachment; filename="blog-backup.json"' });
    }

    if (urlPath === '/api/admin/import' && method === 'POST') {
      let body;
      try { body = JSON.parse((await readBody(req, 96 * 1024 * 1024)).toString('utf-8')); } catch { return sendJson(res, 400, { error: 'That file is not valid JSON.' }); }
      const list = Array.isArray(body) ? body : Array.isArray(body && body.posts) ? body.posts : null;
      if (!list) return sendJson(res, 400, { error: 'Expected the blogs.json backup (a list of posts).' });
      const clean = [];
      for (const raw of list) {
        const id = String((raw && raw.id) || '');
        const parsed = normalizePostInput(raw || {});
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || parsed.error) continue;
        const ts = (x) => (Number.isNaN(new Date(x).getTime()) ? new Date().toISOString() : new Date(x).toISOString());
        clean.push({ id, ...parsed.value, createdAt: ts(raw.createdAt), updatedAt: ts(raw.updatedAt || raw.createdAt) });
      }
      // v3 backups carry the category registry; older backups simply have none.
      let categoriesAdded = 0;
      let categoriesError;
      if (body && !Array.isArray(body) && Array.isArray(body.categories)) {
        try { categoriesAdded = await categories.importMany(body.categories); } catch (e) { categoriesError = e.status ? e.message : 'Categories could not be restored (storage unavailable).'; }
      }
      let imagesRestored = 0;
      const imgs = body && !Array.isArray(body) && body.images && typeof body.images === 'object' ? body.images : {};
      for (const [name, b64] of Object.entries(imgs)) {
        const m = name.match(/^[a-f0-9]{24}\.(png|jpg|webp|gif)$/);
        if (!m || typeof b64 !== 'string') continue;
        const buf = Buffer.from(b64, 'base64');
        if (buf.length > MAX_UPLOAD_BYTES || sniffImage(buf) !== m[1]) continue;
        try { await store.putImage(name, buf, Object.keys(IMAGE_TYPES).find((t) => IMAGE_TYPES[t] === m[1]) || 'image/png'); imagesRestored += 1; } catch { /* reported via count */ }
      }
      try { const added = await store.importMany(clean); return sendJson(res, 200, { received: list.length, valid: clean.length, added, imagesRestored, categoriesAdded, ...(categoriesError ? { categoriesError } : {}) }); }
      catch { return sendJson(res, 503, { error: 'Storage unavailable. Try again.' }); }
    }

    if (urlPath === '/api/admin/uploads' && method === 'POST') {
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!IMAGE_TYPES[type]) return sendJson(res, 415, { error: 'Use a PNG, JPEG, WebP or GIF image.' });
      let buf;
      try { buf = await readBody(req, MAX_UPLOAD_BYTES); } catch { return sendJson(res, 413, { error: 'Image is too large (max 6 MB).' }); }
      const kind = sniffImage(buf);
      if (!kind) return sendJson(res, 400, { error: 'That file does not look like a valid image.' });
      const name = `${crypto.randomBytes(12).toString('hex')}.${kind}`;
      try { await store.putImage(name, buf, type); } catch { return sendJson(res, 503, { error: 'Image storage is temporarily unavailable. Try again.' }); }
      return sendJson(res, 201, { url: `/uploads/${name}` });
    }

    if (urlPath === '/api/blogs' && method === 'POST') {
      let body;
      try { body = await readJsonBody(req); } catch (e) { return sendJson(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: 'Could not read post' }); }
      const parsed = normalizePostInput(body);
      if (parsed.error) return sendJson(res, 400, { error: parsed.error });
      if (parsed.value.categories) parsed.value.categories = await knownCategoryIds(parsed.value.categories);
      const now = new Date().toISOString();
      const post = { id: slugify(parsed.value.title), ...parsed.value, createdAt: now, updatedAt: now };
      try { await store.create(post); } catch { return sendJson(res, 503, { error: 'Could not save: storage unavailable. Your text is still in the editor; try again.' }); }
      return sendJson(res, 201, { post });
    }

    if (blogMatch && method === 'PUT') {
      let body;
      try { body = await readJsonBody(req); } catch (e) { return sendJson(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: 'Could not read post' }); }
      const parsed = normalizePostInput(body);
      if (parsed.error) return sendJson(res, 400, { error: parsed.error });
      let existing;
      try { existing = await store.get(blogMatch[1]); } catch { return sendJson(res, 503, { error: 'Storage unavailable. Try again.' }); }
      if (!existing) return sendJson(res, 404, { error: 'Post not found' });
      if (parsed.value.categories) parsed.value.categories = await knownCategoryIds(parsed.value.categories);
      const post = { ...existing, ...parsed.value, id: existing.id, updatedAt: new Date().toISOString() };
      try { await store.update(post); } catch { return sendJson(res, 503, { error: 'Could not save: storage unavailable. Your text is still in the editor; try again.' }); }
      pruneUploads();
      return sendJson(res, 200, { post });
    }

    if (blogMatch && method === 'DELETE') {
      let removed;
      try { removed = await store.remove(blogMatch[1]); } catch { return sendJson(res, 503, { error: 'Storage unavailable. Try again.' }); }
      if (!removed) return sendJson(res, 404, { error: 'Post not found' });
      discussions.onPostDeleted(blogMatch[1]); // Supabase cascades in the database; the file backend cleans up here
      pruneUploads();
      return sendJson(res, 200, { deleted: blogMatch[1] });
    }

    /* ---------- Discussions (comments, reactions, GitHub sign-in, moderation) ---------- */
    if (await discussions.handle(req, res, discussionCtx, urlPath, method)) return;

    /* ---------- Uploaded images ---------- */
    const uploadMatch = urlPath.match(/^\/uploads\/([a-f0-9]{24}\.(?:png|jpg|webp|gif))$/);
    if (uploadMatch && (method === 'GET' || method === 'HEAD')) {
      if (store.imageUrl) {
        res.writeHead(302, { Location: store.imageUrl(uploadMatch[1]), 'Cache-Control': 'public, max-age=86400' });
        return res.end();
      }
      return sendFile(req, res, store.imagePath(uploadMatch[1]), { 'Cache-Control': 'public, max-age=31536000, immutable' });
    }

    /* ---------- Pages ---------- */
    if (method === 'GET' || method === 'HEAD') {
      if (urlPath === '/blog' || urlPath === '/blog/') return servePostPage(req, res, null);
      const postPage = urlPath.match(/^\/blog\/([a-zA-Z0-9_-]+)\/?$/);
      if (postPage) return servePostPage(req, res, postPage[1]);
      if (urlPath === '/admin' || urlPath === '/admin/') {
        return sendFile(req, res, path.join(PUBLIC_DIR, 'admin.html'), { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
      }
      if (urlPath === '/' || path.extname(urlPath)) {
        const target = path.resolve(PUBLIC_DIR, urlPath === '/' ? 'index.html' : '.' + urlPath);
        if (urlPath !== '/' && !fs.existsSync(target)) return serveNotFoundPage(res);
        return serveStatic(req, res, urlPath);
      }
      return serveNotFoundPage(res);
    }

    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
  } catch (err) {
    console.error('Unhandled error:', err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Server error' });
    else res.end();
  }
});

async function start() {
  if (!adminPasswordHash && process.env.BLOG_ADMIN_PASSWORD) {
    const legacy = process.env.BLOG_ADMIN_PASSWORD;
    if (legacy === 'change-me-on-render' || legacy.length < 8) {
      console.warn('Ignoring weak BLOG_ADMIN_PASSWORD. Set ADMIN_PASSWORD_HASH (npm run hash-password).');
    } else {
      adminPasswordHash = await sec.hashPassword(legacy);
      console.warn('Using BLOG_ADMIN_PASSWORD (hashed in memory). Prefer ADMIN_PASSWORD_HASH: run `npm run hash-password`.');
    }
  }
  await store.init();
  await categories.init();
  await discussions.init();
  server.listen(PORT, HOST, () => {
    console.log(`Portfolio server running on http://${HOST}:${PORT} (GitHub: ${GITHUB_USER}, Blog storage: ${store.backend}${store.backend === 'file' ? `, ${DATA_DIR}${store.persistent ? '' : ' - EPHEMERAL unless a disk is mounted'}` : ''})`);
    if (!adminConfigured()) console.warn('Admin sign-in is DISABLED: set ADMIN_PASSWORD_HASH (and optionally ADMIN_USERNAME, ADMIN_TOTP_SECRET).');
    else console.log(`Admin sign-in enabled for "${ADMIN_USERNAME}"${ADMIN_TOTP_SECRET ? ' with 2FA' : ' (2FA not enabled)'}.`);
    console.log(`Discussions: storage ${discussions.storage}, GitHub sign-in ${discussions.githubEnabled ? 'on' : 'off (needs SUPABASE_URL + SUPABASE_SERVICE_KEY)'}, Turnstile ${discussions.turnstile.enabled ? 'on' : 'off'}.`);
  });
}

start();
