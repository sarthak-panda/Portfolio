'use strict';
/**
 * End-to-end API tests for discussions. Runs against a live server (file or
 * Supabase backend) plus the mock GitHub/Supabase Auth from mock-gotrue.js.
 * Used by scripts/test-discussions.js (file) and scripts/test-discussions-db.js
 * (real Postgres + PostgREST).
 */
const { createSigner } = require('../../lib/discussions/auth');

module.exports = async function suite({ BASE, AUTH, secret, adminUser, adminPass, gotrue, label = '' }) {
  let failures = 0;
  let passes = 0;
  const ok = (cond, name, extra = '') => {
    if (cond) passes += 1; else failures += 1;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${name}${cond ? '' : `  ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`}`);
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let ipSeq = 10;
  const ips = {};
  const ipFor = (who) => (ips[who] = ips[who] || `10.0.0.${ipSeq++}`);

  async function api(method, path, { body, cookie, csrf = 'sp-discuss', origin, who = 'anon', raw } = {}) {
    const headers = { Accept: 'application/json', 'X-Forwarded-For': ipFor(who) };
    if (csrf) headers['X-Requested-With'] = csrf;
    if (origin) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    let payload;
    if (raw !== undefined) { headers['Content-Type'] = 'application/json'; payload = raw; } else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text, headers: res.headers };
  }
  const cookieFrom = (h, name) => {
    const all = typeof h.getSetCookie === 'function' ? h.getSetCookie() : [h.get('set-cookie') || ''];
    const c = all.find((x) => x.startsWith(`${name}=`));
    return c ? { pair: c.split(';')[0], full: c } : null;
  };

  /* ---------------- GitHub sign-in through the mock ---------------- */
  async function signIn(login, returnPath) {
    const start = await fetch(`${BASE}/auth/github?return=${encodeURIComponent(returnPath)}`, { redirect: 'manual' });
    const flow = cookieFrom(start.headers, 'sp_oauth');
    const auth = await fetch(start.headers.get('location'), { redirect: 'manual', headers: { 'x-test-github-user': login } });
    const cb = new URL(auth.headers.get('location'));
    const done = await fetch(`${BASE}${cb.pathname}${cb.search}`, { redirect: 'manual', headers: { Cookie: flow.pair } });
    const member = cookieFrom(done.headers, 'sp_member');
    return { start, flow, done, member, cookie: member && member.pair };
  }

  /* ---------------- admin + fixture posts ---------------- */
  const loginRes = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'sp-admin' }, body: JSON.stringify({ username: adminUser, password: adminPass }) });
  const ADMIN = (loginRes.headers.get('set-cookie') || '').split(';')[0];
  ok(loginRes.status === 200 && ADMIN, 'admin signs in');
  const adm = (method, path, body, extra = {}) => api(method, path, { body, cookie: ADMIN, csrf: 'sp-admin', who: 'admin', ...extra });
  const mkPost = async (title, published = true) => (await adm('POST', '/api/blogs', { title, content: `Body of ${title}`, published })).json.post.id;
  const P = await mkPost('Lock-free queues');
  const P2 = await mkPost('Cache coherency');
  const DRAFT = await mkPost('Unpublished draft', false);

  /* ================= Authentication ================= */
  let r = await api('GET', '/api/discuss/session');
  ok(r.status === 200 && r.json.member === null && r.json.github === true && typeof r.json.formToken === 'string', 'session: anonymous visitor, GitHub sign-in available');

  const start = await fetch(`${BASE}/auth/github?return=${encodeURIComponent(`/blog/${P}`)}`, { redirect: 'manual' });
  const loc = new URL(start.headers.get('location'));
  const flowCookie = cookieFrom(start.headers, 'sp_oauth');
  ok(start.status === 302 && loc.href.startsWith(`${AUTH}/authorize`) && loc.searchParams.get('provider') === 'github', 'login: redirects to Supabase /authorize for GitHub');
  ok(loc.searchParams.get('code_challenge_method') === 's256' && /^[A-Za-z0-9_-]{43}$/.test(loc.searchParams.get('code_challenge') || ''), 'login: uses PKCE S256');
  ok(!loc.searchParams.get('scopes'), 'login: requests no extra OAuth scopes (no repo access)');
  ok(flowCookie && /HttpOnly/i.test(flowCookie.full) && /SameSite=Lax/i.test(flowCookie.full) && /Path=\/auth\/github/.test(flowCookie.full), 'login: PKCE verifier kept in HttpOnly flow cookie scoped to /auth/github');

  // callback without the flow cookie (e.g. a code delivered to another browser)
  const codeOnly = new URL((await fetch(loc.href, { redirect: 'manual', headers: { 'x-test-github-user': 'mallory' } })).headers.get('location'));
  let cb = await fetch(`${BASE}/auth/github/callback${codeOnly.search}`, { redirect: 'manual' });
  ok(cb.status === 302 && /discuss=signin-expired/.test(cb.headers.get('location')) && !cookieFrom(cb.headers, 'sp_member'), 'callback: rejected without the browser\'s flow cookie (login CSRF)');

  // callback with a flow cookie from a *different* start: PKCE verifier mismatch
  const other = await fetch(`${BASE}/auth/github?return=/blog`, { redirect: 'manual' });
  const otherFlow = cookieFrom(other.headers, 'sp_oauth');
  const code2 = new URL((await fetch(loc.href, { redirect: 'manual', headers: { 'x-test-github-user': 'mallory' } })).headers.get('location'));
  cb = await fetch(`${BASE}/auth/github/callback${code2.search}`, { redirect: 'manual', headers: { Cookie: otherFlow.pair } });
  ok(/discuss=signin-failed/.test(cb.headers.get('location')) && !cookieFrom(cb.headers, 'sp_member'), 'callback: code + wrong PKCE verifier is refused');

  // user cancels on GitHub
  const denied = new URL((await fetch(loc.href, { redirect: 'manual', headers: { 'x-test-github-user': 'alice', 'x-test-deny': '1' } })).headers.get('location'));
  cb = await fetch(`${BASE}/auth/github/callback${denied.search}`, { redirect: 'manual', headers: { Cookie: flowCookie.pair } });
  ok(/discuss=signin-cancelled/.test(cb.headers.get('location')), 'callback: cancelled sign-in returns to the post with a notice');

  // open-redirect attempt through ?return=
  const evil = await signIn('erin', 'https://evil.example/steal');
  ok(evil.done.headers.get('location').startsWith('/blog?'), 'login: ?return= cannot redirect off-site');

  const revokedBefore = gotrue.revoked.length;
  const alice = await signIn('alice', `/blog/${P}`);
  ok(alice.done.status === 302 && alice.done.headers.get('location') === `/blog/${P}?discuss=signed-in#discussion`, 'callback: success returns to the article');
  ok(alice.member && /HttpOnly/i.test(alice.member.full) && /SameSite=Strict/i.test(alice.member.full), 'member cookie is HttpOnly + SameSite=Strict');
  ok(gotrue.revoked.length === revokedBefore + 1, 'Supabase session revoked right after reading the identity (no lingering tokens)');
  const A = alice.cookie;
  r = await api('GET', '/api/discuss/session', { cookie: A });
  ok(r.json.member && r.json.member.login === 'alice' && r.json.member.name === 'Alice Liddell' && r.json.member.profileUrl === 'https://github.com/alice' && /^https:\/\/avatars\.githubusercontent\.com\//.test(r.json.member.avatar), 'session: GitHub identity (login, name, avatar, profile URL)');
  ok(!r.text.includes('@users.example'), 'session: member email is never sent to the browser');

  const B = (await signIn('bob', `/blog/${P}`)).cookie;
  const C = (await signIn('charlie', `/blog/${P}`)).cookie;
  const M = (await signIn('mallory', `/blog/${P}`)).cookie;
  const D = (await signIn('dave', `/blog/${P}`)).cookie;

  // tampered / forged / expired cookies
  const [payload, sig] = decodeURIComponent(A.split('=')[1]).split('.');
  const forgedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), u: 'b0b00000-0000-4000-8000-000000000002' })).toString('base64url');
  r = await api('GET', '/api/discuss/session', { cookie: `sp_member=${forgedPayload}.${sig}` });
  ok(r.json.member === null && /sp_member=;/.test(r.headers.get('set-cookie') || ''), 'tampered member cookie rejected and cleared');
  const signer = createSigner(secret);
  const expired = signer.sign({ u: 'a11ce000-0000-4000-8000-000000000001', v: 1, x: Date.now() - 1000 }, 'member');
  r = await api('GET', '/api/discuss/session', { cookie: `sp_member=${encodeURIComponent(expired)}` });
  ok(r.json.member === null, 'expired member session rejected');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: `sp_member=${encodeURIComponent(expired)}`, body: { content: 'hi' } });
  ok(r.status === 400 || r.status === 401, 'expired session cannot post as the member', r.status);
  const wrongKey = createSigner('not-the-secret').sign({ u: 'a11ce000-0000-4000-8000-000000000001', v: 1, x: Date.now() + 1e6 }, 'member');
  r = await api('GET', '/api/discuss/session', { cookie: `sp_member=${encodeURIComponent(wrongKey)}` });
  ok(r.json.member === null, 'cookie signed with another key rejected');

  // logout revokes server-side
  const erin = (await signIn('erin', `/blog/${P}`)).cookie;
  r = await api('POST', '/api/discuss/logout', { cookie: erin, csrf: null });
  ok(r.status === 403, 'logout requires the CSRF header');
  r = await api('POST', '/api/discuss/logout', { cookie: erin });
  ok(r.status === 200 && /sp_member=;/.test(r.headers.get('set-cookie') || ''), 'logout clears the cookie');
  r = await api('GET', '/api/discuss/session', { cookie: erin });
  ok(r.json.member === null, 'old cookie is revoked after logout (session version bump)');

  /* ================= Comments + threading ================= */
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: A, csrf: null, body: { content: 'x' } });
  ok(r.status === 403, 'write without CSRF header rejected');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: A, origin: 'https://evil.example', body: { content: 'x' } });
  ok(r.status === 403, 'write from a foreign Origin rejected');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: A, who: 'alice', body: { content: 'Great explanation of the **MESI** protocol!', clientToken: 'tok-alice-1' } });
  ok(r.status === 201 && r.json.comment.status === 'pending' && r.json.comment.author.login === 'alice', 'member creates a top-level comment (pending by default)', r.json);
  const rootA = r.json.comment;
  ok(r.json.comment.html.includes('<strong>MESI</strong>'), 'comment Markdown rendered server-side');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: A, who: 'alice', body: { content: 'Great explanation of the **MESI** protocol!', clientToken: 'tok-alice-1' } });
  ok(r.status === 200 && r.json.duplicate === true && r.json.comment.id === rootA.id, 'retry with the same client token is idempotent (no duplicate)');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: A, who: 'alice', body: { content: 'Great explanation of the **MESI** protocol!', clientToken: 'tok-alice-2' } });
  ok(r.status === 409, 'same content posted again within minutes is refused as a duplicate');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: B, who: 'bob', body: { content: 'stolen token', clientToken: 'tok-alice-1' } });
  ok(r.status === 409, 'another user cannot replay someone else\'s client token');

  r = await api('GET', `/api/blogs/${P}/comments`);
  ok(r.status === 200 && r.json.threads.length === 0 && r.json.total === 0, 'pending comment hidden from anonymous visitors');
  r = await api('GET', `/api/blogs/${P}/comments`, { cookie: B });
  ok(r.json.threads.length === 0, 'pending comment hidden from other members');
  r = await api('GET', `/api/blogs/${P}/comments`, { cookie: A });
  ok(r.json.threads.length === 1 && r.json.threads[0].status === 'pending' && r.json.threads[0].mine === true, 'author sees their own pending comment with its moderation state');

  r = await adm('POST', `/api/admin/comments/${rootA.id}/moderate`, { action: 'approve' });
  ok(r.status === 200 && r.json.comment.status === 'approved', 'admin approves');
  r = await api('GET', `/api/blogs/${P}/comments`);
  ok(r.json.threads.length === 1 && r.json.threads[0].id === rootA.id && r.json.total === 1, 'approved comment becomes visible publicly');
  ok(!('source' in r.json.threads[0]) && !r.text.includes('guest_email') && !r.text.includes('client_token'), 'public payload has no raw source, emails or tokens');

  // replies
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: B, who: 'bob', body: { content: 'Thanks!', replyTo: rootA.id } });
  const replyB = r.json.comment;
  ok(r.status === 201 && replyB.threadId === rootA.id && replyB.replyTo === null, 'reply to a top-level comment');
  await adm('POST', `/api/admin/comments/${replyB.id}/moderate`, { action: 'approve' });
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: C, who: 'charlie', body: { content: 'I have a question about invalidation.', replyTo: replyB.id } });
  const replyC = r.json.comment;
  ok(r.status === 201 && replyC.threadId === rootA.id && replyC.replyTo && replyC.replyTo.id === replyB.id, 'reply to a reply stays in the original thread, keeps its recipient');
  await adm('POST', `/api/admin/comments/${replyC.id}/moderate`, { action: 'approve' });
  r = await api('GET', `/api/blogs/${P}/comments`);
  let t = r.json.threads[0];
  ok(t.replies.length === 2 && t.replyCount === 2 && t.replies[1].replyTo && t.replies[1].replyTo.name === 'Bob Builder', 'thread shows "Charlie replying to Bob" two levels deep, reply count 2');
  ok(t.replies.every((x) => !x.replies), 'no third visual level');

  // invalid / cross-post / mismatched parents
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: B, who: 'bob', body: { content: 'ghost', replyTo: '00000000-0000-4000-8000-000000000000' } });
  ok(r.status === 400, 'reply to a non-existent comment rejected');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: B, who: 'bob', body: { content: 'bad id', replyTo: 'not-a-uuid' } });
  ok(r.status === 400, 'malformed parent id rejected');
  r = await api('POST', `/api/blogs/${P2}/comments`, { cookie: B, who: 'bob', body: { content: 'cross post', replyTo: rootA.id } });
  ok(r.status === 400, 'cross-post reply rejected');
  const rootP2 = (await adm('POST', `/api/blogs/${P2}/comments`, { content: 'Author note on P2', asAuthor: true })).json.comment;
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: B, who: 'bob', body: { content: 'mismatch', replyTo: replyC.id, parentId: rootP2.id } });
  ok(r.status === 400, 'parentId that disagrees with the reply target rejected');
  r = await api('POST', `/api/blogs/${DRAFT}/comments`, { cookie: B, who: 'bob', body: { content: 'draft?' } });
  ok(r.status === 404, 'cannot comment on an unpublished post');
  r = await api('GET', `/api/blogs/${DRAFT}/comments`);
  ok(r.status === 404, 'draft discussion not readable publicly');
  r = await api('POST', '/api/blogs/does-not-exist/comments', { cookie: B, who: 'bob', body: { content: 'x' } });
  ok(r.status === 404, 'comment on a missing post rejected');

  // editing
  const pendingC = (await api('POST', `/api/blogs/${P}/comments`, { cookie: C, who: 'charlie', body: { content: 'draft thought', replyTo: rootA.id } })).json.comment;
  r = await api('PATCH', `/api/comments/${pendingC.id}`, { cookie: C, who: 'charlie', body: { content: 'refined thought', expectedUpdatedAt: pendingC.updatedAt } });
  ok(r.status === 200 && r.json.comment.status === 'pending' && r.json.comment.html.includes('refined') && !r.json.review, 'edit own pending comment (stays pending)');
  r = await api('PATCH', `/api/comments/${rootA.id}`, { cookie: B, who: 'bob', body: { content: 'hijack' } });
  ok(r.status === 403, 'cannot edit another user\'s comment');
  r = await api('PATCH', `/api/comments/${rootA.id}`, { body: { content: 'anon' } });
  ok(r.status === 401, 'anonymous edit rejected');
  r = await api('PATCH', `/api/comments/${rootA.id}`, { cookie: A, who: 'alice', body: { content: 'stale', expectedUpdatedAt: '2000-01-01T00:00:00.000Z' } });
  ok(r.status === 409, 'stale edit (concurrent change) rejected with 409');
  const fresh = (await api('GET', `/api/blogs/${P}/comments`, { cookie: A })).json.threads[0];
  r = await api('PATCH', `/api/comments/${rootA.id}`, { cookie: A, who: 'alice', body: { content: 'Great explanation of MESI. Edited: what about MOESI?', expectedUpdatedAt: fresh.updatedAt } });
  ok(r.status === 200 && r.json.review === true && r.json.comment.editPending === true, 'editing an approved comment sends the edit to review');
  r = await api('GET', `/api/blogs/${P}/comments`);
  ok(!r.json.threads[0].html.includes('MOESI') && r.json.threads[0].html.includes('MESI'), 'public keeps seeing the approved text until the edit is reviewed');
  r = await adm('GET', '/api/admin/comments?queue=pending');
  const queued = r.json.items.find((x) => x.id === rootA.id);
  ok(queued && queued.pendingHtml && queued.pendingHtml.includes('MOESI'), 'pending edit appears in the moderation queue with the proposed text');
  await adm('POST', `/api/admin/comments/${rootA.id}/moderate`, { action: 'approve' });
  r = await api('GET', `/api/blogs/${P}/comments`);
  ok(r.json.threads[0].html.includes('MOESI') && r.json.threads[0].editedAt, 'approved edit goes live with an edited indicator');

  /* ================= Reactions ================= */
  r = await api('PUT', `/api/comments/${replyB.id}/reactions/%2B1`);
  ok(r.status === 401, 'reactions require GitHub sign-in');
  r = await api('PUT', `/api/comments/${replyB.id}/reactions/%2B1`, { cookie: A, who: 'alice' });
  ok(r.status === 200 && r.json.reactions['+1'] === 1 && r.json.viewerReactions.includes('+1'), 'add reaction');
  r = await api('PUT', `/api/comments/${replyB.id}/reactions/%2B1`, { cookie: A, who: 'alice' });
  ok(r.json.reactions['+1'] === 1, 'same reaction twice does not double count');
  r = await api('PUT', `/api/comments/${replyB.id}/reactions/rocket`, { cookie: A, who: 'alice' });
  ok(r.json.reactions['+1'] === 1 && r.json.reactions.rocket === 1, 'different reaction types coexist');
  r = await api('DELETE', `/api/comments/${replyB.id}/reactions/rocket`, { cookie: A, who: 'alice' });
  ok(!r.json.reactions.rocket && !r.json.viewerReactions.includes('rocket'), 'toggle a reaction off');
  r = await api('PUT', `/api/comments/${replyB.id}/reactions/poop`, { cookie: A, who: 'alice' });
  ok(r.status === 400, 'unknown reaction rejected');
  r = await api('PUT', `/api/comments/${pendingC.id}/reactions/heart`, { cookie: A, who: 'alice' });
  ok(r.status === 404, 'cannot react to a pending comment');

  const reactors = [A, B, C, D];
  await Promise.all(reactors.flatMap((ck, i) => Array.from({ length: 4 }, () => api('PUT', `/api/comments/${rootA.id}/reactions/heart`, { cookie: ck, who: `r${i}` }))));
  r = await api('GET', `/api/blogs/${P}/comments`, { cookie: B });
  ok(r.json.threads[0].reactions.heart === 4, '16 concurrent requests from 4 members count exactly 4 hearts', r.json.threads[0].reactions);
  ok(r.json.threads[0].viewerReactions.includes('heart'), 'list highlights the viewer\'s own reactions');
  await Promise.all(reactors.map((ck, i) => api('DELETE', `/api/comments/${rootA.id}/reactions/heart`, { cookie: ck, who: `r${i}` })));
  r = await api('GET', `/api/blogs/${P}/comments`);
  ok(!r.json.threads[0].reactions.heart, 'concurrent removals bring the count back to zero');

  /* ================= Moderation ================= */
  r = await api('GET', '/api/admin/comments?queue=pending', { cookie: A, csrf: null });
  ok(r.status === 401, 'members cannot read the moderation queue');
  r = await api('POST', `/api/admin/comments/${pendingC.id}/moderate`, { cookie: A, csrf: 'sp-admin', body: { action: 'approve' } });
  ok(r.status === 401, 'members cannot moderate');
  r = await api('POST', `/api/admin/comments/${pendingC.id}/moderate`, { cookie: ADMIN, csrf: null, body: { action: 'approve' } });
  ok(r.status === 403, 'admin moderation requires the CSRF header');
  r = await adm('GET', '/api/admin/comments/counts');
  ok(r.status === 200 && r.json.counts.pending >= 1, 'moderation counts', r.json);

  r = await adm('POST', `/api/admin/comments/${pendingC.id}/moderate`, { action: 'reject' });
  r = await api('GET', `/api/blogs/${P}/comments`, { cookie: C });
  ok(!r.json.threads[0].replies.some((x) => x.id === pendingC.id), 'rejected comment hidden (even from its author)');
  r = await adm('GET', '/api/admin/comments?queue=rejected');
  ok(r.json.items.some((x) => x.id === pendingC.id), 'rejected queue lists it');

  r = await adm('POST', `/api/admin/comments/${replyB.id}/moderate`, { action: 'pin' });
  ok(r.status === 400, 'replies cannot be pinned');
  const second = (await api('POST', `/api/blogs/${P}/comments`, { cookie: D, who: 'dave', body: { content: 'A second, later thread' } })).json.comment;
  await adm('POST', `/api/admin/comments/${second.id}/moderate`, { action: 'approve' });
  r = await adm('POST', `/api/admin/comments/${second.id}/moderate`, { action: 'pin' });
  ok(r.status === 200 && r.json.comment.pinned, 'admin pins a comment');
  r = await api('GET', `/api/blogs/${P}/comments`);
  ok(r.json.threads[0].id === second.id && r.json.threads[0].pinned, 'pinned comment listed first');
  await adm('POST', `/api/admin/comments/${second.id}/moderate`, { action: 'unpin' });

  const authorReply = await adm('POST', `/api/blogs/${P}/comments`, { content: 'Author here: MOESI adds an Owned state.', replyTo: rootA.id, asAuthor: true });
  ok(authorReply.status === 201 && authorReply.json.comment.status === 'approved' && authorReply.json.comment.author.isAuthor && authorReply.json.comment.author.kind === 'admin', 'admin reply as the blog author is published immediately');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: A, who: 'alice', body: { content: 'I am the author', asAuthor: true } });
  ok(r.status === 201 && r.json.comment.author.kind === 'member' && r.json.comment.status === 'pending', 'asAuthor flag from a non-admin is ignored');

  // reports
  r = await api('POST', `/api/comments/${replyB.id}/report`, { body: { reason: 'spam' } });
  ok(r.status === 401, 'reporting requires sign-in');
  r = await api('POST', `/api/comments/${replyB.id}/report`, { cookie: C, who: 'charlie', body: { reason: 'off-topic', note: 'not about caches' } });
  ok(r.status === 200 && r.json.reported, 'member reports a comment');
  r = await api('POST', `/api/comments/${replyB.id}/report`, { cookie: C, who: 'charlie', body: { reason: 'spam' } });
  ok(r.json.already === true, 'repeat report is idempotent');
  r = await api('POST', `/api/comments/${replyB.id}/report`, { cookie: B, who: 'bob', body: { reason: 'spam' } });
  ok(r.status === 400, 'cannot report your own comment');
  r = await adm('GET', '/api/admin/comments?queue=reported');
  const rep = r.json.items.find((x) => x.id === replyB.id);
  ok(rep && rep.reports.length === 1 && rep.reports[0].reason === 'off-topic', 'reported queue shows reason and note');
  await adm('POST', `/api/admin/comments/${replyB.id}/moderate`, { action: 'dismiss-reports' });
  r = await adm('GET', '/api/admin/comments?queue=reported');
  ok(!r.json.items.some((x) => x.id === replyB.id), 'dismissed reports leave the queue');

  // trust + auto-approve, ban
  r = await adm('GET', '/api/admin/comments?queue=approved');
  const aliceId = r.json.items.find((x) => x.author.login === 'alice').author.userId;
  await adm('PATCH', `/api/admin/members/${aliceId}`, { trusted: true });
  await adm('PUT', '/api/admin/discussion/settings', { autoApproveTrusted: true });
  r = await api('POST', `/api/blogs/${P2}/comments`, { cookie: A, who: 'alice', body: { content: 'Trusted members skip the queue' } });
  ok(r.status === 201 && r.json.comment.status === 'approved', 'trusted member auto-approved when the setting is on');
  const trustedComment = r.json.comment;
  r = await api('PATCH', `/api/comments/${trustedComment.id}`, { cookie: A, who: 'alice', body: { content: 'Trusted members skip the queue (edited)' } });
  ok(r.json.review === false && r.json.comment.editedAt, 'trusted member edits publish directly');
  await adm('PUT', '/api/admin/discussion/settings', { autoApproveTrusted: false });
  r = await adm('PUT', '/api/admin/discussion/settings', { autoApproveTrusted: 'yes' });
  ok(r.status === 400, 'settings are type-checked');
  const malloryId = 'aa110000-0000-4000-8000-000000000004';
  await adm('PATCH', `/api/admin/members/${malloryId}`, { banned: true });
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: M, who: 'mallory', body: { content: 'spam spam' } });
  ok(r.status === 403, 'banned member cannot post');
  r = await api('PUT', `/api/comments/${rootA.id}/reactions/eyes`, { cookie: M, who: 'mallory' });
  ok(r.status === 403, 'banned member cannot react');

  // per-post discussion modes
  await adm('PUT', `/api/admin/blogs/${P2}/discussion`, { mode: 'closed' });
  r = await api('POST', `/api/blogs/${P2}/comments`, { cookie: B, who: 'bob', body: { content: 'closed?' } });
  ok(r.status === 403, 'closed discussion refuses new comments');
  r = await api('GET', `/api/blogs/${P2}/comments`);
  ok(r.json.mode === 'closed' && r.json.threads.length >= 1, 'closed discussion stays readable');
  await adm('PUT', `/api/admin/blogs/${P2}/discussion`, { mode: 'hidden' });
  r = await api('GET', `/api/blogs/${P2}/comments`);
  ok(r.json.mode === 'hidden' && r.json.threads.length === 0, 'hidden discussion shows nothing');
  r = await api('GET', '/api/blogs?limit=50');
  ok(!('commentCount' in r.json.posts.find((p) => p.id === P2)), 'hidden discussion has no comment count on the listing');
  r = await adm('PUT', `/api/admin/blogs/${P2}/discussion`, { mode: 'everyone' });
  ok(r.status === 400, 'invalid discussion mode rejected');
  await adm('PUT', `/api/admin/blogs/${P2}/discussion`, { mode: 'open' });
  r = await adm('PUT', `/api/blogs/${P2}`, { title: 'Cache coherency', content: 'Updated body' });
  r = await api('GET', `/api/blogs/${P2}/comments`);
  ok(r.json.mode === 'open', 'editing a post without a discussion field keeps its mode');

  r = await api('GET', '/api/blogs?limit=50');
  ok(r.json.posts.find((p) => p.id === P).commentCount === 5, 'comment count per post on the blog listing', r.json.posts.find((p) => p.id === P));

  // deleting
  r = await api('DELETE', `/api/comments/${rootA.id}`, { cookie: B, who: 'bob' });
  ok(r.status === 403, 'cannot delete another user\'s comment');
  r = await api('DELETE', `/api/comments/${rootA.id}`, { cookie: A, who: 'alice' });
  ok(r.status === 200, 'delete own comment');
  r = await api('GET', `/api/blogs/${P}/comments`);
  t = r.json.threads.find((x) => x.id === rootA.id);
  ok(t && t.removed && t.author === null && !t.html && t.replies.length === 3, 'deleted root keeps its replies under a placeholder (thread intact)');
  r = await adm('GET', '/api/admin/comments?queue=deleted');
  ok(r.json.items.some((x) => x.id === rootA.id && x.deletedBy === 'author'), 'deleted queue shows who deleted it');
  r = await adm('DELETE', `/api/admin/comments/${second.id}`);
  ok(r.status === 409, 'purge refused for a live comment');
  r = await adm('POST', `/api/admin/comments/${rootA.id}/moderate`, { action: 'restore' });
  ok(r.json.comment.status === 'approved', 'admin restores a deleted comment');
  await adm('POST', `/api/admin/comments/${second.id}/moderate`, { action: 'delete' });
  r = await adm('DELETE', `/api/admin/comments/${second.id}`);
  ok(r.status === 200 && r.json.purged, 'admin permanently removes a deleted comment');
  r = await adm('GET', '/api/admin/comments?queue=deleted');
  ok(!r.json.items.some((x) => x.id === second.id), 'purged comment is gone');

  /* ================= Security ================= */
  const nasty = '<script>alert(1)</script> <img src=x onerror=alert(2)> [click](javascript:alert(3)) <a href="javascript:alert(4)">x</a> ![p](javascript:alert(5)) "><svg onload=alert(6)> \u0001C0\u0002';
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: D, who: 'dave', body: { content: nasty } });
  const xss = r.json.comment;
  const realTags = (xss.html.match(/<[a-z][^>]*>/gi) || []);
  ok(r.status === 201 && realTags.every((tg) => /^<(p|br \/|a href="https?:[^"]*"[^>]*)>$/i.test(tg) || tg === '<p>') && !realTags.some((tg) => /on\w+=|javascript:/i.test(tg)) && xss.html.includes('&lt;script&gt;') && !/[\u0001\u0002]/.test(xss.html), 'malicious HTML / script injection is escaped (only <p> survives as markup)', realTags);
  ok(require('../../lib/discussions/render').isSafeHtml(xss.html), 'rendered output passes the server HTML allowlist');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: D, who: 'dave', body: { content: 'a'.repeat(5001) } });
  ok(r.status === 400 && r.json.field === 'content', 'oversized comment rejected');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: D, who: 'dave', raw: JSON.stringify({ content: 'x'.repeat(70 * 1024) }) });
  ok(r.status === 413, 'oversized request body rejected (413)');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: D, who: 'dave', raw: '{not json' });
  ok(r.status === 400 && !/SyntaxError|at JSON/.test(r.text), 'invalid JSON rejected without leaking internals');
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: D, who: 'dave', body: { content: '   \n​  ' } });
  ok(r.status === 400, 'empty / invisible-only comment rejected');
  r = await api('GET', `/api/blogs/${P}/comments?cursor=garbage`);
  ok(r.status === 400 && r.json.error === 'Invalid cursor', 'invalid cursor handled');

  // rate limiting (Dave already posted a little; keep going until the 10-minute limit)
  let limited = null;
  for (let i = 0; i < 10 && !limited; i += 1) {
    const x = await api('POST', `/api/blogs/${P}/comments`, { cookie: D, who: 'dave', body: { content: `Rate test ${i}` } });
    if (x.status === 429) limited = x;
  }
  ok(limited && Number(limited.headers.get('retry-after')) > 0, 'members are rate limited (429 + Retry-After)');

  /* ================= Guests ================= */
  let s = (await api('GET', '/api/discuss/session')).json;
  r = await api('POST', `/api/blogs/${P}/comments`, { who: 'g1', body: { content: 'Guest hello', name: 'Grace', email: 'grace@example.com' } });
  ok(r.status === 400 && r.json.field === 'form', 'guest submission needs a form token');
  r = await api('POST', `/api/blogs/${P}/comments`, { who: 'g1', body: { content: 'Guest hello', name: 'Grace', email: 'grace@example.com', formToken: s.formToken } });
  ok(r.status === 400 && r.json.retry, 'guest submitted faster than a human could is refused');
  await sleep(2700);
  r = await api('POST', `/api/blogs/${P}/comments`, { who: 'g1', body: { content: 'Guest hello', name: 'Grace', email: 'grace@example.com', formToken: s.formToken, website: 'http://spam' } });
  ok(r.status === 400, 'honeypot field trips spam protection');
  s = (await api('GET', '/api/discuss/session')).json;
  await sleep(2700);
  r = await api('POST', `/api/blogs/${P}/comments`, { who: 'g2', body: { content: 'Hi', name: 'Sarthak Panda', email: 'x@example.com', formToken: s.formToken } });
  ok(r.status === 400 && r.json.field === 'name', 'guest cannot use the blog author\'s name');
  r = await api('POST', `/api/blogs/${P}/comments`, { who: 'g3', body: { content: 'Hi', name: 'alice', email: 'x@example.com', formToken: s.formToken } });
  ok(r.status === 400 && r.json.field === 'name', 'guest cannot impersonate a GitHub member\'s login');
  r = await api('POST', `/api/blogs/${P}/comments`, { who: 'g4', body: { content: 'Hi', name: 'Grace', email: 'not-an-email', formToken: s.formToken } });
  ok(r.status === 400 && r.json.field === 'email', 'guest email validated');
  r = await api('POST', `/api/blogs/${P}/comments`, { who: 'g5', body: { content: 'https://a.example https://b.example https://c.example https://d.example', name: 'Linky', email: 'l@example.com', formToken: s.formToken } });
  ok(r.status === 400, 'guest link limit');
  r = await api('POST', `/api/blogs/${P}/comments`, { who: 'g6', body: { content: 'A guest question about **false sharing**.', name: 'Grace Hopper', email: 'Grace@Example.com', formToken: s.formToken, replyTo: replyC.id, clientToken: 'guest-token-1' } });
  ok(r.status === 201 && r.json.comment.status === 'pending' && r.json.receipt && r.json.comment.author.kind === 'guest', 'guest comment accepted into the moderation queue with a receipt');
  const guestC = r.json.comment;
  const receipt = r.json.receipt;
  r = await api('POST', '/api/discuss/receipts', { body: { receipts: [receipt, 'forged.receipt'] } });
  ok(r.json.comments.length === 1 && r.json.comments[0].status === 'pending' && !r.text.includes('example.com'), 'guest can check their comment\'s state (forged receipts ignored, no email)');
  r = await api('GET', `/api/blogs/${P}/comments`);
  ok(!r.text.includes(guestC.id), 'guest pending comment hidden publicly');
  await adm('POST', `/api/admin/comments/${guestC.id}/moderate`, { action: 'approve' });
  r = await api('GET', `/api/blogs/${P}/comments`);
  const g = r.json.threads.flatMap((x) => x.replies).find((x) => x.id === guestC.id);
  ok(g && g.author.kind === 'guest' && !g.author.profileUrl && !g.author.avatar && !r.text.toLowerCase().includes('grace@example.com'), 'approved guest comment shows as Guest without email or profile link');
  r = await adm('GET', '/api/admin/comments?queue=approved');
  ok(r.json.items.find((x) => x.id === guestC.id).author.email === 'grace@example.com', 'admin can see the guest email (private)');
  r = await api('PUT', `/api/comments/${guestC.id}/reactions/heart`, { who: 'g6' });
  ok(r.status === 401, 'guests cannot react');
  let glimit = null;
  for (let i = 0; i < 5 && !glimit; i += 1) {
    const x = await api('POST', `/api/blogs/${P}/comments`, { who: 'g7', body: { content: `guest flood ${i}`, name: 'Flood', email: 'f@example.com', formToken: s.formToken } });
    if (x.status === 429) glimit = x;
  }
  ok(glimit, 'guests are rate limited per (hashed) IP');
  await adm('PUT', '/api/admin/discussion/settings', { guestMode: false });
  r = await api('POST', `/api/blogs/${P}/comments`, { who: 'g8', body: { content: 'guest off', name: 'Nope', email: 'n@example.com', formToken: s.formToken } });
  ok(r.status === 401, 'guest mode can be switched off without code changes');
  r = await api('GET', '/api/discuss/session');
  ok(r.json.guestMode === false, 'session reports guest mode off');
  await adm('PUT', '/api/admin/discussion/settings', { guestMode: true });

  /* ================= Pagination ================= */
  const P3 = await mkPost('Pagination');
  for (let i = 0; i < 13; i += 1) await adm('POST', `/api/blogs/${P3}/comments`, { content: `Thread ${i}`, asAuthor: true });
  r = await api('GET', `/api/blogs/${P3}/comments`);
  const p1 = r.json;
  r = await api('GET', `/api/blogs/${P3}/comments?cursor=${encodeURIComponent(p1.next)}`);
  const p2 = r.json;
  const ids = [...p1.threads, ...p2.threads].map((x) => x.id);
  ok(p1.threads.length === 10 && p1.next && p2.threads.length === 3 && !p2.next && new Set(ids).size === 13, 'cursor pagination: 10 + 3, no duplicates, no gaps');
  ok(p1.threads[0].html.includes('Thread 0') && p2.threads[2].html.includes('Thread 12'), 'oldest-first order across pages');
  r = await api('GET', `/api/blogs/${P3}/comments?sort=newest`);
  ok(r.json.threads[0].html.includes('Thread 12'), 'newest-first sort');
  r = await api('GET', `/api/blogs/${P3}/comments?limit=500`);
  ok(r.json.threads.length <= 25, 'page size is capped');

  /* ================= Post deletion cleans up ================= */
  const P4 = await mkPost('Short lived');
  const c4 = (await adm('POST', `/api/blogs/${P4}/comments`, { content: 'bye', asAuthor: true })).json.comment;
  await adm('DELETE', `/api/blogs/${P4}`);
  r = await adm('GET', '/api/admin/comments?queue=approved');
  ok(!r.json.items.some((x) => x.id === c4.id), 'deleting a post removes its comments');

  /* ================= Global switch + error hygiene ================= */
  await adm('PUT', '/api/admin/discussion/settings', { enabled: false });
  r = await api('POST', `/api/blogs/${P}/comments`, { cookie: B, who: 'bob', body: { content: 'paused?' } });
  ok(r.status === 403, 'discussions can be paused site-wide');
  await adm('PUT', '/api/admin/discussion/settings', { enabled: true });
  r = await api('GET', `/blog/${P}`);
  ok(r.status === 200 && r.text.includes('commentCount'), 'article page embeds the comment count');

  return { failures, passes };
};
