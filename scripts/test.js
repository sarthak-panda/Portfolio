#!/usr/bin/env node
'use strict';
// Integration tests: boots the server against a temp data dir and exercises auth, CSRF,
// uploads, drafts and page routes.  Run with: npm test
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sec = require('../lib/security');

const PORT = 20000 + Math.floor(Math.random() * 20000);
const BASE = `http://127.0.0.1:${PORT}`;
const TOTP = sec.generateTotpSecret();
let failures = 0;
const ok = (cond, name, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`); if (!cond) failures++; };

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-test-'));
  const hash = await sec.hashPassword('correct horse battery staple');
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ADMIN_USERNAME: 'sarthak', ADMIN_PASSWORD_HASH: hash, ADMIN_TOTP_SECRET: TOTP },
    stdio: 'ignore',
  });
  const cleanup = () => { proc.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); };
  process.on('exit', cleanup);

  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* retry */ } await new Promise((r) => setTimeout(r, 100)); }

  const H = { 'X-Requested-With': 'sp-admin', 'Content-Type': 'application/json' };
  const post = (url, body, headers = H) => fetch(BASE + url, { method: 'POST', headers, body: JSON.stringify(body) });
  const code = () => sec.totpAt(TOTP, Math.floor(Date.now() / 30000));

  // headers
  let r = await fetch(`${BASE}/`);
  ok(/default-src 'self'/.test(r.headers.get('content-security-policy') || ''), 'CSP header present');
  ok(r.headers.get('x-frame-options') === 'DENY', 'X-Frame-Options DENY');

  // unauthenticated access
  r = await fetch(`${BASE}/api/admin/blogs`); ok(r.status === 401, 'admin list requires auth');
  r = await post('/api/blogs', { title: 't', content: 'c' }); ok(r.status === 401, 'create post requires auth');
  r = await fetch(`${BASE}/api/admin/uploads`, { method: 'POST', headers: { ...H, 'Content-Type': 'image/png' }, body: PNG }); ok(r.status === 401, 'upload requires auth');
  let s = await (await fetch(`${BASE}/api/auth/status`)).json();
  ok(s.configured && s.totpRequired && !s.authenticated, 'status reports config without leaking secrets');

  // login: CSRF + bad creds
  r = await post('/api/auth/login', { username: 'sarthak', password: 'x' }, { 'Content-Type': 'application/json' });
  ok(r.status === 403, 'login without CSRF header rejected');
  r = await post('/api/auth/login', { username: 'sarthak', password: 'x' }, { ...H, Origin: 'https://evil.example' });
  ok(r.status === 403, 'login from foreign Origin rejected');
  r = await post('/api/auth/login', { username: 'nobody', password: 'correct horse battery staple', code: code() });
  ok(r.status === 401 && !r.headers.get('set-cookie'), 'wrong username rejected');
  r = await post('/api/auth/login', { username: 'sarthak', password: 'correct horse battery staple', code: '000000' });
  ok(r.status === 401, 'wrong 2FA code rejected');
  r = await post('/api/auth/login', { username: 'sarthak', password: 'correct horse battery staple' });
  ok(r.status === 401, 'missing 2FA code rejected');

  // good login
  r = await post('/api/auth/login', { username: 'Sarthak', password: 'correct horse battery staple', code: code() });
  const cookieHeader = r.headers.get('set-cookie') || '';
  ok(r.status === 200, 'valid login (username case-insensitive) succeeds', String(r.status));
  ok(/HttpOnly/i.test(cookieHeader) && /SameSite=Strict/i.test(cookieHeader), 'session cookie is HttpOnly + SameSite=Strict');
  const cookie = cookieHeader.split(';')[0];
  const A = { ...H, Cookie: cookie };

  // replayed TOTP code must fail on a fresh login
  r = await post('/api/auth/login', { username: 'sarthak', password: 'correct horse battery staple', code: code() });
  ok(r.status === 401, 'TOTP code cannot be replayed');

  s = await (await fetch(`${BASE}/api/auth/status`, { headers: { Cookie: cookie } })).json();
  ok(s.authenticated === true, 'session recognised');

  // CSRF on authenticated writes
  r = await fetch(`${BASE}/api/blogs`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ title: 'a', content: 'b' }) });
  ok(r.status === 403, 'authenticated write without CSRF header rejected');

  // images
  r = await fetch(`${BASE}/api/admin/uploads`, { method: 'POST', headers: { ...A, 'Content-Type': 'image/svg+xml' }, body: '<svg onload=alert(1)/>' });
  ok(r.status === 415, 'SVG upload rejected');
  r = await fetch(`${BASE}/api/admin/uploads`, { method: 'POST', headers: { ...A, 'Content-Type': 'image/png' }, body: Buffer.from('<html>not a png</html>') });
  ok(r.status === 400, 'fake PNG (bad magic bytes) rejected');
  r = await fetch(`${BASE}/api/admin/uploads`, { method: 'POST', headers: { ...A, 'Content-Type': 'image/png' }, body: PNG });
  const up = await r.json();
  ok(r.status === 201 && /^\/uploads\/[a-f0-9]{24}\.png$/.test(up.url), 'valid PNG upload accepted', JSON.stringify(up));
  r = await fetch(BASE + up.url);
  ok(r.status === 200 && r.headers.get('content-type') === 'image/png', 'uploaded image is served');
  r = await fetch(`${BASE}/uploads/..%2f..%2fserver.js`); ok(r.status !== 200 && !(await r.text()).includes('createServer'), 'upload path traversal blocked');

  // posts: draft + published
  r = await fetch(`${BASE}/api/blogs`, { method: 'POST', headers: A, body: JSON.stringify({ title: 'Secret draft', content: 'Hidden $x^2$', published: false, coverImage: up.url, tags: 'a, b' }) });
  const draft = (await r.json()).post;
  ok(r.status === 201 && draft.published === false && draft.coverImage === up.url, 'draft created with cover');
  r = await fetch(`${BASE}/api/blogs`, { method: 'POST', headers: A, body: JSON.stringify({ title: 'Live post <b>', content: 'Hello $$E=mc^2$$', coverImage: 'javascript:alert(1)' }) });
  const live = (await r.json()).post;
  ok(r.status === 201 && live.coverImage === '', 'unsafe cover URL stripped');

  let list = (await (await fetch(`${BASE}/api/blogs`)).json()).posts;
  ok(list.some((p) => p.id === live.id) && !list.some((p) => p.id === draft.id), 'public list hides drafts');
  ok(list.every((p) => p.content === undefined), 'public list omits full content');
  r = await fetch(`${BASE}/api/blogs/${draft.id}`); ok(r.status === 404, 'draft hidden from public');
  r = await fetch(`${BASE}/api/blogs/${draft.id}`, { headers: { Cookie: cookie } }); ok(r.status === 200, 'draft visible to admin');
  r = await fetch(`${BASE}/blog/${draft.id}`); ok(r.status === 404, 'draft page 404s for public');
  r = await fetch(`${BASE}/blog/${live.id}`); let html = await r.text();
  ok(r.status === 200 && html.includes('og:title') && html.includes('Live post &lt;b&gt;') && !html.includes('Live post <b>'), 'article page injects escaped meta tags');
  r = await fetch(`${BASE}/blog`); ok(r.status === 200, '/blog serves');
  r = await fetch(`${BASE}/admin`); ok(r.status === 200 && /noindex/.test(r.headers.get('x-robots-tag') || ''), '/admin serves with noindex');
  r = await fetch(`${BASE}/nope`); ok(r.status === 404, 'unknown route 404s');

  // update + delete
  r = await fetch(`${BASE}/api/blogs/${draft.id}`, { method: 'PUT', headers: A, body: JSON.stringify({ title: 'Now public', content: 'Body', published: true }) });
  ok(r.status === 200, 'draft can be published');
  list = (await (await fetch(`${BASE}/api/blogs`)).json()).posts;
  ok(list.some((p) => p.id === draft.id), 'published post appears publicly');
  await fetch(`${BASE}/api/blogs`, { method: 'POST', headers: A, body: JSON.stringify({ title: 'Has image', content: `![x](${up.url})` }) });
  const full = await (await fetch(`${BASE}/api/admin/export`, { headers: { Cookie: cookie } })).json();
  ok(Object.keys(full.images).length === 1 && full.images[up.url.split('/').pop()], 'backup embeds the image a post references');
  const imgName = up.url.split('/').pop();
  fs.unlinkSync(path.join(dataDir, 'uploads', imgName));
  r = await fetch(`${BASE}/api/admin/import`, { method: 'POST', headers: A, body: JSON.stringify(full) });
  const rest = await r.json(); ok(rest.imagesRestored === 1 && fs.existsSync(path.join(dataDir, 'uploads', imgName)), 'import restores images from a full backup', JSON.stringify(rest));
  r = await fetch(`${BASE}/api/admin/import`, { method: 'POST', headers: A, body: JSON.stringify([{ id: 'restored-one', title: 'Restored', content: 'Body', createdAt: '2025-01-01T00:00:00Z' }, { id: 'bad id!', title: 'x', content: 'y' }, draft]) });
  const imp = await r.json(); ok(r.status === 200 && imp.valid === 2 && imp.added === 1, 'import restores a backup and skips invalid/duplicate posts', JSON.stringify(imp));
  r = await fetch(`${BASE}/api/admin/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[]' }); ok(r.status === 401, 'import requires auth');
  r = await fetch(`${BASE}/api/blogs/${draft.id}`, { method: 'DELETE', headers: A }); ok(r.status === 200, 'delete works');

  // export
  r = await fetch(`${BASE}/api/admin/export`, { headers: { Cookie: cookie } });
  const bk = await r.json(); ok(r.status === 200 && Array.isArray(bk.posts) && bk.images && typeof bk.images === 'object', 'export returns full backup (posts + images)');


  // logout invalidates server-side
  r = await fetch(`${BASE}/api/auth/logout`, { method: 'POST', headers: A }); ok(r.status === 200, 'logout');
  r = await fetch(`${BASE}/api/admin/blogs`, { headers: { Cookie: cookie } });
  ok(r.status === 401, 'old session cookie rejected after logout (server-side revocation)');

  // lockout after repeated failures
  let last;
  for (let i = 0; i < 6; i++) last = await post('/api/auth/login', { username: 'sarthak', password: 'bad' + i, code: '123456' });
  ok(last.status === 429 && Number(last.headers.get('retry-after')) > 0, 'brute force triggers lockout (429 + Retry-After)');

  console.log(failures ? `\n${failures} test(s) failed` : '\nAll tests passed');
  cleanup();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
