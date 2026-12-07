'use strict';
/**
 * A stand-in for Supabase Auth's GitHub flow, used only by the tests.
 * It behaves like GoTrue where it matters for security: /authorize records the
 * PKCE challenge, /token only releases the user when the verifier matches that
 * challenge (and only once), and /logout records the revoked access token.
 * Which GitHub account "logs in" is chosen by the test via the x-test-github-user header.
 */
const crypto = require('node:crypto');

const PROFILES = {
  alice: { id: 'a11ce000-0000-4000-8000-000000000001', github: 1001, name: 'Alice Liddell' },
  bob: { id: 'b0b00000-0000-4000-8000-000000000002', github: 1002, name: 'Bob Builder' },
  charlie: { id: 'c4a71e00-0000-4000-8000-000000000003', github: 1003, name: 'Charlie' },
  mallory: { id: 'aa110000-0000-4000-8000-000000000004', github: 1004, name: 'Mallory' },
  dave: { id: 'da7e0000-0000-4000-8000-000000000005', github: 1005, name: 'Dave' },
  erin: { id: 'e1e10000-0000-4000-8000-000000000006', github: 1006, name: 'Erin' },
};

function createMockGoTrue({ onUser } = {}) {
  const codes = new Map();
  const revoked = [];
  const b64url = (b) => Buffer.from(b).toString('base64url');

  function userFor(login) {
    const p = PROFILES[login];
    return {
      id: p.id,
      email: `${login}@users.example`,
      email_confirmed_at: '2026-01-01T00:00:00Z',
      app_metadata: { provider: 'github', providers: ['github'] },
      user_metadata: {
        user_name: login, preferred_username: login, full_name: p.name, name: p.name,
        avatar_url: `https://avatars.githubusercontent.com/u/${p.github}?v=4`, provider_id: String(p.github), email_verified: true,
      },
      identities: [{ provider: 'github', id: String(p.github), identity_data: { user_name: login, provider_id: String(p.github) } }],
    };
  }

  async function handle(req, res, body) {
    const u = new URL(req.url, 'http://x');
    const send = (code, obj, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
    if (u.pathname === '/auth/v1/authorize' && req.method === 'GET') {
      const login = req.headers['x-test-github-user'];
      if (u.searchParams.get('provider') !== 'github' || !PROFILES[login]) return send(400, { error: 'bad provider or user' });
      if (u.searchParams.get('code_challenge_method') !== 's256' || !u.searchParams.get('code_challenge')) return send(400, { error: 'pkce required' });
      const redirect = new URL(u.searchParams.get('redirect_to'));
      if (req.headers['x-test-deny']) { redirect.searchParams.set('error', 'access_denied'); return send(302, undefined, { Location: redirect.toString() }); }
      const code = b64url(crypto.randomBytes(16));
      codes.set(code, { challenge: u.searchParams.get('code_challenge'), login });
      redirect.searchParams.set('code', code);
      return send(302, undefined, { Location: redirect.toString() });
    }
    if (u.pathname === '/auth/v1/token' && req.method === 'POST' && u.searchParams.get('grant_type') === 'pkce') {
      if (!req.headers.apikey) return send(401, { error: 'no apikey' });
      let b = {};
      try { b = JSON.parse(body.toString('utf-8') || '{}'); } catch { /* empty */ }
      const entry = codes.get(b.auth_code);
      codes.delete(b.auth_code); // single use
      if (!entry || !b.code_verifier) return send(400, { error: 'invalid_grant' });
      const expected = b64url(crypto.createHash('sha256').update(b.code_verifier).digest());
      if (expected !== entry.challenge) return send(400, { error: 'invalid_grant', error_description: 'code challenge does not match' });
      const user = userFor(entry.login);
      if (onUser) await onUser(user);
      return send(200, { access_token: `at-${b64url(crypto.randomBytes(12))}`, token_type: 'bearer', expires_in: 3600, refresh_token: 'rt', user });
    }
    if (u.pathname === '/auth/v1/logout' && req.method === 'POST') {
      revoked.push(String(req.headers.authorization || ''));
      return send(204);
    }
    return false;
  }

  return { handle, revoked, PROFILES };
}

module.exports = { createMockGoTrue, PROFILES };
