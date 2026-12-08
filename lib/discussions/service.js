'use strict';
/**
 * Discussion rules. Everything that decides who may see or change what lives
 * here, on the server: the browser only sends intentions (content, which comment
 * it answers) and never identity, role, status or thread position.
 */
const { renderComment } = require('./render');

const REACTIONS = ['+1', 'heart', 'rocket', 'eyes', 'tada'];
const REPORT_REASONS = ['spam', 'abuse', 'off-topic', 'other'];
const LIMITS = { content: 5000, lines: 300, name: 60, email: 200, guestLinks: 3, memberLinks: 15, page: 10, maxPage: 25 };
const MODES = ['open', 'closed', 'hidden'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POST_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const bad = (msg, extra) => new HttpError(400, msg, extra);

/** Strips control / zero-width / bidi-override characters, normalises newlines. */
function cleanText(s) {
  return String(s == null ? '' : s)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}
const linkCount = (s) => (s.match(/https?:\/\//gi) || []).length;
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function encodeCursor(row) { return Buffer.from(JSON.stringify([row.created_at, row.id])).toString('base64url'); }
function decodeCursor(c) {
  if (!c) return null;
  try {
    const v = JSON.parse(Buffer.from(String(c), 'base64url').toString('utf-8'));
    if (Array.isArray(v) && v.length === 2 && !Number.isNaN(Date.parse(v[0])) && UUID_RE.test(v[1])) return v;
  } catch { /* fall through */ }
  throw bad('Invalid cursor');
}

function createService({ repo, store, owner, limiter, signer, turnstile }) {
  let settingsCache = null;
  let countsCache = { at: 0, map: null, loading: null };

  /* ---------------- settings & post context ---------------- */
  async function settings() {
    if (settingsCache && Date.now() - settingsCache.at < 30000) return settingsCache.value;
    const raw = await repo.getSettings();
    const value = { enabled: raw.enabled !== false, guestMode: raw.guest_mode !== false, autoApproveTrusted: raw.auto_approve_trusted === true };
    settingsCache = { at: Date.now(), value };
    return value;
  }
  async function updateSettings(patch) {
    const map = { enabled: 'enabled', guestMode: 'guest_mode', autoApproveTrusted: 'auto_approve_trusted' };
    for (const [k, col] of Object.entries(map)) {
      if (k in patch) {
        if (typeof patch[k] !== 'boolean') throw bad(`${k} must be true or false`);
        await repo.setSetting(col, patch[k]);
      }
    }
    settingsCache = null;
    return settings();
  }

  async function postContext(postId, viewer) {
    if (!POST_ID_RE.test(String(postId || ''))) throw new HttpError(404, 'Post not found');
    const post = await store.get(postId);
    if (!post || (post.published === false && !viewer.isAdmin)) throw new HttpError(404, 'Post not found');
    const mode = MODES.includes(post.discussion) ? post.discussion : 'open';
    return { post, mode };
  }

  function invalidateCounts() { countsCache.at = 0; }
  /** Approved comment counts per post, cached for a minute (served stale while refreshing). */
  async function countsByPost() {
    const fresh = Date.now() - countsCache.at < 60000;
    if (countsCache.map && fresh) return countsCache.map;
    if (!countsCache.loading) {
      countsCache.loading = repo.countsByPost()
        .then((map) => { countsCache = { at: Date.now(), map, loading: null }; return map; })
        .catch((e) => { countsCache.loading = null; if (countsCache.map) return countsCache.map; throw e; });
    }
    return countsCache.map || countsCache.loading;
  }

  /* ---------------- presentation ---------------- */
  const isMine = (row, viewer) => Boolean(
    (viewer.member && row.author_kind === 'member' && row.user_id === viewer.member.id)
    || (viewer.isAdmin && row.author_kind === 'admin'));

  function authorOf(row) {
    if (row.author_kind === 'guest') return { kind: 'guest', name: row.author_name, login: null, avatar: null, profileUrl: null, isAuthor: false };
    const login = row.author_login || null;
    return {
      kind: row.author_kind,
      name: row.author_name,
      login,
      avatar: row.author_avatar || null,
      profileUrl: login ? `https://github.com/${login}` : null,
      isAuthor: row.author_kind === 'admin' || Boolean(login && owner.login && login.toLowerCase() === owner.login.toLowerCase()),
    };
  }

  function toDto(row, viewer, reacted) {
    const base = { id: row.id, threadId: row.parent_id || null, createdAt: row.created_at, replyCount: row.reply_count || 0 };
    if (row.status === 'deleted' || row.status === 'rejected') {
      return { ...base, removed: true, author: null, html: '', reactions: {}, viewerReactions: [] };
    }
    const mine = isMine(row, viewer);
    const dto = {
      ...base,
      removed: false,
      status: row.status,
      pinned: Boolean(row.pinned),
      author: authorOf(row),
      html: renderComment(row.content, `${row.id}:${row.updated_at}`),
      editedAt: row.edited_at || null,
      updatedAt: row.updated_at,
      reactions: row.reaction_counts || {},
      viewerReactions: reacted ? [...reacted] : [],
      replyTo: row.reply_to_id && row.reply_to_id !== row.parent_id ? { id: row.reply_to_id } : null,
      mine,
      canEdit: mine && (row.status === 'approved' || row.status === 'pending'),
      canDelete: mine,
      canReport: Boolean(viewer.member) && !mine && row.status === 'approved',
    };
    if (mine) {
      dto.source = row.pending_content != null ? row.pending_content : row.content;
      dto.editPending = row.pending_content != null;
    }
    if (viewer.isAdmin) dto.editPending = row.pending_content != null;
    return dto;
  }

  /* ---------------- reading ---------------- */
  async function list(postId, viewer, { cursor, sort, limit } = {}) {
    const { mode } = await postContext(postId, viewer);
    const s = await settings();
    const meta = { mode, enabled: s.enabled, guestMode: s.guestMode };
    if (mode === 'hidden' && !viewer.isAdmin) return { ...meta, threads: [], next: null, total: 0 };
    const order = sort === 'newest' ? 'newest' : 'oldest';
    const size = Math.min(LIMITS.maxPage, Math.max(1, Number(limit) || LIMITS.page));
    const after = decodeCursor(cursor);
    const viewerId = viewer.member ? viewer.member.id : null;
    const opts = { postId, viewerId, includePending: viewer.isAdmin, sort: order };

    const [pinned, page, total] = await Promise.all([
      after ? Promise.resolve([]) : repo.listThreads({ ...opts, pinned: true, limit: 10 }),
      repo.listThreads({ ...opts, pinned: false, after, limit: size + 1 }),
      repo.countApproved(postId),
    ]);
    const next = page.length > size ? encodeCursor(page[size - 1]) : null;
    const roots = [...pinned, ...page.slice(0, size)];
    const replies = await repo.listReplies({ rootIds: roots.map((r) => r.id), viewerId, includePending: viewer.isAdmin });
    const reacted = await repo.viewerReactions(viewerId, [...roots, ...replies].map((r) => r.id));

    const names = new Map([...roots, ...replies].filter((r) => r.status === 'approved' || r.status === 'pending').map((r) => [r.id, r.author_name]));
    const byRoot = new Map(roots.map((r) => [r.id, []]));
    for (const r of replies) if (byRoot.has(r.parent_id)) byRoot.get(r.parent_id).push(r);

    const threads = roots.map((root) => {
      const dto = toDto(root, viewer, reacted.get(root.id));
      dto.replies = byRoot.get(root.id).map((r) => {
        const d = toDto(r, viewer, reacted.get(r.id));
        if (d.replyTo) d.replyTo.name = names.get(d.replyTo.id) || null;
        return d;
      });
      return dto;
    }).filter((t) => !t.removed || t.replies.length);
    return { ...meta, threads, next, total };
  }

  /* ---------------- writing ---------------- */
  function validateContent(raw, { guest }) {
    const content = cleanText(raw);
    if (!content) throw bad('Write something before posting.', { field: 'content' });
    if (content.length > LIMITS.content) throw bad(`Comments can be up to ${LIMITS.content.toLocaleString('en-US')} characters.`, { field: 'content' });
    if (content.split('\n').length > LIMITS.lines) throw bad(`Comments can be up to ${LIMITS.lines} lines.`, { field: 'content' });
    if (linkCount(content) > (guest ? LIMITS.guestLinks : LIMITS.memberLinks)) {
      throw bad(guest ? `Guest comments can include up to ${LIMITS.guestLinks} links. Sign in with GitHub to share more.` : 'That is a lot of links. Please trim a few.', { field: 'content' });
    }
    return content;
  }

  async function validateGuest(body, meta) {
    const name = cleanText(body.name).replace(/\s+/g, ' ');
    const email = cleanText(body.email).toLowerCase();
    if (name.length < 2 || name.length > LIMITS.name || !/^[\p{L}\p{N}][\p{L}\p{N} .'_-]*$/u.test(name)) {
      throw bad('Use a display name of 2 to 60 letters, numbers, spaces or . \' _ -', { field: 'name' });
    }
    const n = norm(name);
    const reserved = ['admin', 'administrator', 'moderator', 'author', 'owner', 'staff', 'system', norm(owner.name), norm(owner.login)];
    if (reserved.some((r) => r && (n === r || (r.length >= 6 && n.includes(r))))) throw bad('That display name is reserved. Please choose another.', { field: 'name' });
    if (await repo.findMemberByLogin(name.replace(/\s+/g, '-'))) throw bad('That name belongs to a GitHub member here. Sign in with GitHub, or choose another name.', { field: 'name' });
    if (email.length > LIMITS.email || !/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email)) throw bad('Enter a valid email address. It is never shown publicly.', { field: 'email' });

    if (body.website) throw bad('Could not submit this comment.'); // honeypot
    const form = signer.verify(body.formToken, 'form');
    if (!form || Date.now() - form.t < 2500 || Date.now() - form.t > 12 * 3600 * 1000) {
      throw bad('Please wait a moment and submit again.', { field: 'form', retry: true });
    }
    if (turnstile.enabled && !(await turnstile.verify(body.turnstileToken))) throw bad('Verification failed. Please complete the check and try again.', { field: 'turnstile' });
    void meta;
    return { name, email };
  }

  async function resolveTarget(postId, body, viewer) {
    const replyTo = body.replyTo || body.parentId || null;
    if (!replyTo) return { parent_id: null, reply_to_id: null };
    if (!UUID_RE.test(String(replyTo)) || (body.parentId && !UUID_RE.test(String(body.parentId)))) throw bad('That comment does not exist.');
    const target = await repo.getComment(replyTo);
    if (!target || target.post_id !== postId) throw bad('You can only reply to a comment on this post.');
    const usable = (c) => c.status === 'approved' || (c.status === 'pending' && (isMine(c, viewer) || viewer.isAdmin));
    if (!usable(target)) throw bad('That comment is not available for replies.');
    const root = target.parent_id ? await repo.getComment(target.parent_id) : target;
    if (!root || root.post_id !== postId || !usable(root)) throw bad('That thread is not available for replies.');
    if (body.parentId && body.parentId !== root.id) throw bad('Reply target is not in that thread.');
    return { parent_id: root.id, reply_to_id: target.id };
  }

  async function create(viewer, postId, body, meta) {
    const s = await settings();
    const { mode } = await postContext(postId, viewer);
    const asAuthor = body.asAuthor === true && viewer.isAdmin;
    if (!asAuthor) {
      if (!s.enabled) throw new HttpError(403, 'Discussions are paused right now.');
      if (mode !== 'open') throw new HttpError(403, 'Discussion is closed for this post.');
    }

    let identity;
    if (asAuthor) {
      identity = { author_kind: 'admin', author_name: owner.name, author_login: owner.login, author_avatar: owner.avatar };
    } else if (viewer.member) {
      if (viewer.member.banned) throw new HttpError(403, 'Your account cannot post comments here.');
      identity = { author_kind: 'member', user_id: viewer.member.id, author_name: viewer.member.display_name, author_login: viewer.member.github_login, author_avatar: viewer.member.avatar_url };
    } else {
      if (!s.guestMode) throw new HttpError(401, 'Sign in with GitHub to join the discussion.');
      identity = null; // validated below, after cheap checks
    }

    const guest = !identity;
    const content = validateContent(body.content, { guest });
    const token = body.clientToken == null ? null : String(body.clientToken);
    if (token !== null && !/^[A-Za-z0-9_-]{8,64}$/.test(token)) throw bad('Invalid request token.');

    // Idempotent retry: the same submission (same token) returns the comment already created.
    if (token) {
      const existing = await repo.getByClientToken(token);
      if (existing) {
        const same = existing.post_id === postId && existing.content === content
          && ((identity && identity.author_kind !== 'guest' && (existing.user_id || null) === (identity.user_id || null) && existing.author_kind === identity.author_kind) || (guest && existing.author_kind === 'guest'));
        if (!same) throw new HttpError(409, 'This submission was already used. Reload and try again.');
        return { comment: toDto(existing, viewer), duplicate: true, receipt: guest ? signer.sign({ c: existing.id }, 'receipt') : undefined };
      }
    }

    // Rate limits (before any expensive work)
    const ipKey = limiter.hashIp(meta.ip);
    const rules = guest
      ? [{ key: `g10:${ipKey}`, limit: 3, windowMs: 10 * 60e3 }, { key: `gd:${ipKey}`, limit: 10, windowMs: 24 * 3600e3 }, { key: 'g:all', limit: 40, windowMs: 3600e3 }]
      : asAuthor ? [{ key: 'admin', limit: 60, windowMs: 10 * 60e3 }]
        : [{ key: `m10:${identity.user_id}`, limit: 8, windowMs: 10 * 60e3 }, { key: `md:${identity.user_id}`, limit: 60, windowMs: 24 * 3600e3 }, { key: `mi:${ipKey}`, limit: 20, windowMs: 10 * 60e3 }];
    const wait = limiter.take(rules);
    if (wait) throw new HttpError(429, `You are posting too quickly. Try again in ${wait > 90 ? `${Math.ceil(wait / 60)} minutes` : `${wait} seconds`}.`, { retryAfter: wait });

    if (guest) {
      const g = await validateGuest(body, meta);
      identity = { author_kind: 'guest', author_name: g.name, guest_email: g.email };
    }

    const target = await resolveTarget(postId, body, viewer);

    // Duplicate content from the same author within 15 minutes
    const since = new Date(Date.now() - 15 * 60e3).toISOString();
    if (!asAuthor) {
      const recent = await repo.recentByAuthor({ userId: identity.user_id, guestEmail: identity.guest_email, since });
      if (recent.some((r) => r.content === content)) throw new HttpError(409, 'You already posted this comment.');
    }

    const autoApprove = asAuthor || (viewer.member && viewer.member.trusted && s.autoApproveTrusted);
    const row = {
      post_id: postId,
      ...target,
      ...identity,
      content,
      status: autoApprove ? 'approved' : 'pending',
      client_token: token,
      moderated_at: autoApprove ? new Date().toISOString() : null,
    };
    let saved;
    try {
      saved = await repo.insertComment(row);
    } catch (e) {
      if (e.code === 'DUPLICATE') throw new HttpError(409, 'This submission was already received.');
      if (e.code === 'INVALID') throw bad('This comment could not be attached to that thread.');
      throw e;
    }
    if (saved.status === 'approved') invalidateCounts();
    return { comment: toDto(saved, viewer), receipt: guest ? signer.sign({ c: saved.id }, 'receipt') : undefined };
  }

  async function loadOwned(viewer, id) {
    if (!UUID_RE.test(String(id))) throw new HttpError(404, 'Comment not found');
    const row = await repo.getComment(id);
    if (!row) throw new HttpError(404, 'Comment not found');
    if (!isMine(row, viewer)) throw new HttpError(403, 'You can only change your own comments.');
    return row;
  }

  async function edit(viewer, id, body) {
    if (!viewer.member && !viewer.isAdmin) throw new HttpError(401, 'Sign in to edit your comments.');
    const row = await loadOwned(viewer, id);
    if (row.status !== 'approved' && row.status !== 'pending') throw new HttpError(409, 'This comment can no longer be edited.');
    if (viewer.member && row.author_kind === 'member' && viewer.member.banned) throw new HttpError(403, 'Your account cannot edit comments here.');
    const content = validateContent(body.content, { guest: false });
    const wait = limiter.take([{ key: `e:${viewer.member ? viewer.member.id : 'admin'}`, limit: 20, windowMs: 10 * 60e3 }]);
    if (wait) throw new HttpError(429, 'You are editing too quickly. Try again shortly.', { retryAfter: wait });

    const s = await settings();
    const trusted = row.author_kind === 'admin' || (viewer.member && viewer.member.trusted && s.autoApproveTrusted);
    const now = new Date().toISOString();
    let patch;
    if (row.status === 'pending') patch = { content, pending_content: null };
    else if (content === row.content) patch = { pending_content: null };
    else if (trusted) patch = { content, pending_content: null, edited_at: now };
    else patch = { pending_content: content }; // the approved text stays public until the edit is reviewed

    const expected = body.expectedUpdatedAt ? String(body.expectedUpdatedAt) : undefined;
    const saved = await repo.updateComment(row.id, patch, { ifUpdatedAt: expected });
    if (!saved) throw new HttpError(409, 'This comment changed since you started editing. Reload and try again.');
    return { comment: toDto(saved, viewer), review: patch.pending_content != null };
  }

  async function removeOwn(viewer, id) {
    if (!viewer.member && !viewer.isAdmin) throw new HttpError(401, 'Sign in to delete your comments.');
    const row = await loadOwned(viewer, id);
    if (row.status === 'deleted') return { deleted: true };
    await repo.updateComment(row.id, { status: 'deleted', deleted_at: new Date().toISOString(), deleted_by: 'author', pinned: false, pending_content: null });
    invalidateCounts();
    return { deleted: true };
  }

  async function react(viewer, id, reaction, on) {
    if (!viewer.member) throw new HttpError(401, 'Sign in with GitHub to react.');
    if (viewer.member.banned) throw new HttpError(403, 'Your account cannot react here.');
    if (!REACTIONS.includes(reaction)) throw bad('Unknown reaction');
    if (!UUID_RE.test(String(id))) throw new HttpError(404, 'Comment not found');
    const wait = limiter.take([{ key: `r:${viewer.member.id}`, limit: 60, windowMs: 60e3 }]);
    if (wait) throw new HttpError(429, 'Slow down a little.', { retryAfter: wait });
    const row = await repo.getComment(id);
    if (!row || row.status !== 'approved') throw new HttpError(404, 'Comment not found');
    try {
      if (on) await repo.addReaction(id, viewer.member.id, reaction);
      else await repo.removeReaction(id, viewer.member.id, reaction);
    } catch (e) {
      if (e.code === 'INVALID') throw new HttpError(404, 'Comment not found');
      throw e;
    }
    const [fresh, mine] = await Promise.all([repo.getComment(id), repo.viewerReactions(viewer.member.id, [id])]);
    return { reactions: (fresh && fresh.reaction_counts) || {}, viewerReactions: [...(mine.get(id) || [])] };
  }

  async function report(viewer, id, body) {
    if (!viewer.member) throw new HttpError(401, 'Sign in with GitHub to report a comment.');
    if (!UUID_RE.test(String(id))) throw new HttpError(404, 'Comment not found');
    const reason = String(body.reason || '');
    if (!REPORT_REASONS.includes(reason)) throw bad('Choose a reason for the report.');
    const note = cleanText(body.note).slice(0, 500) || null;
    const wait = limiter.take([{ key: `rep:${viewer.member.id}`, limit: 10, windowMs: 3600e3 }]);
    if (wait) throw new HttpError(429, 'You have sent several reports recently. Try again later.', { retryAfter: wait });
    const row = await repo.getComment(id);
    if (!row || row.status !== 'approved') throw new HttpError(404, 'Comment not found');
    if (isMine(row, viewer)) throw bad('You cannot report your own comment.');
    const result = await repo.addReport({ comment_id: id, reporter_id: viewer.member.id, reason, note });
    return { reported: true, already: result === 'exists' };
  }

  /** Lets a guest see the moderation state of comments they submitted (proved by signed receipts). */
  async function receipts(list) {
    const ids = (Array.isArray(list) ? list : []).slice(0, 30).map((r) => signer.verify(r, 'receipt')).filter(Boolean).map((p) => p.c).filter((id) => UUID_RE.test(String(id)));
    if (!ids.length) return { comments: [] };
    const rows = await repo.getCommentsByIds(ids);
    return {
      comments: rows.map((r) => ({
        id: r.id,
        postId: r.post_id,
        threadId: r.parent_id || null,
        status: r.status === 'deleted' || r.status === 'rejected' ? 'removed' : r.status,
        createdAt: r.created_at,
        html: r.status === 'pending' ? renderComment(r.content, `${r.id}:${r.updated_at}`) : '',
        author: authorOf(r),
      })),
    };
  }

  /* ---------------- administration ---------------- */
  const QUEUES = ['pending', 'approved', 'reported', 'rejected', 'deleted'];

  async function adminList({ queue, postId, cursor }) {
    const q = QUEUES.includes(queue) ? queue : 'pending';
    if (postId && !POST_ID_RE.test(postId)) throw bad('Invalid post');
    const before = decodeCursor(cursor);
    const rows = await repo.adminList({ queue: q, postId: postId || null, before, limit: 26 });
    const page = rows.slice(0, 25);
    const contextIds = [...new Set(page.flatMap((r) => [r.reply_to_id, r.parent_id]).filter(Boolean))];
    const [ctxRows, reports, summaries] = await Promise.all([
      repo.getCommentsByIds(contextIds),
      repo.reportsFor(page.filter((r) => r.open_reports > 0).map((r) => r.id)),
      store.summaries().catch(() => []),
    ]);
    const ctx = new Map(ctxRows.map((r) => [r.id, r]));
    const titles = new Map(summaries.map((p) => [p.id, p.title]));
    const memberIds = [...new Set(page.map((r) => r.user_id).filter(Boolean))];
    const members = new Map((await Promise.all(memberIds.map((id) => repo.getMember(id)))).filter(Boolean).map((m) => [m.id, m]));
    const items = page.map((r) => {
      const target = ctx.get(r.reply_to_id || r.parent_id);
      const m = r.user_id ? members.get(r.user_id) : null;
      return {
        id: r.id,
        postId: r.post_id,
        postTitle: titles.get(r.post_id) || r.post_id,
        threadId: r.parent_id || null,
        status: r.status,
        pinned: Boolean(r.pinned),
        author: { ...authorOf(r), email: r.guest_email || (m && m.email) || null, userId: r.user_id || null, trusted: Boolean(m && m.trusted), banned: Boolean(m && m.banned) },
        html: renderComment(r.content, `${r.id}:${r.updated_at}`),
        pendingHtml: r.pending_content != null ? renderComment(r.pending_content, `${r.id}:${r.updated_at}:p`) : null,
        createdAt: r.created_at,
        editedAt: r.edited_at,
        deletedBy: r.deleted_by,
        replyCount: r.reply_count,
        reactions: r.reaction_counts || {},
        reports: reports.filter((x) => x.comment_id === r.id).map((x) => ({ reason: x.reason, note: x.note, createdAt: x.created_at })),
        context: target ? { id: target.id, author: target.author_name, excerpt: cleanText(target.content).slice(0, 160), status: target.status } : null,
      };
    });
    return { queue: q, items, next: rows.length > 25 ? encodeCursor(page[page.length - 1]) : null };
  }

  async function adminCounts(postId) { return repo.adminCounts({ postId: postId || null }); }

  async function moderate(id, action) {
    if (!UUID_RE.test(String(id))) throw new HttpError(404, 'Comment not found');
    const row = await repo.getComment(id);
    if (!row) throw new HttpError(404, 'Comment not found');
    const now = new Date().toISOString();
    let patch = null;
    switch (action) {
      case 'approve':
        if (row.status === 'deleted') throw new HttpError(409, 'Restore the comment instead.');
        patch = { status: 'approved', moderated_at: now };
        if (row.pending_content != null) Object.assign(patch, { content: row.pending_content, pending_content: null, edited_at: now });
        break;
      case 'reject-edit':
        if (row.pending_content == null) throw new HttpError(409, 'There is no pending edit.');
        patch = { pending_content: null, moderated_at: now };
        break;
      case 'reject':
        patch = { status: 'rejected', pending_content: null, pinned: false, deleted_at: null, deleted_by: null, moderated_at: now };
        break;
      case 'delete':
        patch = { status: 'deleted', deleted_at: row.deleted_at || now, deleted_by: row.deleted_by || 'admin', pinned: false, pending_content: null, moderated_at: now };
        break;
      case 'restore':
        if (row.status !== 'deleted' && row.status !== 'rejected') throw new HttpError(409, 'Only removed comments can be restored.');
        patch = { status: 'approved', deleted_at: null, deleted_by: null, moderated_at: now };
        break;
      case 'pin':
      case 'unpin':
        if (row.parent_id) throw bad('Only top-level comments can be pinned.');
        if (action === 'pin' && row.status !== 'approved') throw bad('Approve the comment before pinning it.');
        patch = { pinned: action === 'pin' };
        break;
      case 'dismiss-reports':
        await repo.resolveReports(id);
        return { comment: await repo.getComment(id) };
      default:
        throw bad('Unknown action');
    }
    const saved = await repo.updateComment(id, patch);
    if (!saved) throw new HttpError(409, 'The comment changed. Reload and try again.');
    if (action === 'reject' || action === 'delete') await repo.resolveReports(id).catch(() => {});
    invalidateCounts();
    return { comment: { id: saved.id, status: saved.status, pinned: saved.pinned } };
  }

  async function bulk(ids, action) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw bad('Select between 1 and 100 comments.');
    if (!['approve', 'reject', 'delete', 'restore'].includes(action)) throw bad('Unknown action');
    const results = [];
    for (const id of ids) {
      try { await moderate(id, action); results.push({ id, ok: true }); } catch (e) { results.push({ id, ok: false, error: e.message }); }
    }
    return { results };
  }

  async function purge(id) {
    if (!UUID_RE.test(String(id))) throw new HttpError(404, 'Comment not found');
    const row = await repo.getComment(id);
    if (!row) throw new HttpError(404, 'Comment not found');
    if (row.status !== 'deleted' && row.status !== 'rejected') throw new HttpError(409, 'Delete or reject the comment before removing it permanently.');
    await repo.deleteComment(id);
    invalidateCounts();
    return { purged: true, repliesRemoved: row.parent_id ? 0 : row.reply_count };
  }

  async function setMember(id, patch) {
    if (!UUID_RE.test(String(id))) throw new HttpError(404, 'Member not found');
    const update = {};
    if ('trusted' in patch) update.trusted = patch.trusted === true;
    if ('banned' in patch) update.banned = patch.banned === true;
    if (!Object.keys(update).length) throw bad('Nothing to change');
    const m = await repo.updateMember(id, update);
    if (!m) throw new HttpError(404, 'Member not found');
    return { member: { id: m.id, login: m.github_login, trusted: m.trusted, banned: m.banned } };
  }

  async function setPostMode(postId, mode) {
    if (!MODES.includes(mode)) throw bad('Mode must be open, closed or hidden.');
    const post = await store.get(postId);
    if (!post) throw new HttpError(404, 'Post not found');
    await store.update({ ...post, discussion: mode });
    return { postId, mode };
  }

  return {
    settings, updateSettings, countsByPost, list, create, edit, removeOwn, react, report, receipts,
    adminList, adminCounts, moderate, bulk, purge, setMember, setPostMode, REACTIONS,
  };
}

module.exports = { createService, HttpError, cleanText, LIMITS, REACTIONS };
