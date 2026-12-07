#!/usr/bin/env node
'use strict';
// Discussions integration tests on the file backend, with a mock Supabase Auth
// for the GitHub sign-in flow. Run with: npm test (or node scripts/test-discussions.js)
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sec = require('../lib/security');
const { createMockGoTrue } = require('./discussions/mock-gotrue');
const suite = require('./discussions/suite');

(async () => {
  const gotrue = createMockGoTrue();
  const mock = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => { if ((await gotrue.handle(req, res, Buffer.concat(chunks))) === false) { res.writeHead(404); res.end(); } });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const AUTH = `http://127.0.0.1:${mock.address().port}/auth/v1`;

  const PORT = 20000 + Math.floor(Math.random() * 20000);
  const BASE = `http://127.0.0.1:${PORT}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-discuss-'));
  const secret = 'test-session-secret-0123456789';
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: 'test', TRUST_PROXY: '1',
      ADMIN_USERNAME: 'sarthak', ADMIN_PASSWORD_HASH: await sec.hashPassword('admin-password-123'), ADMIN_TOTP_SECRET: '',
      SUPABASE_URL: '', SUPABASE_SERVICE_KEY: 'test-auth-apikey', SUPABASE_AUTH_URL: AUTH, DISCUSSION_SESSION_SECRET: secret,
      TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const cleanup = () => { proc.kill(); mock.close(); fs.rmSync(dataDir, { recursive: true, force: true }); };
  process.on('exit', cleanup);
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* retry */ } await new Promise((r) => setTimeout(r, 100)); }

  const { failures, passes } = await suite({ BASE, AUTH, secret, adminUser: 'sarthak', adminPass: 'admin-password-123', gotrue, label: '[file] ' });
  console.log(failures ? `\n${failures} discussion test(s) failed, ${passes} passed` : `\nAll ${passes} discussion tests passed (file backend)`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
