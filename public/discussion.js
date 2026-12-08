/* ==========================================================================
   Discussion: threaded comments, reactions, GitHub sign-in, guest comments.
   Mounted by blog.js under an article. Everything here is presentation: the
   server decides identity, visibility and permissions, and renders comment
   Markdown itself. A failure in this file never affects the article.
   ========================================================================== */
(function () {
  'use strict';
  const SPM = window.SPMarkdown;
  const esc = SPM.escapeHtml;

  const REACT = {
    '+1': ['\u{1F44D}', 'Helpful'],
    heart: ['❤️', 'Interesting'],
    rocket: ['\u{1F680}', 'Great idea'],
    eyes: ['\u{1F440}', 'Interesting observation'],
    tada: ['\u{1F389}', 'Celebration'],
  };
  const ORDER = Object.keys(REACT);
  const svg = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${d}</svg>`;
  const I = {
    gh: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.18 1.18a11.05 11.05 0 0 1 5.79 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.77.11 3.06.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.4-5.26 5.68.42.36.79 1.07.79 2.16 0 1.56-.01 2.82-.01 3.2 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"/></svg>',
    smile: svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>'),
    reply: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 5 5v6"/>'),
    more: svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
    pin: svg('<path d="M12 17v5M9 3h6l-1 6 4 4H6l4-4z"/>'),
    corner: svg('<path d="M4 4v7a4 4 0 0 0 4 4h12"/><path d="m15 10 5 5-5 5"/>'),
    ok: svg('<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),
    warn: svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>'),
    bold: '<b>B</b>', italic: '<i>I</i>',
    code: svg('<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>'),
    block: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m9 10-2 2 2 2M15 10l2 2-2 2"/>'),
    link: svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
    list: svg('<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>'),
    quote: svg('<path d="M7 7h4v4c0 3-2 5-4 6M14 7h4v4c0 3-2 5-4 6"/>'),
    comment: svg('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>'),
  };

  /* ---------------- small helpers ---------------- */
  class ApiError extends Error {}
  async function api(method, url, body, { admin = false } = {}) {
    const headers = { Accept: 'application/json', 'X-Requested-With': admin ? 'sp-admin' : 'sp-discuss' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    } catch {
      const e = new ApiError('You appear to be offline. Check your connection and try again.'); e.status = 0; throw e;
    }
    let data = null;
    try { data = await res.json(); } catch { /* not json */ }
    if (!res.ok) {
      const e = new ApiError((data && data.error) || `Something went wrong (${res.status}).`);
      e.status = res.status; e.data = data || {};
      throw e;
    }
    return data;
  }

  const fmtFull = (iso) => new Date(iso).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  function rel(iso) {
    const d = new Date(iso);
    const s = (Date.now() - d.getTime()) / 1000;
    if (Number.isNaN(s)) return '';
    if (s < 45) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    if (s < 86400 * 7) { const n = Math.round(s / 86400); return `${n} day${n === 1 ? '' : 's'} ago`; }
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  const timeHtml = (iso) => `<time datetime="${esc(iso)}" title="${esc(fmtFull(iso))}" data-rel>${esc(rel(iso))}</time>`;
  const hue = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
  const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const token = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
  const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  };

  function avatarHtml(a, removed) {
    if (removed || !a) return '<span class="av mono" aria-hidden="true">&middot;</span>';
    if (a.avatar) {
      const src = /^https:\/\/avatars\.githubusercontent\.com\//.test(a.avatar) ? `${a.avatar}${a.avatar.includes('?') ? '&' : '?'}s=80` : a.avatar;
      return `<img class="av" src="${esc(src)}" alt="" width="36" height="36" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`;
    }
    return `<span class="av mono" style="--h:${hue(a.name)}" aria-hidden="true">${esc(initials(a.name))}</span>`;
  }

  /** Copy buttons on code blocks (articles and comments). */
  function enhanceCode(root) {
    root.querySelectorAll('pre').forEach((pre) => {
      if (pre.querySelector(':scope > .copy-code') || !pre.querySelector('code')) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'copy-code';
      b.textContent = 'Copy';
      b.setAttribute('aria-label', 'Copy code');
      b.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(pre.querySelector('code').textContent); b.textContent = 'Copied'; } catch { b.textContent = 'Press Ctrl+C'; }
        setTimeout(() => { b.textContent = 'Copy'; }, 1600);
      });
      pre.appendChild(b);
    });
  }

  /* ---------------- popovers + dialogs (one at a time) ---------------- */
  let openPop = null;
  function closePop(focusBack = true) {
    if (!openPop) return;
    const { el, anchor } = openPop;
    openPop = null;
    el.remove();
    anchor.setAttribute('aria-expanded', 'false');
    if (focusBack) anchor.focus();
  }
  function showPop(anchor, el) {
    closePop(false);
    document.body.appendChild(el);
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const left = Math.max(8, Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - w - 8));
    const below = r.bottom + el.offsetHeight + 8 < window.innerHeight;
    el.style.left = `${left}px`;
    el.style.top = `${window.scrollY + (below ? r.bottom + 6 : r.top - el.offsetHeight - 6)}px`;
    anchor.setAttribute('aria-expanded', 'true');
    openPop = { el, anchor };
    const items = [...el.querySelectorAll('button, a')];
    if (items[0]) items[0].focus();
    el.addEventListener('keydown', (e) => {
      const i = items.indexOf(document.activeElement);
      const horiz = el.classList.contains('emoji');
      if (e.key === 'Escape') { e.preventDefault(); closePop(); }
      else if (e.key === (horiz ? 'ArrowRight' : 'ArrowDown')) { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === (horiz ? 'ArrowLeft' : 'ArrowUp')) { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Tab') closePop(false);
    });
  }
  document.addEventListener('pointerdown', (e) => { if (openPop && !openPop.el.contains(e.target) && !openPop.anchor.contains(e.target)) closePop(false); });
  window.addEventListener('resize', () => closePop(false));

  function dialog(html, onReady) {
    return new Promise((resolve) => {
      const d = document.createElement('dialog');
      d.className = 'dlg';
      d.innerHTML = html;
      document.body.appendChild(d);
      d.addEventListener('close', () => { resolve(d.returnValue === 'ok' ? d : null); setTimeout(() => d.remove(), 0); });
      d.addEventListener('click', (e) => { const b = e.target.closest('button[value]'); if (b) { e.preventDefault(); d.close(b.value); } });
      if (onReady) onReady(d);
      d.showModal();
    });
  }
  const confirmDlg = (title, text, ok) => dialog(`<h3>${esc(title)}</h3><p>${esc(text)}</p><div class="row"><button class="btn-secondary" value="cancel">Cancel</button><button class="btn-danger" value="ok">${esc(ok)}</button></div>`).then(Boolean);

  /* ---------------- Turnstile (only when configured, only for guests) ---------------- */
  let turnstileLoading = null;
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (!turnstileLoading) {
      turnstileLoading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        s.async = true;
        s.onload = () => resolve(window.turnstile);
        s.onerror = reject;
        document.head.appendChild(s);
      });
    }
    return turnstileLoading;
  }

  /* ==========================================================================
     The discussion widget
     ========================================================================== */
  function mount(section, post) {
    const postId = post.id;
    const st = { session: null, threads: [], next: null, total: 0, mode: 'open', enabled: true, sort: 'oldest', loaded: false, loading: false, guest: false, expanded: new Set() };
    const byId = new Map();
    const RECEIPTS = 'sp-discuss-receipts';

    section.innerHTML = `
      <header class="discuss-head">
        <div>
          <div class="blog-eyebrow">Discussion</div>
          <h2 id="discuss-title">Join the conversation</h2>
          <p class="discuss-sub">Questions, corrections and alternative approaches are all welcome.</p>
        </div>
        <div class="discuss-tools">
          <span class="discuss-count" id="d-count" aria-live="polite"></span>
          <div class="seg" role="group" aria-label="Sort comments">
            <button type="button" data-sort="oldest" aria-pressed="true">Oldest</button>
            <button type="button" data-sort="newest" aria-pressed="false">Newest</button>
          </div>
        </div>
      </header>
      <div id="d-notes"></div>
      <div id="d-compose"></div>
      <div id="d-mine" class="mine-list"></div>
      <ol class="threads" id="d-threads" aria-labelledby="discuss-title">${'<li class="skel" aria-hidden="true"><i class="c"></i><div><i class="l1"></i><i class="l2"></i><i class="l3"></i></div></li>'.repeat(2)}</ol>
      <div class="discuss-more"><button type="button" class="btn-secondary" id="d-more" hidden>Load more comments</button></div>
      <div class="sr-only" aria-live="polite" id="d-live"></div>`;
    section.setAttribute('aria-labelledby', 'discuss-title');

    const $ = (sel) => section.querySelector(sel);
    const notes = $('#d-notes');
    const list = $('#d-threads');
    const more = $('#d-more');
    const announce = (msg) => { $('#d-live').textContent = ''; setTimeout(() => { $('#d-live').textContent = msg; }, 30); };

    function note(kind, html, { sticky = false } = {}) {
      const n = document.createElement('div');
      n.className = `dnote ${kind}`;
      n.setAttribute('role', kind === 'err' ? 'alert' : 'status');
      n.innerHTML = `${kind === 'err' ? I.warn : I.ok}<div>${html}</div><button type="button" class="x" aria-label="Dismiss">&times;</button>`;
      n.querySelector('.x').addEventListener('click', () => n.remove());
      notes.appendChild(n);
      if (!sticky) setTimeout(() => n.remove(), 9000);
      return n;
    }

    // notices coming back from the GitHub sign-in round trip
    const flag = new URLSearchParams(location.search).get('discuss');
    if (flag) {
      const msgs = {
        'signed-in': ['ok', 'You are signed in with GitHub.'],
        'signin-cancelled': ['err', 'GitHub sign-in was cancelled.'],
        'signin-failed': ['err', 'GitHub sign-in did not complete. Please try again.'],
        'signin-expired': ['err', 'That sign-in attempt expired. Please try again.'],
        'signin-unavailable': ['err', 'GitHub sign-in is not available right now.'],
      };
      if (msgs[flag]) note(msgs[flag][0], esc(msgs[flag][1]));
      history.replaceState(null, '', location.pathname + location.hash);
    }

    function setCount() {
      $('#d-count').innerHTML = st.loaded ? `<strong>${st.total}</strong> ${st.total === 1 ? 'comment' : 'comments'}` : '';
      const head = document.getElementById('article-comment-count');
      if (head && st.loaded) head.textContent = plural(st.total, 'comment');
    }

    /* ---------------- rendering comments ---------------- */
    const sess = () => st.session || {};
    const canParticipate = () => st.enabled && st.mode === 'open' && sess().available !== false && (sess().admin || (sess().member && !sess().member.banned) || sess().guestMode);

    function reactionsHtml(c) {
      const chips = ORDER.filter((k) => (c.reactions[k] || 0) > 0).map((k) => {
        const on = c.viewerReactions.includes(k);
        const n = c.reactions[k];
        return `<button type="button" class="react" data-act="react" data-r="${k}" aria-pressed="${on}" aria-label="${esc(REACT[k][1])}: ${plural(n, 'reaction')}${on ? ', including yours' : ''}" title="${esc(REACT[k][1])}"><span class="e" aria-hidden="true">${REACT[k][0]}</span>${n}</button>`;
      }).join('');
      return chips;
    }

    function actionsHtml(c) {
      if (c.removed) return '';
      const s = sess();
      const live = c.status === 'approved';
      let h = reactionsHtml(c);
      if (live) h += `<button type="button" class="react-add" data-act="react-pick" aria-haspopup="true" aria-expanded="false" aria-label="Add reaction" title="Add reaction">${I.smile}</button>`;
      if (live && canParticipate()) h += `<button type="button" class="act" data-act="reply">${I.reply}<span>Reply</span></button>`;
      if (s.admin && (c.status === 'pending' || c.editPending)) {
        h += `<span class="spacer"></span><button type="button" class="act" data-act="mod" data-a="approve">${c.status === 'pending' ? 'Approve' : 'Approve edit'}</button>`;
        h += `<button type="button" class="act" data-act="mod" data-a="${c.status === 'pending' ? 'reject' : 'reject-edit'}">${c.status === 'pending' ? 'Reject' : 'Reject edit'}</button>`;
      } else h += '<span class="spacer"></span>';
      h += `<button type="button" class="act" data-act="menu" aria-haspopup="true" aria-expanded="false" aria-label="More actions" title="More">${I.more}</button>`;
      return h;
    }

    function commentHtml(c, reply) {
      const cls = ['cmt'];
      if (reply) cls.push('is-reply');
      if (c.removed) cls.push('is-removed');
      if (c.status === 'pending') cls.push('is-pending');
      const a = c.author;
      let head;
      if (c.removed) {
        head = `<span class="cmt-name" style="font-weight:600;color:var(--text-muted)">Removed</span><span class="dot">&middot;</span><span class="cmt-time">${timeHtml(c.createdAt)}</span>`;
      } else {
        const name = a.profileUrl
          ? `<a class="cmt-name" id="cn-${esc(c.id)}" href="${esc(a.profileUrl)}" target="_blank" rel="noopener noreferrer nofollow">${esc(a.name)}</a>`
          : `<span class="cmt-name" id="cn-${esc(c.id)}">${esc(a.name)}</span>`;
        const login = a.login && a.login.toLowerCase() !== String(a.name).toLowerCase() ? `<span class="cmt-login">@${esc(a.login)}</span>` : '';
        const badges = (a.isAuthor ? '<span class="badge author" title="Author of this blog">Author</span>' : '')
          + (a.kind === 'guest' ? '<span class="badge guest" title="Not signed in">Guest</span>' : '')
          + (c.status === 'pending' ? '<span class="badge pending">Awaiting review</span>' : '');
        const edited = c.editedAt ? `<span class="dot">&middot;</span><span class="cmt-edited" title="Edited ${esc(fmtFull(c.editedAt))}">edited</span>` : '';
        head = `${name}${login}${badges}<span class="dot">&middot;</span><a class="cmt-time" href="#comment-${esc(c.id)}" aria-label="Permalink">${timeHtml(c.createdAt)}</a>${edited}`;
      }
      const target = c.replyTo ? byId.get(c.replyTo.id) : null;
      if (c.replyTo && !c.replyTo.name && target && !target.removed && target.author) c.replyTo.name = target.author.name;
      const replyTo = c.replyTo
        ? `<div class="reply-to">${I.corner}replying to ${c.replyTo.name ? `<a href="#comment-${esc(c.replyTo.id)}" data-act="jump">${esc(c.replyTo.name)}</a>` : `<span>${target && target.removed ? 'a removed comment' : 'an earlier comment'}</span>`}</div>`
        : '';
      const body = c.removed ? '<p>This comment was removed.</p>' : c.html;
      const pendingNote = c.mine && c.editPending ? '<p class="cmt-note">Your edit is awaiting review. Readers see the previous version until then.</p>'
        : c.mine && c.status === 'pending' ? '<p class="cmt-note">Only you can see this until it is approved.</p>' : '';
      return `<article class="${cls.join(' ')}" id="comment-${esc(c.id)}" data-id="${esc(c.id)}"${c.removed ? '' : ` aria-labelledby="cn-${esc(c.id)}"`}>
        ${c.pinned ? `<div class="pinned-label">${I.pin}Pinned by the author</div>` : ''}
        ${avatarHtml(a, c.removed)}
        <div class="cmt-main">
          <div class="cmt-head">${head}</div>
          ${replyTo}
          <div class="cmt-body">${body}</div>
          ${pendingNote}
          <div class="cmt-actions">${actionsHtml(c)}</div>
        </div>
      </article><div class="slot" data-slot="${esc(c.id)}"></div>`;
    }

    const COLLAPSE_AT = 5;
    function threadHtml(t) {
      const n = t.replies.length;
      const collapse = n > COLLAPSE_AT && !st.expanded.has(t.id);
      const replies = t.replies.map((r, i) => `<li data-reply="${esc(r.id)}"${collapse && i >= 2 && i < n - 1 ? ' hidden' : ''}>${commentHtml(r, true)}</li>`).join('');
      const toggle = collapse ? `<li class="replies-toggle"><button type="button" class="act" data-act="expand" data-thread="${esc(t.id)}">Show ${n - 3} more ${n - 3 === 1 ? 'reply' : 'replies'}</button></li>` : '';
      return `<li class="thread" data-thread="${esc(t.id)}">${commentHtml(t, false)}${n ? `<ol class="replies" aria-label="${plural(n, 'reply')}">${insertToggle(replies, toggle)}</ol>` : ''}</li>`;
    }
    // place the "show more" button before the last (visible) reply
    function insertToggle(repliesHtml, toggle) {
      if (!toggle) return repliesHtml;
      const idx = repliesHtml.lastIndexOf('<li data-reply=');
      return repliesHtml.slice(0, idx) + toggle + repliesHtml.slice(idx);
    }

    function index() {
      byId.clear();
      for (const t of st.threads) { byId.set(t.id, t); for (const r of t.replies) byId.set(r.id, r); }
    }

    function paint() {
      index();
      if (!st.threads.length) {
        list.innerHTML = st.mode === 'closed' ? '' : `<li class="discuss-empty"><strong>No comments yet</strong>${canParticipate() ? 'Start the discussion: ask a question or share another approach.' : 'Be the first when the discussion opens.'}</li>`;
      } else {
        list.innerHTML = st.threads.map(threadHtml).join('');
      }
      more.hidden = !st.next;
      setCount();
      enhanceCode(list);
    }

    function repaintComment(c) {
      const el = section.querySelector(`#comment-${CSS.escape(c.id)}`);
      if (!el) return;
      const wrap = document.createElement('div');
      wrap.innerHTML = commentHtml(c, Boolean(c.threadId));
      el.replaceWith(wrap.firstElementChild);
      enhanceCode(section.querySelector(`#comment-${CSS.escape(c.id)}`));
    }
    function repaintActions(c) {
      const el = section.querySelector(`#comment-${CSS.escape(c.id)} .cmt-actions`);
      if (el) el.innerHTML = actionsHtml(c);
    }

    /* ---------------- composer ---------------- */
    function composer({ kind, target, initial = '', onDone, onCancel }) {
      const s = sess();
      const asGuest = !s.member && !s.admin;
      const draftKey = kind === 'edit' ? null : `sp-draft:${postId}:${target ? target.id : 'root'}`;
      const form = document.createElement('form');
      form.className = `composer${kind === 'reply' ? ' is-reply' : ''}${kind === 'edit' ? ' is-edit' : ''}`;
      form.noValidate = true;
      const uid = Math.random().toString(36).slice(2, 8);
      const label = kind === 'reply' && target ? `<div class="composer-label">Replying to <a href="#comment-${esc(target.id)}">${esc(target.author.name)}</a>${target.threadId ? ' in this thread' : ''}</div>`
        : kind === 'edit' ? '<div class="composer-label">Editing your comment</div>' : '';
      form.innerHTML = `${label}
        <div class="composer-bar">
          <div class="ctabs" role="tablist" aria-label="Editor mode">
            <button type="button" role="tab" aria-selected="true" aria-controls="w-${uid}" id="tw-${uid}" data-tab="write">Write</button>
            <button type="button" role="tab" aria-selected="false" aria-controls="p-${uid}" id="tp-${uid}" data-tab="preview">Preview</button>
          </div>
          <div class="ctools" role="toolbar" aria-label="Formatting">
            <button type="button" data-fmt="bold" title="Bold (Ctrl+B)" aria-label="Bold">${I.bold}</button>
            <button type="button" data-fmt="italic" title="Italic (Ctrl+I)" aria-label="Italic">${I.italic}</button>
            <button type="button" data-fmt="code" title="Inline code" aria-label="Inline code">${I.code}</button>
            <button type="button" data-fmt="block" title="Code block" aria-label="Code block">${I.block}</button>
            <button type="button" data-fmt="link" title="Link (Ctrl+K)" aria-label="Link">${I.link}</button>
            <button type="button" data-fmt="list" title="List" aria-label="List">${I.list}</button>
            <button type="button" data-fmt="quote" title="Quote" aria-label="Quote">${I.quote}</button>
          </div>
        </div>
        <div role="tabpanel" id="w-${uid}" aria-labelledby="tw-${uid}">
          <label class="sr-only" for="ta-${uid}">${kind === 'edit' ? 'Edit comment' : kind === 'reply' ? 'Reply' : 'Comment'}</label>
          <textarea id="ta-${uid}" name="content" placeholder="${kind === 'reply' ? 'Write a reply…' : 'Ask a question, challenge an assumption, share a benchmark or a better approach. Markdown and ```code``` supported.'}"></textarea>
        </div>
        <div role="tabpanel" id="p-${uid}" aria-labelledby="tp-${uid}" class="cpreview cmt-body" hidden></div>
        ${asGuest && kind !== 'edit' ? `
        <div class="guest-fields">
          <label>Display name<input name="name" autocomplete="name" maxlength="60" required /></label>
          <label>Email<input name="email" type="email" autocomplete="email" maxlength="200" required /></label>
          <span class="hint">Your email stays private. Guest comments are reviewed before they appear.</span>
        </div>
        <div class="hp" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off" /></label></div>
        ${s.turnstileSiteKey ? '<div class="ts-box"></div>' : ''}` : ''}
        <p class="cerr" role="alert"></p>
        <div class="composer-foot">
          <span class="hint">Markdown, code blocks and LaTeX math supported &middot; <kbd>Ctrl</kbd>+<kbd>Enter</kbd> to post</span>
          <span class="ccount" aria-live="off"></span>
          ${kind !== 'new' || (asGuest && st.guest) ? '<button type="button" class="btn-secondary" data-cancel>Cancel</button>' : ''}
          <button type="submit" class="btn-primary">${kind === 'edit' ? 'Save changes' : kind === 'reply' ? 'Reply' : 'Comment'}</button>
        </div>`;

      const ta = form.querySelector('textarea');
      const pv = form.querySelector('.cpreview');
      const err = form.querySelector('.cerr');
      const count = form.querySelector('.ccount');
      const submit = form.querySelector('[type="submit"]');
      const max = (s.limits && s.limits.content) || 5000;
      ta.maxLength = max + 500; // let people paste a little over and trim, the counter shows it
      let clientToken = token();
      let tsToken = '';
      let busy = false;

      ta.value = initial || (draftKey ? store.get(draftKey, '') : '') || '';
      if (asGuest && kind !== 'edit') {
        const g = store.get('sp-discuss-guest', null);
        if (g) { form.elements.name.value = g.name || ''; form.elements.email.value = g.email || ''; }
      }
      const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight + 2, window.innerHeight * 0.6)}px`; };
      const syncCount = () => {
        const n = ta.value.trim().length;
        count.textContent = `${n.toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`;
        count.className = `ccount${n > max ? ' over' : n > max * 0.9 ? ' near' : ''}`;
        submit.disabled = busy || !n || n > max;
      };
      let draftTimer;
      ta.addEventListener('input', () => {
        grow(); syncCount(); err.textContent = '';
        if (draftKey) { clearTimeout(draftTimer); draftTimer = setTimeout(() => store.set(draftKey, ta.value || null), 300); }
      });
      syncCount();

      // tabs
      form.querySelector('.ctabs').addEventListener('click', (e) => {
        const b = e.target.closest('[data-tab]');
        if (!b) return;
        const preview = b.dataset.tab === 'preview';
        form.querySelectorAll('.ctabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        form.querySelector(`#w-${uid}`).hidden = preview;
        pv.hidden = !preview;
        form.querySelector('.ctools').style.visibility = preview ? 'hidden' : '';
        if (preview) {
          pv.innerHTML = ta.value.trim() ? SPM.render(ta.value, { mode: 'comment' }) : '<p class="empty">Nothing to preview yet.</p>';
          enhanceCode(pv);
        } else ta.focus();
      });
      form.querySelector('.ctabs').addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const tabs = [...form.querySelectorAll('.ctabs button')];
        const next = tabs[(tabs.indexOf(document.activeElement) + 1) % 2];
        next.focus(); next.click();
      });

      // formatting
      function wrap(before, after, ph) {
        const a = ta.selectionStart; const b = ta.selectionEnd;
        const sel = ta.value.slice(a, b) || ph;
        ta.setRangeText(before + sel + after, a, b, 'end');
        ta.setSelectionRange(a + before.length, a + before.length + sel.length);
        ta.focus(); ta.dispatchEvent(new Event('input'));
      }
      function prefix(p) {
        const a = ta.selectionStart; const b = ta.selectionEnd;
        const start = ta.value.lastIndexOf('\n', a - 1) + 1;
        const block = ta.value.slice(start, b) || 'item';
        ta.setRangeText(block.split('\n').map((l) => p + l).join('\n'), start, b, 'end');
        ta.focus(); ta.dispatchEvent(new Event('input'));
      }
      const fmt = {
        bold: () => wrap('**', '**', 'bold'), italic: () => wrap('*', '*', 'italic'), code: () => wrap('`', '`', 'code'),
        block: () => wrap('\n```cpp\n', '\n```\n', '// code'), link: () => wrap('[', '](https://)', 'link text'),
        list: () => prefix('- '), quote: () => prefix('> '),
      };
      form.querySelector('.ctools').addEventListener('click', (e) => { const b = e.target.closest('[data-fmt]'); if (b) fmt[b.dataset.fmt](); });
      ta.addEventListener('keydown', (e) => {
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key === 'Enter') { e.preventDefault(); form.requestSubmit(); }
        else if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); fmt.bold(); }
        else if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); fmt.italic(); }
        else if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); fmt.link(); }
        else if (e.key === 'Escape' && kind !== 'new') { e.preventDefault(); cancel(); }
      });

      async function cancel() {
        if (ta.value.trim() && ta.value !== initial && !(await confirmDlg('Discard this draft?', 'What you wrote will be lost.', 'Discard'))) return;
        if (draftKey) store.set(draftKey, null);
        onCancel();
      }
      const cancelBtn = form.querySelector('[data-cancel]');
      if (cancelBtn) cancelBtn.addEventListener('click', cancel);

      // Turnstile
      const tsBox = form.querySelector('.ts-box');
      if (tsBox) {
        loadTurnstile().then((t) => t.render(tsBox, {
          sitekey: s.turnstileSiteKey, theme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
          callback: (v) => { tsToken = v; }, 'expired-callback': () => { tsToken = ''; },
        })).catch(() => { err.textContent = 'The spam check could not load. Check your connection or sign in with GitHub.'; });
      }

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (busy) return;
        const content = ta.value.trim();
        if (!content || content.length > max) { ta.focus(); return; }
        let body;
        let url;
        let method = 'POST';
        if (kind === 'edit') {
          url = `/api/comments/${encodeURIComponent(target.id)}`;
          method = 'PATCH';
          body = { content, expectedUpdatedAt: target.updatedAt };
        } else {
          url = `/api/blogs/${encodeURIComponent(postId)}/comments`;
          body = { content, clientToken };
          if (target) body.replyTo = target.id;
          if (s.admin) body.asAuthor = true;
          if (asGuest) {
            body.name = form.elements.name.value.trim();
            body.email = form.elements.email.value.trim();
            body.website = form.elements.website.value;
            body.formToken = s.formToken;
            body.turnstileToken = tsToken;
            form.querySelectorAll('.guest-fields input').forEach((i) => i.removeAttribute('aria-invalid'));
            if (!body.name || !body.email) {
              err.textContent = 'Add a display name and email (the email stays private).';
              (body.name ? form.elements.email : form.elements.name).setAttribute('aria-invalid', 'true');
              (body.name ? form.elements.email : form.elements.name).focus();
              return;
            }
          }
        }
        busy = true;
        const label0 = submit.textContent;
        submit.disabled = true;
        submit.innerHTML = `<span class="spin" aria-hidden="true"></span>${kind === 'edit' ? 'Saving' : 'Posting'}…`;
        err.textContent = '';
        try {
          const out = await api(method, url, body, { admin: false });
          if (draftKey) store.set(draftKey, null);
          if (asGuest) store.set('sp-discuss-guest', { name: body.name, email: body.email });
          clientToken = token();
          ta.value = '';
          grow(); syncCount();
          onDone(out);
        } catch (ex) {
          const d = ex.data || {};
          if (d.field === 'form' && d.retry) { // the anti-bot timer: refresh the token and retry once
            try { st.session = await api('GET', '/api/discuss/session'); } catch { /* keep */ }
          }
          if (d.field === 'name' || d.field === 'email') { form.elements[d.field].setAttribute('aria-invalid', 'true'); form.elements[d.field].focus(); }
          if (ex.status === 401 && !asGuest) err.innerHTML = `${esc(ex.message)} <a href="/auth/github?return=${encodeURIComponent(location.pathname)}">Sign in again</a>`;
          else err.textContent = ex.message;
          if (window.turnstile && tsBox) { try { window.turnstile.reset(tsBox); tsToken = ''; } catch { /* ignore */ } }
        } finally {
          busy = false;
          submit.textContent = label0;
          syncCount();
        }
      });

      setTimeout(grow, 0);
      return { form, focus: () => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } };
    }

    /* ---------------- identity area + top-level composer ---------------- */
    function paintCompose() {
      const box = $('#d-compose');
      const s = sess();
      if (s.available === false) { box.innerHTML = ''; return; }
      if (!st.enabled && !s.admin) { box.innerHTML = '<div class="discuss-closed">Discussions are paused right now. Existing comments stay readable.</div>'; return; }
      if (st.mode === 'closed' && !s.admin) { box.innerHTML = '<div class="discuss-closed">Discussion is closed for this post. Existing comments stay readable.</div>'; return; }
      const signin = `/auth/github?return=${encodeURIComponent(location.pathname)}`;
      let who = '';
      if (s.admin) {
        who = `<div class="who">${avatarHtml({ avatar: '/profile.jpg', name: 'Author' })}<span>Posting as <strong>the author</strong></span>${st.mode !== 'open' ? `<span class="badge pending">${esc(st.mode)}</span>` : ''}<span class="dot">&middot;</span><a class="link" href="/admin#comments">Moderation</a></div>`;
      } else if (s.member) {
        who = `<div class="who">${avatarHtml(s.member)}<span>Commenting as <strong>${esc(s.member.name)}</strong> <span class="cmt-login">@${esc(s.member.login)}</span></span><span class="dot">&middot;</span><button type="button" class="link" data-act="signout">Sign out</button></div>`;
        if (s.member.banned) { box.innerHTML = `${who}<div class="discuss-closed">Your account cannot post comments here.</div>`; return; }
      } else if (!st.guest) {
        const options = [];
        if (s.github) options.push(`<a class="btn-gh" href="${esc(signin)}">${I.gh}<span>Continue with GitHub</span></a>`);
        if (s.guestMode && st.enabled) options.push('<button type="button" class="link" data-act="guest">or comment as a guest</button>');
        box.innerHTML = options.length
          ? `<div class="signin"><p>Sign in with GitHub to comment, react and reply under your GitHub identity. Only your public profile is read; no repository access is requested.</p><div class="row">${options.join('')}</div>${s.github ? '<small>Your draft is kept while you sign in.</small>' : ''}</div>`
          : '<div class="discuss-closed">Commenting is not available right now.</div>';
        return;
      } else {
        who = `<div class="who"><span>Commenting as a guest</span>${s.github ? `<span class="dot">&middot;</span><a class="link" href="${esc(signin)}" style="color:var(--cyan)">Sign in with GitHub instead</a>` : ''}</div>`;
      }
      box.innerHTML = who;
      const c = composer({
        kind: 'new',
        onDone: (out) => added(out),
        onCancel: () => { st.guest = false; paintCompose(); },
      });
      box.appendChild(c.form);
    }

    /* ---------------- after a successful post ---------------- */
    function added(out) {
      const c = out.comment;
      if (c.author.kind === 'guest') {
        const all = store.get(RECEIPTS, []).filter((x) => Date.now() - x.at < 30 * 86400e3);
        all.push({ r: out.receipt, postId, at: Date.now() });
        store.set(RECEIPTS, all.slice(-30));
        note('ok', 'Thanks! Your comment was received and will appear once it has been reviewed.', { sticky: true });
        announce('Comment submitted for review');
        loadMine();
        return;
      }
      c.replies = [];
      if (!c.threadId) {
        if (st.sort === 'newest') st.threads.unshift(c); else st.threads.push(c);
        index();
        const li = document.createElement('li');
        li.className = 'thread';
        li.dataset.thread = c.id;
        li.innerHTML = commentHtml(c, false);
        const empty = list.querySelector('.discuss-empty');
        if (empty) empty.remove();
        if (st.sort === 'newest') list.prepend(li); else list.appendChild(li);
        enhanceCode(li);
      } else {
        const t = byId.get(c.threadId);
        if (t) {
          t.replies.push(c);
          t.replyCount = t.replies.length;
          index();
          const tli = list.querySelector(`[data-thread="${CSS.escape(t.id)}"]`);
          let ol = tli.querySelector('.replies');
          if (!ol) { ol = document.createElement('ol'); ol.className = 'replies'; tli.appendChild(ol); }
          const li = document.createElement('li');
          li.dataset.reply = c.id;
          li.innerHTML = commentHtml(c, true);
          ol.appendChild(li);
          ol.setAttribute('aria-label', plural(t.replies.length, 'reply'));
          enhanceCode(li);
        }
      }
      if (c.status === 'approved') { st.total += 1; setCount(); }
      const el = section.querySelector(`#comment-${CSS.escape(c.id)}`);
      if (el) { el.scrollIntoView({ block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' }); flash(el); }
      if (c.status === 'pending') note('ok', 'Posted. It is visible to you now and will be public once approved.');
      announce(c.status === 'pending' ? 'Comment submitted for review' : 'Comment posted');
    }

    function flash(el) {
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), reduceMotion() ? 900 : 1400);
    }

    /* ---------------- guests: their submissions awaiting review ---------------- */
    // A receipt is "<base64url json {c: commentId}>.<signature>"; only the server can verify it.
    const receiptId = (r) => { try { return JSON.parse(atob(String(r).split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).c; } catch { return null; } };
    async function loadMine() {
      const mine = store.get(RECEIPTS, []).filter((x) => x.postId === postId);
      const box = $('#d-mine');
      if (!mine.length) { box.innerHTML = ''; return; }
      try {
        const out = await api('POST', '/api/discuss/receipts', { receipts: mine.map((x) => x.r) });
        const state = new Map(out.comments.map((c) => [c.id, c.status]));
        // once a submission is published or removed its receipt is no longer needed
        store.set(RECEIPTS, store.get(RECEIPTS, []).filter((x) => x.postId !== postId || state.get(receiptId(x.r)) === 'pending'));
        const pending = out.comments.filter((c) => c.status === 'pending');
        box.innerHTML = pending.map((c) => `<div class="mine-item"><span class="badge pending">Awaiting review</span> <span class="cmt-time">${timeHtml(c.createdAt)}</span> &middot; only you can see this<div class="cmt-body">${c.html}</div></div>`).join('');
        enhanceCode(box);
      } catch { /* not important enough to show an error */ }
    }

    /* ---------------- loading ---------------- */
    async function load({ append = false } = {}) {
      if (st.loading) return;
      st.loading = true;
      more.disabled = true;
      try {
        const q = new URLSearchParams({ sort: st.sort });
        if (append && st.next) q.set('cursor', st.next);
        const [session, data] = await Promise.all([
          st.session ? Promise.resolve(st.session) : api('GET', '/api/discuss/session').catch(() => ({ available: false })),
          api('GET', `/api/blogs/${encodeURIComponent(postId)}/comments?${q}`),
        ]);
        st.session = session;
        if (data.mode === 'hidden' && !session.admin) { section.hidden = true; return; }
        st.mode = data.mode; st.enabled = data.enabled; st.total = data.total; st.next = data.next;
        st.threads = append ? st.threads.concat(data.threads) : data.threads;
        if (!append) paintCompose();
        if (append) {
          const html = data.threads.map(threadHtml).join('');
          list.insertAdjacentHTML('beforeend', html);
          index();
          more.hidden = !st.next;
          enhanceCode(list);
        } else paint();
        st.loaded = true;
        setCount();
        if (!append) {
          loadMine();
          const h = location.hash.match(/^#comment-([0-9a-f-]{36})$/);
          if (h) {
            const el = document.getElementById(`comment-${h[1]}`);
            if (el) { el.scrollIntoView({ block: 'center' }); flash(el); }
          }
        }
      } catch (e) {
        if (!append) {
          list.innerHTML = '';
          paintCompose();
          const n = note('err', `${esc(e.status === 404 ? 'Comments are not available for this post.' : 'Comments could not be loaded right now.')} <button type="button" class="link" data-act="retry">Try again</button>`, { sticky: true });
          n.querySelector('[data-act="retry"]').addEventListener('click', () => { n.remove(); list.innerHTML = '<li class="skel"><i class="c"></i><div><i class="l1"></i><i class="l2"></i></div></li>'; load(); });
        } else note('err', esc(e.message));
      } finally {
        st.loading = false;
        more.disabled = false;
      }
    }

    /* ---------------- interactions ---------------- */
    function openSlot(c, kind) {
      const slot = section.querySelector(`.slot[data-slot="${CSS.escape(c.id)}"]`);
      if (!slot) return;
      if (slot.firstChild) { const ta = slot.querySelector('textarea'); if (ta) ta.focus(); return; }
      const article = section.querySelector(`#comment-${CSS.escape(c.id)}`);
      if (kind === 'reply' && !sess().member && !sess().admin && !st.guest) {
        if (sess().guestMode && st.enabled) st.guest = true;
        else { location.href = `/auth/github?return=${encodeURIComponent(location.pathname)}`; return; }
      }
      const close = () => { slot.innerHTML = ''; article.classList.remove('editing'); if (kind === 'edit') { article.querySelector('.cmt-body').hidden = false; article.querySelector('.cmt-actions').hidden = false; } };
      const comp = composer({
        kind,
        target: c,
        initial: kind === 'edit' ? c.source : '',
        onCancel: () => { close(); const b = article.querySelector(kind === 'edit' ? '[data-act="menu"]' : '[data-act="reply"]'); if (b) b.focus(); },
        onDone: (out) => {
          close();
          if (kind === 'edit') {
            Object.assign(c, out.comment, { replies: c.replies });
            repaintComment(c);
            if (out.review) note('ok', 'Thanks. Your edit will appear after a quick review; readers see the previous version until then.');
            announce('Comment updated');
          } else added(out);
        },
      });
      if (kind === 'edit') { article.querySelector('.cmt-body').hidden = true; article.querySelector('.cmt-actions').hidden = true; }
      slot.appendChild(comp.form);
      comp.focus();
    }

    async function toggleReaction(c, key, btn) {
      const s = sess();
      if (!s.member) {
        const pop = document.createElement('div');
        pop.className = 'pop hint';
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-label', 'Sign in to react');
        pop.innerHTML = s.github ? `Reactions need a GitHub account. <a href="/auth/github?return=${encodeURIComponent(location.pathname)}">Continue with GitHub</a>` : 'Reactions are available to signed-in readers.';
        showPop(btn, pop);
        return;
      }
      if (s.member.banned) return;
      const on = !c.viewerReactions.includes(key);
      const before = { reactions: { ...c.reactions }, viewerReactions: [...c.viewerReactions] };
      // optimistic
      c.reactions[key] = Math.max(0, (c.reactions[key] || 0) + (on ? 1 : -1));
      if (!c.reactions[key]) delete c.reactions[key];
      c.viewerReactions = on ? [...c.viewerReactions, key] : c.viewerReactions.filter((x) => x !== key);
      const hadFocus = btn && btn.isConnected && (document.activeElement === btn || btn.classList.contains('react-add'));
      repaintActions(c);
      refocus(c, key, hadFocus);
      announce(`${REACT[key][1]} ${on ? 'added' : 'removed'}`);
      try {
        const out = await api(on ? 'PUT' : 'DELETE', `/api/comments/${encodeURIComponent(c.id)}/reactions/${encodeURIComponent(key)}`);
        const focused = section.querySelector(`#comment-${CSS.escape(c.id)} .cmt-actions`).contains(document.activeElement);
        c.reactions = out.reactions; c.viewerReactions = out.viewerReactions;
        repaintActions(c);
        refocus(c, key, focused);
      } catch (e) {
        Object.assign(c, before);
        repaintActions(c);
        refocus(c, key, true);
        note('err', esc(e.status === 401 ? 'Your session expired. Sign in again to react.' : e.message));
      }
    }
    function refocus(c, key, should) {
      if (!should) return;
      const el = section.querySelector(`#comment-${CSS.escape(c.id)} [data-r="${key}"]`) || section.querySelector(`#comment-${CSS.escape(c.id)} [data-act="react-pick"]`);
      if (el) el.focus();
    }

    function pickReaction(c, btn) {
      const pop = document.createElement('div');
      pop.className = 'pop emoji';
      pop.setAttribute('role', 'menu');
      pop.setAttribute('aria-label', 'Reactions');
      pop.innerHTML = ORDER.map((k) => `<button type="button" role="menuitemcheckbox" aria-checked="${c.viewerReactions.includes(k)}" data-r="${k}" title="${esc(REACT[k][1])}" aria-label="${esc(REACT[k][1])}">${REACT[k][0]}</button>`).join('');
      pop.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (!b) return; closePop(false); toggleReaction(c, b.dataset.r, btn); });
      if (!sess().member) return toggleReaction(c, '+1', btn);
      showPop(btn, pop);
    }

    function openMenu(c, btn) {
      const s = sess();
      const items = [['copy', 'Copy link']];
      if (c.canEdit) items.push(['edit', 'Edit']);
      if (c.canReport) items.push(['report', 'Report…']);
      if (c.canDelete) items.push(['delete', 'Delete', 'danger']);
      if (s.admin) {
        items.push(['-']);
        if (!c.threadId && c.status === 'approved') items.push([c.pinned ? 'unpin' : 'pin', c.pinned ? 'Unpin' : 'Pin to top']);
        if (c.status === 'pending') items.push(['approve', 'Approve']);
        if (c.status !== 'pending') items.push(['reject', 'Hide (reject)']);
        if (!c.mine) items.push(['admin-delete', 'Delete as moderator', 'danger']);
      }
      const pop = document.createElement('div');
      pop.className = 'pop menu';
      pop.setAttribute('role', 'menu');
      pop.innerHTML = items.map(([k, label, cls]) => (k === '-' ? '<hr />' : `<button type="button" role="menuitem" data-m="${k}"${cls ? ` class="${cls}"` : ''}>${esc(label)}</button>`)).join('');
      pop.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-m]');
        if (!b) return;
        closePop(b.dataset.m === 'copy' || b.dataset.m === 'delete');
        const k = b.dataset.m;
        if (k === 'copy') {
          const url = `${location.origin}${location.pathname}#comment-${c.id}`;
          try { await navigator.clipboard.writeText(url); announce('Link copied'); note('ok', 'Link to the comment copied.'); } catch { prompt('Copy this link', url); }
        } else if (k === 'edit') openSlot(c, 'edit');
        else if (k === 'delete') deleteOwn(c);
        else if (k === 'report') report(c);
        else if (k === 'admin-delete') {
          if (await confirmDlg('Delete this comment?', 'It is replaced by a "removed" placeholder if it has replies. You can restore it from the dashboard.', 'Delete')) moderate(c, 'delete');
        } else moderate(c, k);
      });
      showPop(btn, pop);
    }

    async function deleteOwn(c) {
      if (!(await confirmDlg('Delete your comment?', c.threadId || !c.replies.length ? 'This cannot be undone.' : 'Replies stay in the thread under a "removed" placeholder.', 'Delete'))) return;
      try {
        await api('DELETE', `/api/comments/${encodeURIComponent(c.id)}`);
        removed(c);
        announce('Comment deleted');
      } catch (e) { note('err', esc(e.message)); }
    }

    function removed(c) {
      if (c.status === 'approved') { st.total = Math.max(0, st.total - 1); setCount(); }
      if (!c.threadId && c.replies && c.replies.length) {
        Object.assign(c, { removed: true, author: null, html: '', reactions: {}, viewerReactions: [], replyTo: null, pinned: false });
        repaintComment(c);
      } else if (!c.threadId) {
        st.threads = st.threads.filter((t) => t.id !== c.id);
        const li = list.querySelector(`[data-thread="${CSS.escape(c.id)}"]`);
        if (li) li.remove();
        if (!st.threads.length) paint();
      } else {
        const t = byId.get(c.threadId);
        if (t) { t.replies = t.replies.filter((r) => r.id !== c.id); t.replyCount = t.replies.length; }
        const li = list.querySelector(`[data-reply="${CSS.escape(c.id)}"]`);
        if (li) li.remove();
      }
      index();
    }

    async function report(c) {
      const d = await dialog(`
        <h3>Report this comment</h3>
        <p>Reports go to the author of this blog. They are never shown publicly.</p>
        <form method="dialog">
          <fieldset><legend class="sr-only">Reason</legend>
            <label><input type="radio" name="reason" value="spam" required /> Spam or advertising</label>
            <label><input type="radio" name="reason" value="abuse" /> Harassment or abuse</label>
            <label><input type="radio" name="reason" value="off-topic" /> Off-topic</label>
            <label><input type="radio" name="reason" value="other" /> Something else</label>
          </fieldset>
          <textarea name="note" maxlength="500" placeholder="Anything we should know? (optional)" aria-label="Details (optional)"></textarea>
        </form>
        <div class="row"><button class="btn-secondary" value="cancel">Cancel</button><button class="btn-primary" value="ok">Send report</button></div>`);
      if (!d) return;
      const f = d.querySelector('form');
      const reason = (f.querySelector('input[name="reason"]:checked') || {}).value;
      if (!reason) { note('err', 'Choose a reason to send a report.'); return; }
      try {
        const out = await api('POST', `/api/comments/${encodeURIComponent(c.id)}/report`, { reason, note: f.elements.note.value });
        note('ok', out.already ? 'You already reported this comment. Thanks.' : 'Thanks for the report. It will be reviewed.');
      } catch (e) { note('err', esc(e.message)); }
    }

    async function moderate(c, action) {
      try {
        const out = await api('POST', `/api/admin/comments/${encodeURIComponent(c.id)}/moderate`, { action }, { admin: true });
        if (action === 'reject' || action === 'delete') { removed(c); note('ok', action === 'reject' ? 'Comment hidden.' : 'Comment deleted.'); return; }
        if (action === 'approve' && c.status === 'pending') { st.total += 1; setCount(); }
        if (action === 'pin' || action === 'unpin') { load(); return; }
        // refresh this comment from the server so the approved text/state is exact
        const data = await api('GET', `/api/blogs/${encodeURIComponent(postId)}/comments?sort=${st.sort}`);
        const fresh = data.threads.flatMap((t) => [t, ...t.replies]).find((x) => x.id === c.id);
        if (fresh) Object.assign(c, fresh, { replies: c.replies });
        else Object.assign(c, { status: out.comment.status, editPending: false });
        repaintComment(c);
        announce('Moderation saved');
      } catch (e) { note('err', esc(e.message)); }
    }

    section.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act], [data-sort]');
      if (!b || !section.contains(b)) return;
      if (b.dataset.sort) {
        if (b.dataset.sort === st.sort) return;
        st.sort = b.dataset.sort;
        section.querySelectorAll('[data-sort]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        load();
        return;
      }
      const art = b.closest('.cmt');
      const c = art ? byId.get(art.dataset.id) : null;
      switch (b.dataset.act) {
        case 'react': if (c) toggleReaction(c, b.dataset.r, b); break;
        case 'react-pick': if (c) pickReaction(c, b); break;
        case 'reply': if (c) openSlot(c, 'reply'); break;
        case 'menu': if (c) openMenu(c, b); break;
        case 'mod': if (c) moderate(c, b.dataset.a); break;
        case 'guest': st.guest = true; paintCompose(); { const ta = section.querySelector('#d-compose textarea'); if (ta) ta.focus(); } break;
        case 'signout':
          api('POST', '/api/discuss/logout').then(() => { st.session = { ...st.session, member: null }; st.guest = false; note('ok', 'Signed out.'); load(); }).catch((x) => note('err', esc(x.message)));
          break;
        case 'expand': st.expanded.add(b.dataset.thread); { const t = byId.get(b.dataset.thread); const li = list.querySelector(`[data-thread="${CSS.escape(t.id)}"]`); const tmp = document.createElement('div'); tmp.innerHTML = threadHtml(t); li.replaceWith(tmp.firstElementChild); enhanceCode(list); } break;
        case 'jump': {
          e.preventDefault();
          const id = b.getAttribute('href').slice('#comment-'.length);
          const el = document.getElementById(`comment-${id}`);
          if (el) { history.replaceState(null, '', `#comment-${id}`); el.scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' }); flash(el); }
          break;
        }
        default: break;
      }
    });
    more.addEventListener('click', () => load({ append: true }));
    // avatars that fail to load (blocked CDN, deleted account) fall back to a monogram
    section.addEventListener('error', (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || !img.classList.contains('av')) return;
      const art = img.closest('.cmt');
      const c = art ? byId.get(art.dataset.id) : null;
      const name = (c && c.author && c.author.name) || (sess().member && sess().member.name) || '?';
      const span = document.createElement('span');
      span.className = 'av mono';
      span.setAttribute('aria-hidden', 'true');
      span.style.setProperty('--h', String(hue(name)));
      span.textContent = initials(name);
      img.replaceWith(span);
    }, true);

    // keep "2 min ago" fresh
    setInterval(() => { section.querySelectorAll('time[data-rel]').forEach((t) => { t.textContent = rel(t.getAttribute('datetime')); }); }, 60000);

    // lazy: load when the reader gets near the end of the article (or arrives via a comment link)
    const wantNow = /^#(discussion|comment-)/.test(location.hash) || flag;
    if (wantNow || !('IntersectionObserver' in window)) load();
    else {
      const io = new IntersectionObserver((entries) => { if (entries.some((x) => x.isIntersecting)) { io.disconnect(); load(); } }, { rootMargin: '900px 0px' });
      io.observe(section);
    }
    if (wantNow) setTimeout(() => { if (location.hash === '#discussion') section.scrollIntoView(); }, 0);
  }

  window.SPDiscussion = { mount, enhanceCode };
})();
