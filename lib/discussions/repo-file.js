'use strict';
/**
 * Discussions storage in a JSON file under DATA_DIR, for local development and
 * the test suite (the blog's own `file` backend works the same way). It mirrors
 * the Supabase schema row-for-row and emulates its triggers (reply counts,
 * reaction counts, report counts, cascades), so the service layer above behaves
 * identically on either backend.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_SETTINGS = { enabled: true, guest_mode: true, auto_approve_trusted: false };
const QUEUES = {
  pending: (c) => c.status === 'pending' || (c.status === 'approved' && c.pending_content != null),
  approved: (c) => c.status === 'approved',
  reported: (c) => c.open_reports > 0 && c.status !== 'deleted',
  rejected: (c) => c.status === 'rejected',
  deleted: (c) => c.status === 'deleted',
};

function fileRepo({ dataDir }) {
  const file = path.join(dataDir, 'discussions.json');
  let db = null;
  let queue = Promise.resolve();
  let lastTs = 0;

  const now = () => {
    // strictly increasing timestamps, like clock_timestamp() across requests
    let t = Date.now();
    if (t <= lastTs) t = lastTs + 1;
    lastTs = t;
    return new Date(t).toISOString();
  };
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));

  function load() {
    if (db) return db;
    fs.mkdirSync(dataDir, { recursive: true });
    try { db = JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { db = {}; }
    db.members = db.members || [];
    db.comments = db.comments || [];
    db.reactions = db.reactions || [];
    db.reports = db.reports || [];
    db.settings = { ...DEFAULT_SETTINGS, ...(db.settings || {}) };
    return db;
  }
  function persist() {
    const snapshot = JSON.stringify(db, null, 1);
    queue = queue.then(() => {
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, snapshot, 'utf-8');
      fs.renameSync(tmp, file);
    });
    return queue;
  }

  const byId = (id) => load().comments.find((c) => c.id === id) || null;
  const cmp = (a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const publicView = (c) => { const { guest_email, client_token, moderated_at, ...rest } = c; return clone(rest); }; // eslint-disable-line no-unused-vars

  function recountReplies(rootId) {
    const root = byId(rootId);
    if (root) root.reply_count = db.comments.filter((r) => r.parent_id === rootId && r.status === 'approved').length;
  }
  function recountReactions(cid) {
    const c = byId(cid);
    if (!c) return;
    const counts = {};
    for (const r of db.reactions) if (r.comment_id === cid) counts[r.reaction] = (counts[r.reaction] || 0) + 1;
    c.reaction_counts = counts;
  }
  function recountReports(cid) {
    const c = byId(cid);
    if (c) c.open_reports = db.reports.filter((r) => r.comment_id === cid && !r.resolved_at).length;
  }
  function removeCascade(id) {
    const ids = new Set([id, ...db.comments.filter((c) => c.parent_id === id).map((c) => c.id)]);
    const gone = db.comments.filter((c) => ids.has(c.id));
    db.comments = db.comments.filter((c) => !ids.has(c.id));
    for (const c of db.comments) if (ids.has(c.reply_to_id)) c.reply_to_id = null;
    db.reactions = db.reactions.filter((r) => !ids.has(r.comment_id));
    db.reports = db.reports.filter((r) => !ids.has(r.comment_id));
    for (const c of gone) if (c.parent_id && !ids.has(c.parent_id)) recountReplies(c.parent_id);
    return gone.length;
  }

  return {
    name: 'file',
    async init() { load(); },
    async ping() { load(); return true; },

    async getSettings() { return { ...load().settings }; },
    async setSetting(k, v) { load().settings[k] = v; await persist(); },

    async upsertMember(m) {
      load();
      let row = db.members.find((x) => x.id === m.id);
      if (row) Object.assign(row, m);
      else { row = { trusted: false, banned: false, session_version: 1, created_at: now(), ...m }; db.members.push(row); }
      await persist();
      return clone(row);
    },
    async getMember(id) { return clone(load().members.find((x) => x.id === id) || null); },
    async findMemberByLogin(login) {
      const l = String(login).toLowerCase();
      const m = load().members.find((x) => x.github_login.toLowerCase() === l);
      return m ? { id: m.id, github_login: m.github_login } : null;
    },
    async updateMember(id, patch) {
      const row = load().members.find((x) => x.id === id);
      if (!row) return null;
      Object.assign(row, patch);
      await persist();
      return clone(row);
    },

    async insertComment(input) {
      load();
      if (input.client_token && db.comments.some((c) => c.client_token === input.client_token)) {
        const err = new Error('duplicate'); err.code = 'DUPLICATE'; throw err;
      }
      const t = now();
      const row = {
        id: crypto.randomUUID(), parent_id: null, reply_to_id: null, user_id: null, author_login: null, author_avatar: null,
        guest_email: null, pending_content: null, status: 'pending', pinned: false, client_token: null, edited_at: null,
        deleted_at: null, deleted_by: null, moderated_at: null,
        ...input,
        reply_count: 0, reaction_counts: {}, open_reports: 0, created_at: t, updated_at: t,
      };
      db.comments.push(row);
      if (row.parent_id) recountReplies(row.parent_id);
      await persist();
      return clone(row);
    },
    async getComment(id) { return clone(byId(id)); },
    async getCommentsByIds(ids) { const set = new Set(ids); return clone(load().comments.filter((c) => set.has(c.id))); },
    async getByClientToken(token) { return clone(load().comments.find((c) => c.client_token === token) || null); },
    async updateComment(id, patch, { ifUpdatedAt } = {}) {
      const c = byId(id);
      if (!c || (ifUpdatedAt && c.updated_at !== ifUpdatedAt)) return null;
      const touches = ['content', 'pending_content', 'status', 'pinned'].some((k) => k in patch && patch[k] !== c[k]);
      const statusChanged = 'status' in patch && patch.status !== c.status;
      Object.assign(c, patch);
      if (touches) c.updated_at = now();
      if (statusChanged && c.parent_id) recountReplies(c.parent_id);
      await persist();
      return clone(c);
    },
    async deleteComment(id) {
      if (!byId(id)) return false;
      removeCascade(id);
      await persist();
      return true;
    },

    async listThreads({ postId, viewerId, includePending = false, sort = 'oldest', after = null, limit = 10, pinned = false }) {
      const visible = (c) => c.status === 'approved' || (['deleted', 'rejected'].includes(c.status) && c.reply_count > 0) || (c.status === 'pending' && (includePending || (viewerId && c.user_id === viewerId)));
      let rows = load().comments.filter((c) => c.post_id === postId && !c.parent_id && Boolean(c.pinned) === pinned && visible(c)).sort(cmp);
      if (sort === 'newest') rows.reverse();
      if (after) {
        const key = { created_at: after[0], id: after[1] };
        rows = rows.filter((c) => (sort === 'newest' ? cmp(c, key) < 0 : cmp(c, key) > 0));
      }
      return rows.slice(0, limit).map(publicView);
    },
    async listReplies({ rootIds, viewerId, includePending = false, limit = 1000 }) {
      const set = new Set(rootIds);
      return load().comments
        .filter((c) => set.has(c.parent_id) && (c.status === 'approved' || (c.status === 'pending' && (includePending || (viewerId && c.user_id === viewerId)))))
        .sort(cmp).slice(0, limit).map(publicView);
    },
    async countApproved(postId) { return load().comments.filter((c) => c.post_id === postId && c.status === 'approved').length; },
    async countsByPost() {
      const out = new Map();
      for (const c of load().comments) if (c.status === 'approved') out.set(c.post_id, (out.get(c.post_id) || 0) + 1);
      return out;
    },
    async recentByAuthor({ userId, guestEmail, since }) {
      return clone(load().comments.filter((c) => (userId ? c.user_id === userId : c.guest_email === guestEmail) && c.created_at > since)
        .sort((a, b) => cmp(b, a)).slice(0, 20));
    },
    async adminList({ queue: q, postId, before = null, limit = 25 }) {
      const test = QUEUES[q] || QUEUES.pending;
      let rows = load().comments.filter((c) => test(c) && (!postId || c.post_id === postId)).sort((a, b) => cmp(b, a));
      if (before) { const key = { created_at: before[0], id: before[1] }; rows = rows.filter((c) => cmp(c, key) < 0); }
      return clone(rows.slice(0, limit));
    },
    async adminCounts({ postId } = {}) {
      const rows = load().comments.filter((c) => !postId || c.post_id === postId);
      return Object.fromEntries(Object.entries(QUEUES).map(([k, test]) => [k, rows.filter(test).length]));
    },

    async addReaction(commentId, userId, reaction) {
      load();
      const c = byId(commentId);
      if (!c || c.status !== 'approved') { const err = new Error('not allowed'); err.code = 'INVALID'; throw err; }
      if (!db.reactions.some((r) => r.comment_id === commentId && r.user_id === userId && r.reaction === reaction)) {
        db.reactions.push({ comment_id: commentId, user_id: userId, reaction, created_at: now() });
        recountReactions(commentId);
        await persist();
      }
    },
    async removeReaction(commentId, userId, reaction) {
      load();
      const before = db.reactions.length;
      db.reactions = db.reactions.filter((r) => !(r.comment_id === commentId && r.user_id === userId && r.reaction === reaction));
      if (db.reactions.length !== before) { recountReactions(commentId); await persist(); }
    },
    async viewerReactions(userId, commentIds) {
      const out = new Map();
      if (!userId) return out;
      const set = new Set(commentIds);
      for (const r of load().reactions) {
        if (r.user_id !== userId || !set.has(r.comment_id)) continue;
        if (!out.has(r.comment_id)) out.set(r.comment_id, new Set());
        out.get(r.comment_id).add(r.reaction);
      }
      return out;
    },

    async addReport(report) {
      load();
      if (db.reports.some((r) => r.comment_id === report.comment_id && r.reporter_id === report.reporter_id)) return 'exists';
      db.reports.push({ ...report, created_at: now(), resolved_at: null });
      recountReports(report.comment_id);
      await persist();
      return 'created';
    },
    async resolveReports(commentId) {
      const t = now();
      for (const r of load().reports) if (r.comment_id === commentId && !r.resolved_at) r.resolved_at = t;
      recountReports(commentId);
      await persist();
    },
    async reportsFor(commentIds) {
      const set = new Set(commentIds);
      return clone(load().reports.filter((r) => set.has(r.comment_id) && !r.resolved_at));
    },

    async onPostDeleted(postId) {
      load();
      const roots = db.comments.filter((c) => c.post_id === postId && !c.parent_id).map((c) => c.id);
      for (const id of roots) removeCascade(id);
      db.comments = db.comments.filter((c) => c.post_id !== postId);
      await persist();
    },
  };
}

module.exports = { fileRepo };
