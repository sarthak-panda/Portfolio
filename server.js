'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sec = require('./lib/security');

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
const BLOGS_FILE = path.join(DATA_DIR, 'blogs.json');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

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
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https:",
  "connect-src 'self' https://api.github.com https://github-contributions-api.jogruber.de",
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
function ensureStores() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  if (!fs.existsSync(BLOGS_FILE)) {
    if (fs.existsSync(SEED_BLOGS_FILE)) fs.copyFileSync(SEED_BLOGS_FILE, BLOGS_FILE);
    else fs.writeFileSync(BLOGS_FILE, '[]\n', 'utf-8');
  }
}

function readBlogs() {
  ensureStores();
  try {
    const parsed = JSON.parse(fs.readFileSync(BLOGS_FILE, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeBlogs(posts) {
  ensureStores();
  const tmp = `${BLOGS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(posts, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, BLOGS_FILE);
}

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

function listItem(p) {
  const { content, ...rest } = p; // eslint-disable-line no-unused-vars
  return { ...rest, published: isPublished(p) };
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
    },
  };
}

/** Removes uploaded files that no post references (keeps anything newer than 1 h for drafts in progress). */
function pruneUploads() {
  try {
    const referenced = readBlogs().map((p) => `${p.coverImage || ''}\n${p.content || ''}`).join('\n');
    for (const name of fs.readdirSync(UPLOADS_DIR)) {
      const file = path.join(UPLOADS_DIR, name);
      const age = Date.now() - fs.statSync(file).mtimeMs;
      if (age > 60 * 60 * 1000 && !referenced.includes(`/uploads/${name}`)) fs.unlinkSync(file);
    }
  } catch { /* best effort */ }
}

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

function sendJson(res, status, obj, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(obj));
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
function passesCsrf(req) {
  if (req.headers['x-requested-with'] !== 'sp-admin') return false;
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
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

function serveStatic(req, res, urlPath) {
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

function servePostPage(res, postId) {
  fs.readFile(path.join(PUBLIC_DIR, 'blog.html'), 'utf-8', (err, html) => {
    if (err) return serveNotFoundPage(res);
    const post = postId ? readBlogs().find((p) => p.id === postId && isPublished(p)) : null;
    if (postId && !post) return serveNotFoundPage(res);
    let out = html;
    if (post) {
      const title = `${post.title} | Sarthak Panda`;
      out = out
        .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeAttr(title)}</title>`)
        .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${escapeAttr(post.summary)}" />`)
        .replace('</head>', [
          `  <meta property="og:type" content="article" />`,
          `  <meta property="og:title" content="${escapeAttr(post.title)}" />`,
          `  <meta property="og:description" content="${escapeAttr(post.summary)}" />`,
          post.coverImage ? `  <meta property="og:image" content="${escapeAttr(post.coverImage)}" />` : '',
          `  <meta name="twitter:card" content="${post.coverImage ? 'summary_large_image' : 'summary'}" />`,
          '</head>',
        ].filter(Boolean).join('\n'));
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(out);
  });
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

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(req, res);
  const urlPath = (req.url || '/').split('?')[0];
  const method = req.method || 'GET';

  try {
    if (urlPath === '/health' && method === 'GET') {
      return sendJson(res, 200, { status: 'ok', uptime: Math.round(process.uptime()) });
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
      const posts = readBlogs()
        .filter(isPublished)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .map(listItem);
      return sendJson(res, 200, { posts }, { 'Cache-Control': 'public, max-age=30' });
    }

    const blogMatch = urlPath.match(/^\/api\/blogs\/([a-zA-Z0-9_-]+)$/);
    if (blogMatch && method === 'GET') {
      const post = readBlogs().find((p) => p.id === blogMatch[1]);
      if (!post || (!isPublished(post) && !isAdmin(req))) return sendJson(res, 404, { error: 'Post not found' });
      return sendJson(res, 200, { post: { ...post, published: isPublished(post) } });
    }

    /* ---------- Admin API (authenticated) ---------- */
    const isAdminRoute = urlPath.startsWith('/api/admin/') ||
      (urlPath === '/api/blogs' && method === 'POST') || (blogMatch && (method === 'PUT' || method === 'DELETE'));

    if (isAdminRoute) {
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Unauthorized' });
      if (method !== 'GET' && !passesCsrf(req)) return sendJson(res, 403, { error: 'Forbidden' });
    }

    if (urlPath === '/api/admin/blogs' && method === 'GET') {
      const posts = readBlogs().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map(listItem);
      return sendJson(res, 200, { posts });
    }

    if (urlPath === '/api/admin/export' && method === 'GET') {
      return sendJson(res, 200, readBlogs(), { 'Content-Disposition': 'attachment; filename="blogs.json"' });
    }

    if (urlPath === '/api/admin/uploads' && method === 'POST') {
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!IMAGE_TYPES[type]) return sendJson(res, 415, { error: 'Use a PNG, JPEG, WebP or GIF image.' });
      let buf;
      try { buf = await readBody(req, MAX_UPLOAD_BYTES); } catch { return sendJson(res, 413, { error: 'Image is too large (max 6 MB).' }); }
      const kind = sniffImage(buf);
      if (!kind) return sendJson(res, 400, { error: 'That file does not look like a valid image.' });
      ensureStores();
      const name = `${crypto.randomBytes(12).toString('hex')}.${kind}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, name), buf);
      return sendJson(res, 201, { url: `/uploads/${name}` });
    }

    if (urlPath === '/api/blogs' && method === 'POST') {
      let body;
      try { body = await readJsonBody(req); } catch (e) { return sendJson(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: 'Could not read post' }); }
      const parsed = normalizePostInput(body);
      if (parsed.error) return sendJson(res, 400, { error: parsed.error });
      const now = new Date().toISOString();
      const post = { id: slugify(parsed.value.title), ...parsed.value, createdAt: now, updatedAt: now };
      const posts = readBlogs();
      posts.unshift(post);
      writeBlogs(posts);
      return sendJson(res, 201, { post });
    }

    if (blogMatch && method === 'PUT') {
      let body;
      try { body = await readJsonBody(req); } catch (e) { return sendJson(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: 'Could not read post' }); }
      const posts = readBlogs();
      const idx = posts.findIndex((p) => p.id === blogMatch[1]);
      if (idx === -1) return sendJson(res, 404, { error: 'Post not found' });
      const parsed = normalizePostInput(body);
      if (parsed.error) return sendJson(res, 400, { error: parsed.error });
      posts[idx] = { ...posts[idx], ...parsed.value, updatedAt: new Date().toISOString() };
      writeBlogs(posts);
      pruneUploads();
      return sendJson(res, 200, { post: posts[idx] });
    }

    if (blogMatch && method === 'DELETE') {
      const posts = readBlogs();
      const next = posts.filter((p) => p.id !== blogMatch[1]);
      if (next.length === posts.length) return sendJson(res, 404, { error: 'Post not found' });
      writeBlogs(next);
      pruneUploads();
      return sendJson(res, 200, { deleted: blogMatch[1] });
    }

    /* ---------- Uploaded images ---------- */
    const uploadMatch = urlPath.match(/^\/uploads\/([a-f0-9]{24}\.(?:png|jpg|webp|gif))$/);
    if (uploadMatch && (method === 'GET' || method === 'HEAD')) {
      return sendFile(req, res, path.join(UPLOADS_DIR, uploadMatch[1]), { 'Cache-Control': 'public, max-age=31536000, immutable' });
    }

    /* ---------- Pages ---------- */
    if (method === 'GET' || method === 'HEAD') {
      if (urlPath === '/blog' || urlPath === '/blog/') return servePostPage(res, null);
      const postPage = urlPath.match(/^\/blog\/([a-zA-Z0-9_-]+)\/?$/);
      if (postPage) return servePostPage(res, postPage[1]);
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
  ensureStores();
  server.listen(PORT, HOST, () => {
    console.log(`Portfolio server running on http://${HOST}:${PORT} (GitHub: ${GITHUB_USER}, Data: ${DATA_DIR})`);
    if (!adminConfigured()) console.warn('Admin sign-in is DISABLED: set ADMIN_PASSWORD_HASH (and optionally ADMIN_USERNAME, ADMIN_TOTP_SECRET).');
    else console.log(`Admin sign-in enabled for "${ADMIN_USERNAME}"${ADMIN_TOTP_SECRET ? ' with 2FA' : ' (2FA not enabled)'}.`);
  });
}

start();
