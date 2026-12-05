'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 10000;
const HOST = '0.0.0.0';
const GITHUB_USER = process.env.GITHUB_USERNAME || 'sarthak-panda';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const ADMIN_PASSWORD = process.env.BLOG_ADMIN_PASSWORD || 'change-me-on-render';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update(`sp-blog:${ADMIN_PASSWORD}`).digest('hex');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SEED_BLOGS_FILE = path.join(__dirname, 'seed', 'blogs.json');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const BLOGS_FILE = path.join(DATA_DIR, 'blogs.json');
const SESSION_COOKIE = 'sp_admin_session';
const SESSION_TTL_SEC = 60 * 60 * 24 * 7; // 7 days
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_BODY_BYTES = 256 * 1024; // 256 KB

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
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
};

let githubCache = {
  data: null,
  fetchedAt: 0,
};

function ensureBlogStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(BLOGS_FILE)) {
    if (fs.existsSync(SEED_BLOGS_FILE)) {
      fs.copyFileSync(SEED_BLOGS_FILE, BLOGS_FILE);
    } else {
      fs.writeFileSync(BLOGS_FILE, '[]\n', 'utf-8');
    }
  }
}

function readBlogs() {
  ensureBlogStore();
  try {
    const raw = fs.readFileSync(BLOGS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeBlogs(posts) {
  ensureBlogStore();
  const tmpFile = `${BLOGS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(posts, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmpFile, BLOGS_FILE);
}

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
  const words = String(content || '').trim().split(/\s+/).filter(Boolean).length;
  const mins = Math.max(1, Math.round(words / 200));
  return `${mins} min read`;
}

function safeEqualText(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function createSessionToken() {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map[key] = decodeURIComponent(val);
  }
  return map;
}

function isAdminAuthenticated(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (!safeEqualText(sig, expectedSig)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    return data.role === 'admin' && typeof data.exp === 'number' && data.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function buildCookieHeader(value, maxAgeSec, req) {
  const isHttps = req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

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
    fetchJson(`https://github-contributions-api.jogruber.de/v4/${GITHUB_USER}?y=last`, {
      'User-Agent': 'sarthak-panda-portfolio',
    }),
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
        let summary = ev.type.replace(/Event$/, '');
        if (ev.type === 'PushEvent' && ev.payload && Array.isArray(ev.payload.commits) && ev.payload.commits.length > 0) {
          summary = ev.payload.commits[0].message.split('\n')[0];
        } else if (ev.type === 'CreateEvent') {
          summary = `Created ${ev.payload?.ref_type || 'branch'} ${ev.payload?.ref || ''}`.trim();
        } else if (ev.type === 'PullRequestEvent') {
          summary = `${ev.payload?.action || 'Updated'} PR: ${ev.payload?.pull_request?.title || ''}`.trim();
        } else if (ev.type === 'IssuesEvent') {
          summary = `${ev.payload?.action || 'Updated'} issue: ${ev.payload?.issue?.title || ''}`.trim();
        } else if (ev.type === 'WatchEvent') {
          summary = `Starred ${ev.repo?.name || ''}`.trim();
        }
        return {
          type: ev.type,
          repo: repoName,
          url: repoUrl,
          summary: summary.slice(0, 72),
          createdAt: ev.created_at,
        };
      })
    : [];

  const contributions = contribRes.status === 'fulfilled' && contribRes.value && Array.isArray(contribRes.value.contributions)
    ? {
        total: contribRes.value.total?.lastYear ?? contribRes.value.contributions.reduce((acc, d) => acc + (d.count || 0), 0),
        days: contribRes.value.contributions,
      }
    : null;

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

function sanitizeTags(rawTags) {
  const list = Array.isArray(rawTags)
    ? rawTags
    : String(rawTags || '').split(',');
  return list
    .map((t) => String(t).trim().slice(0, 24))
    .filter(Boolean)
    .slice(0, 5);
}

