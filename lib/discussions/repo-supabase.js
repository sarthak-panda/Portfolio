'use strict';
/**
 * Discussions storage on Supabase Postgres, via PostgREST over plain fetch()
 * (same approach as lib/store.js: no npm dependencies, service-role key only on
 * the server). Integrity rules also live in the database (constraints + triggers
 * in supabase/migrations), so this layer cannot be used to corrupt a thread.
 */

const PUBLIC_COLS = 'id,post_id,parent_id,reply_to_id,author_kind,user_id,author_name,author_login,author_avatar,content,pending_content,status,pinned,reply_count,reaction_counts,open_reports,created_at,updated_at,edited_at,deleted_at,deleted_by';

class DbError extends Error {
  constructor(status, body) {
    super(`HTTP ${status}${body && body.message ? `: ${body.message}` : ''}`);
    this.status = status;
    this.pgCode = body && body.code;
    this.permanent = status < 500 && status !== 429;
  }
}

function supabaseRepo({ url, key }) {
  const base = `${url.replace(/\/+$/, '')}/rest/v1`;
  const headers = (extra = {}) => ({ apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), Accept: 'application/json', ...extra });
  const enc = encodeURIComponent;
  const lit = (v) => `"${String(v).replace(/["\\]/g, '')}"`; // quoted literal inside PostgREST logic trees
  const inList = (vals) => `(${vals.map(lit).join(',')})`;

  async function call(method, pathAndQuery, { body, prefer, retries = method === 'GET' || method === 'HEAD' ? 2 : 0, raw = false } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const res = await fetch(`${base}/${pathAndQuery}`, {
          method,
          headers: headers({ ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(prefer ? { Prefer: prefer } : {}) }),
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(8000),
        });
        if (raw && res.ok) return res;
        const text = await res.text();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = null; }
        if (!res.ok) throw new DbError(res.status, data);
        return data;
      } catch (e) {
        lastErr = e;
        if (e.permanent) break;
        if (attempt < retries) await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  const one = (rows) => (Array.isArray(rows) && rows.length ? rows[0] : null);

  async function count(query) {
    const res = await call('HEAD', `comments?${query}`, { prefer: 'count=exact', raw: true });
    const range = res.headers.get('content-range') || '';
    const n = Number(range.split('/')[1]);
    return Number.isFinite(n) ? n : 0;
  }

  const visibility = (viewerId, includePending) => `or(status.eq.approved,and(status.in.(deleted,rejected),reply_count.gt.0)${includePending ? ',status.eq.pending' : viewerId ? `,and(user_id.eq.${lit(viewerId)},status.eq.pending)` : ''})`;

  const QUEUES = {
    pending: 'or(status.eq.pending,and(status.eq.approved,pending_content.not.is.null))',
    approved: 'status.eq.approved',
    reported: 'and(open_reports.gt.0,status.neq.deleted)',
    rejected: 'status.eq.rejected',
    deleted: 'status.eq.deleted',
  };

  return {
    name: 'supabase',

    async init() { await call('GET', 'discussion_settings?select=key&limit=1'); },
    async ping() { await call('GET', 'comments?select=id&limit=1', { retries: 0 }); return true; },

    /* ---------------- settings ---------------- */
    async getSettings() {
      const rows = await call('GET', 'discussion_settings?select=key,value');
      return Object.fromEntries((rows || []).map((r) => [r.key, r.value]));
    },
    async setSetting(k, value) {
      await call('POST', 'discussion_settings?on_conflict=key', { body: { key: k, value, updated_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=minimal' });
    },

    /* ---------------- members ---------------- */
    async upsertMember(m) {
      return one(await call('POST', 'comment_users?on_conflict=id', { body: m, prefer: 'resolution=merge-duplicates,return=representation' }));
    },
    async getMember(id) { return one(await call('GET', `comment_users?id=eq.${enc(id)}&select=*&limit=1`)); },
    async findMemberByLogin(login) {
      if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) return null;
      return one(await call('GET', `comment_users?github_login=ilike.${enc(login.replace(/[%_]/g, ''))}&select=id,github_login&limit=1`));
    },
    async updateMember(id, patch) { return one(await call('PATCH', `comment_users?id=eq.${enc(id)}`, { body: patch, prefer: 'return=representation' })); },

    /* ---------------- comments ---------------- */
    async insertComment(row) {
      try {
        return one(await call('POST', 'comments', { body: row, prefer: 'return=representation' }));
      } catch (e) {
        if (e.pgCode === '23505') { const err = new Error('duplicate'); err.code = 'DUPLICATE'; throw err; }
        if (e.pgCode === '23514' || e.pgCode === '23503' || e.pgCode === '22001' || e.pgCode === 'P0001') { const err = new Error(e.message); err.code = 'INVALID'; throw err; }
        throw e;
      }
    },
    async getComment(id) { return one(await call('GET', `comments?id=eq.${enc(id)}&select=*&limit=1`)); },
    async getCommentsByIds(ids) {
      if (!ids.length) return [];
      return call('GET', `comments?id=in.${enc(inList(ids))}&select=*`);
    },
    async getByClientToken(token) { return one(await call('GET', `comments?client_token=eq.${enc(token)}&select=*&limit=1`)); },
    async updateComment(id, patch, { ifUpdatedAt } = {}) {
      const guard = ifUpdatedAt ? `&updated_at=eq.${enc(ifUpdatedAt)}` : '';
      return one(await call('PATCH', `comments?id=eq.${enc(id)}${guard}`, { body: patch, prefer: 'return=representation' }));
    },
    async deleteComment(id) {
      const rows = await call('DELETE', `comments?id=eq.${enc(id)}`, { prefer: 'return=representation' });
      return Boolean(rows && rows.length);
    },

    async listThreads({ postId, viewerId, includePending = false, sort = 'oldest', after = null, limit = 10, pinned = false }) {
      const dir = sort === 'newest' ? 'desc' : 'asc';
      const cmp = sort === 'newest' ? 'lt' : 'gt';
      const conds = [visibility(viewerId, includePending)];
      if (after) conds.push(`or(created_at.${cmp}.${lit(after[0])},and(created_at.eq.${lit(after[0])},id.${cmp}.${lit(after[1])}))`);
      const q = [
        `post_id=eq.${enc(postId)}`, 'parent_id=is.null', `pinned=is.${pinned ? 'true' : 'false'}`,
        `and=${enc(`(${conds.join(',')})`)}`, `select=${PUBLIC_COLS}`, `order=created_at.${dir},id.${dir}`, `limit=${limit}`,
      ];
      return call('GET', `comments?${q.join('&')}`);
    },
    async listReplies({ rootIds, viewerId, includePending = false, limit = 1000 }) {
      if (!rootIds.length) return [];
      const vis = `or(status.eq.approved${includePending ? ',status.eq.pending' : viewerId ? `,and(user_id.eq.${lit(viewerId)},status.eq.pending)` : ''})`;
      return call('GET', `comments?parent_id=in.${enc(inList(rootIds))}&and=${enc(`(${vis})`)}&select=${PUBLIC_COLS}&order=created_at.asc,id.asc&limit=${limit}`);
    },
    async countApproved(postId) {
      const row = one(await call('GET', `post_comment_counts?post_id=eq.${enc(postId)}&select=comments`));
      return row ? row.comments : 0;
    },
    async countsByPost() {
      const rows = await call('GET', 'post_comment_counts?select=post_id,comments');
      return new Map((rows || []).map((r) => [r.post_id, r.comments]));
    },
    async recentByAuthor({ userId, guestEmail, since }) {
      const who = userId ? `user_id=eq.${enc(userId)}` : `guest_email=eq.${enc(guestEmail)}`;
      return call('GET', `comments?${who}&created_at=gt.${enc(since)}&select=id,content,created_at&order=created_at.desc&limit=20`);
    },
    async adminList({ queue, postId, before = null, limit = 25 }) {
      const conds = [QUEUES[queue] || QUEUES.pending];
      if (before) conds.push(`or(created_at.lt.${lit(before[0])},and(created_at.eq.${lit(before[0])},id.lt.${lit(before[1])}))`);
      const q = [`and=${enc(`(${conds.join(',')})`)}`, 'select=*', 'order=created_at.desc,id.desc', `limit=${limit}`];
      if (postId) q.unshift(`post_id=eq.${enc(postId)}`);
      return call('GET', `comments?${q.join('&')}`);
    },
    async adminCounts({ postId } = {}) {
      const scope = postId ? `post_id=eq.${enc(postId)}&` : '';
      const entries = await Promise.all(Object.entries(QUEUES).map(async ([k, cond]) => [k, await count(`${scope}and=${enc(`(${cond})`)}&select=id`)]));
      return Object.fromEntries(entries);
    },

    /* ---------------- reactions ---------------- */
    async addReaction(commentId, userId, reaction) {
      try {
        await call('POST', 'comment_reactions?on_conflict=comment_id,user_id,reaction', { body: { comment_id: commentId, user_id: userId, reaction }, prefer: 'resolution=ignore-duplicates,return=minimal' });
      } catch (e) {
        if (e.pgCode === '23514' || e.pgCode === '23503') { const err = new Error('not allowed'); err.code = 'INVALID'; throw err; }
        throw e;
      }
    },
    async removeReaction(commentId, userId, reaction) {
      await call('DELETE', `comment_reactions?comment_id=eq.${enc(commentId)}&user_id=eq.${enc(userId)}&reaction=eq.${enc(reaction)}`, { prefer: 'return=minimal' });
    },
    async viewerReactions(userId, commentIds) {
      const out = new Map();
      if (!userId || !commentIds.length) return out;
      const rows = await call('GET', `comment_reactions?user_id=eq.${enc(userId)}&comment_id=in.${enc(inList(commentIds))}&select=comment_id,reaction`);
      for (const r of rows || []) {
        if (!out.has(r.comment_id)) out.set(r.comment_id, new Set());
        out.get(r.comment_id).add(r.reaction);
      }
      return out;
    },

    /* ---------------- reports ---------------- */
    async addReport(report) {
      const rows = await call('POST', 'comment_reports?on_conflict=comment_id,reporter_id', { body: report, prefer: 'resolution=ignore-duplicates,return=representation' });
      return rows && rows.length ? 'created' : 'exists';
    },
    async resolveReports(commentId) {
      await call('PATCH', `comment_reports?comment_id=eq.${enc(commentId)}&resolved_at=is.null`, { body: { resolved_at: new Date().toISOString() }, prefer: 'return=minimal' });
    },
    async reportsFor(commentIds) {
      if (!commentIds.length) return [];
      return call('GET', `comment_reports?comment_id=in.${enc(inList(commentIds))}&resolved_at=is.null&select=comment_id,reason,note,created_at&order=created_at.asc`);
    },

    async onPostDeleted() { /* ON DELETE CASCADE in the database */ },
  };
}

module.exports = { supabaseRepo, PUBLIC_COLS };