function serveStatic(reqPath, res) {
  const cleanPath = decodeURIComponent(reqPath.split('?')[0]);
  const target = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, target);

  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(resolved, (err, stats) => {
    if (err || !stats.isFile()) {
      const fallback = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(fallback, (fbErr, data) => {
        if (fbErr) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=3600';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const method = req.method || 'GET';

  // Health check for Render
  if (urlPath === '/health' && method === 'GET') {
    return sendJson(res, 200, { status: 'ok', uptime: Math.round(process.uptime()) });
  }

  // Live GitHub proxy
  if (urlPath === '/api/github' && method === 'GET') {
    try {
      const data = await getGitHubData();
      return sendJson(res, 200, data, { 'Cache-Control': 'public, max-age=180' });
    } catch {
      return sendJson(res, 502, { error: 'GitHub fetch failed', live: false });
    }
  }

  // Admin auth status
  if (urlPath === '/api/auth/status' && method === 'GET') {
    return sendJson(res, 200, {
      authenticated: isAdminAuthenticated(req),
      usingDefaultPassword: !process.env.BLOG_ADMIN_PASSWORD,
    });
  }

  // Admin login
  if (urlPath === '/api/auth/login' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (!body.password || !safeEqualText(body.password, ADMIN_PASSWORD)) {
        return sendJson(res, 401, { error: 'Invalid passphrase' });
      }
      const token = createSessionToken();
      return sendJson(
        res,
        200,
        { authenticated: true },
        { 'Set-Cookie': buildCookieHeader(token, SESSION_TTL_SEC, req) }
      );
    } catch (err) {
      const code = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
      return sendJson(res, code, { error: 'Invalid request body' });
    }
  }

  // Admin logout
  if (urlPath === '/api/auth/logout' && method === 'POST') {
    return sendJson(
      res,
      200,
      { authenticated: false },
      { 'Set-Cookie': buildCookieHeader('', 0, req) }
    );
  }

  // Public read blogs
  if (urlPath === '/api/blogs' && method === 'GET') {
    const posts = readBlogs().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return sendJson(res, 200, { posts });
  }

  // Admin create blog
  if (urlPath === '/api/blogs' && method === 'POST') {
    if (!isAdminAuthenticated(req)) {
      return sendJson(res, 401, { error: 'Unauthorized' });
    }
    try {
      const body = await readJsonBody(req);
      const title = String(body.title || '').trim().slice(0, 120);
      const content = String(body.content || '').trim();
      if (!title || !content) {
        return sendJson(res, 400, { error: 'Title and content are required' });
      }
      const summary = String(body.summary || '').trim().slice(0, 220)
        || content.replace(/[#`*_\-\n]+/g, ' ').trim().slice(0, 140);
      const tags = sanitizeTags(body.tags);
      const readTime = String(body.readTime || '').trim().slice(0, 24) || estimateReadTime(content);
      const now = new Date().toISOString();

      const newPost = {
        id: slugify(title),
        title,
        summary,
        tags,
        readTime,
        content,
        createdAt: now,
        updatedAt: now,
      };

      const posts = readBlogs();
      posts.unshift(newPost);
      writeBlogs(posts);
      return sendJson(res, 201, { post: newPost });
    } catch (err) {
      const code = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
      return sendJson(res, code, { error: 'Could not save post' });
    }
  }

  // Admin update or delete single blog post
  const blogMatch = urlPath.match(/^\/api\/blogs\/([a-zA-Z0-9_-]+)$/);
  if (blogMatch) {
    const postId = blogMatch[1];

    if (method === 'PUT') {
      if (!isAdminAuthenticated(req)) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }
      try {
        const body = await readJsonBody(req);
        const posts = readBlogs();
        const idx = posts.findIndex((p) => p.id === postId);
        if (idx === -1) return sendJson(res, 404, { error: 'Post not found' });

        const title = String(body.title || '').trim().slice(0, 120);
        const content = String(body.content || '').trim();
        if (!title || !content) {
          return sendJson(res, 400, { error: 'Title and content are required' });
        }
        const summary = String(body.summary || '').trim().slice(0, 220)
          || content.replace(/[#`*_\-\n]+/g, ' ').trim().slice(0, 140);
        const tags = sanitizeTags(body.tags);
        const readTime = String(body.readTime || '').trim().slice(0, 24) || estimateReadTime(content);

        posts[idx] = {
          ...posts[idx],
          title,
          summary,
          tags,
          readTime,
          content,
          updatedAt: new Date().toISOString(),
        };
        writeBlogs(posts);
        return sendJson(res, 200, { post: posts[idx] });
      } catch (err) {
        const code = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
        return sendJson(res, code, { error: 'Could not update post' });
      }
    }

    if (method === 'DELETE') {
      if (!isAdminAuthenticated(req)) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }
      const posts = readBlogs();
      const next = posts.filter((p) => p.id !== postId);
      if (next.length === posts.length) {
        return sendJson(res, 404, { error: 'Post not found' });
      }
      writeBlogs(next);
      return sendJson(res, 200, { deleted: postId });
    }
  }

  serveStatic(req.url || '/', res);
});

ensureBlogStore();
server.listen(PORT, HOST, () => {
  console.log(`Portfolio server running on http://${HOST}:${PORT} (GitHub: ${GITHUB_USER}, Data: ${DATA_DIR})`);
  if (!process.env.BLOG_ADMIN_PASSWORD) {
    console.log('Warning: BLOG_ADMIN_PASSWORD not set. Using default development passphrase.');
  }
});
