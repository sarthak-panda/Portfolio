(function () {
  'use strict';
  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const { render, escapeHtml } = window.SPMarkdown;

  const icons = {
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  };

  /* ---------------- helpers ---------------- */
  let toastTimer;
  function toast(msg, isError) {
    toastEl.textContent = msg;
    toastEl.className = `toast show${isError ? ' error' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, 2600);
  }

  class AuthError extends Error {}

  async function api(url, { method = 'GET', json, body, headers = {}, signal } = {}) {
    const h = { Accept: 'application/json', 'X-Requested-With': 'sp-admin', ...headers };
    let payload = body;
    if (json !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(json); }
    const res = await fetch(url, { method, headers: h, body: payload, credentials: 'same-origin', signal });
    let data = null;
    try { data = await res.json(); } catch { /* non-json */ }
    if (res.status === 401 && !url.startsWith('/api/auth/')) throw new AuthError('Your session has expired. Please sign in again.');
    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status; err.data = data;
      throw err;
    }
    return data;
  }

  const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  const $ = (sel, el = document) => el.querySelector(sel);

  function confirmDialog(title, text, okLabel) {
    return new Promise((resolve) => {
      const d = document.createElement('dialog');
      d.className = 'confirm';
      d.innerHTML = `<h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p><div class="row"><button class="btn-secondary btn-sm" value="cancel">Cancel</button><button class="btn-danger btn-sm" value="ok">${escapeHtml(okLabel)}</button></div>`;
      document.body.appendChild(d);
      d.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (b) d.close(b.value);
      });
      d.addEventListener('close', () => { resolve(d.returnValue === 'ok'); d.remove(); });
      d.showModal();
    });
  }

  /* ==========================================================================
     Sign in
     ========================================================================== */
  function showLogin(status, notice) {
    document.title = 'Sign in | Sarthak Panda';
    window.onbeforeunload = null;
    const unavailable = !status.configured;
    app.innerHTML = `
      <div class="auth-wrap">
        <div class="auth-card">
          <div class="auth-brand">
            <div class="auth-logo">SP<span>.</span></div>
            <div><small>Dashboard</small><strong>Sarthak Panda</strong></div>
          </div>
          <h1>Sign in</h1>
          <p class="auth-sub">${unavailable ? 'Sign-in is currently unavailable.' : 'Enter your credentials to manage posts.'}</p>
          <div id="auth-error-slot">${notice ? errorHtml(notice) : ''}</div>
          <form id="login-form" novalidate ${unavailable ? 'hidden' : ''}>
            <div class="field">
              <label for="username">Username</label>
              <input class="input" id="username" name="username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus />
            </div>
            <div class="field">
              <label for="password">Password</label>
              <div class="input-wrap">
                <input class="input" id="password" name="password" type="password" autocomplete="current-password" required />
                <button type="button" class="reveal-btn" id="reveal" aria-label="Show password">${icons.eye}</button>
              </div>
            </div>
            ${status.totpRequired ? `
            <div class="field">
              <label for="code">Authentication code</label>
              <input class="input code-input" id="code" name="code" type="text" inputmode="numeric" pattern="[0-9 ]*" maxlength="7" autocomplete="one-time-code" placeholder="000000" required />
            </div>` : ''}
            <button class="btn-primary btn-block" id="login-btn" type="submit">Sign in</button>
          </form>
          <div class="auth-foot">${icons.lock}<span>Protected session &bull; <a href="/" style="color:var(--cyan)">Back to site</a></span></div>
        </div>
      </div>`;
    if (unavailable) return;

    const form = $('#login-form');
    const pw = $('#password');
    $('#reveal').addEventListener('click', (e) => {
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      e.currentTarget.innerHTML = show ? icons.eyeOff : icons.eye;
      e.currentTarget.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      pw.focus();
    });

    let busy = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const username = $('#username').value.trim();
      const password = pw.value;
      const code = status.totpRequired ? $('#code').value.replace(/\s+/g, '') : undefined;
      form.querySelectorAll('.input').forEach((i) => i.classList.remove('invalid'));
      if (!username || !password || (status.totpRequired && code.length !== 6)) {
        setError(!username || !password ? 'Enter your username and password.' : 'Enter the 6-digit code from your authenticator app.');
        (!username ? $('#username') : !password ? pw : $('#code')).classList.add('invalid');
        return;
      }
      busy = true;
      const btn = $('#login-btn');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>Signing in…';
      setError('');
      try {
        await api('/api/auth/login', { method: 'POST', json: { username, password, code } });
        pw.value = '';
        boot();
      } catch (err) {
        busy = false;
        btn.disabled = false;
        btn.textContent = 'Sign in';
        if (err.status === 429) {
          const secs = (err.data && err.data.retryAfter) || 0;
          setError(`Too many attempts. Try again in ${secs > 90 ? Math.ceil(secs / 60) + ' minutes' : secs + ' seconds'}.`);
        } else {
          setError(err.message);
          if (err.data && err.data.field === 'code') { $('#code').classList.add('invalid'); $('#code').select(); }
          else { pw.classList.add('invalid'); pw.select(); }
        }
      }
    });
  }

  function errorHtml(msg) { return `<div class="auth-error" role="alert">${icons.alert}<span>${escapeHtml(msg)}</span></div>`; }
  function setError(msg) { const slot = $('#auth-error-slot'); if (slot) slot.innerHTML = msg ? errorHtml(msg) : ''; }

  /* ==========================================================================
     Dashboard
     ========================================================================== */
  async function signOut() {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    location.hash = '';
    boot();
  }

  /**
   * Runs a long operation behind a blocking overlay with a spinner and a Cancel button.
   * Leaving or refreshing the page while it runs asks for confirmation, and if the person
   * goes ahead the request is aborted rather than left half-finished.
   */
  async function withBusy(message, work) {
    const ctrl = new AbortController();
    const overlay = document.createElement('div');
    overlay.className = 'busy-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-live', 'assertive');
    overlay.innerHTML = `<div class="busy-box"><span class="spinner big"></span><p></p><small>Please keep this tab open.</small><button type="button" class="btn-secondary">Cancel</button></div>`;
    overlay.querySelector('p').textContent = message;
    const cancel = overlay.querySelector('button');
    const onCancel = () => ctrl.abort();
    cancel.addEventListener('click', onCancel);
    const guard = (e) => { e.preventDefault(); e.returnValue = ''; };
    const onHide = () => ctrl.abort();
    const toggles = [...document.querySelectorAll('.admin-bar button, .admin-bar a, .post-table button')];
    toggles.forEach((el) => { el.setAttribute('aria-disabled', 'true'); el.style.pointerEvents = 'none'; });
    document.body.appendChild(overlay);
    cancel.focus();
    window.addEventListener('beforeunload', guard);
    window.addEventListener('pagehide', onHide);
    try {
      return await work(ctrl.signal);
    } finally {
      window.removeEventListener('beforeunload', guard);
      window.removeEventListener('pagehide', onHide);
      overlay.remove();
      toggles.forEach((el) => { el.removeAttribute('aria-disabled'); el.style.pointerEvents = ''; });
    }
  }

  function barHtml(title, rightHtml, section) {
    const nav = section ? `<nav class="admin-nav" aria-label="Dashboard sections">
        <a href="#"${section === 'posts' ? ' aria-current="page"' : ''}>Posts</a>
        <a href="#categories"${section === 'categories' ? ' aria-current="page"' : ''}>Categories</a>
        <a href="#comments"${section === 'comments' ? ' aria-current="page"' : ''}>Comments<span class="nav-badge" id="nav-pending" hidden></span></a>
      </nav>` : `<h1>${title}</h1>`;
    return `<div class="admin-bar"><div class="left"><a class="auth-logo" href="/" aria-label="Back to site" style="text-decoration:none">SP<span>.</span></a>${nav}</div><div class="right">${rightHtml}</div></div>`;
  }
  async function refreshPendingBadge() {
    try {
      const { counts } = await api('/api/admin/comments/counts');
      const b = document.getElementById('nav-pending');
      if (b) { b.textContent = counts.pending; b.hidden = !counts.pending; b.setAttribute('aria-label', `${counts.pending} awaiting review`); }
      return counts;
    } catch { return null; }
  }

  async function showDashboard() {
    document.title = 'Posts | Dashboard';
    window.onbeforeunload = null;
    app.innerHTML = `<div class="admin-shell">${barHtml('Posts', '')}<div class="blog-loading">Loading…</div></div>`;
    let posts;
    let catData = null;
    try {
      [posts, catData] = await Promise.all([api('/api/admin/blogs').then((r) => r.posts), api('/api/admin/categories').catch((e) => { if (e instanceof AuthError) throw e; return null; })]);
    } catch (err) { return handleFatal(err); }
    const catName = new Map(((catData && catData.categories) || []).map((c) => [c.id, c.name]));
    const featured = posts.filter((p) => p.featured === true)
      .sort((a, b) => (a.featuredOrder ?? 1e9) - (b.featuredOrder ?? 1e9) || new Date(b.createdAt) - new Date(a.createdAt));

    const rows = posts.map((p) => {
      const names = (p.categories || []).map((id) => catName.get(id)).filter(Boolean);
      const isFeat = p.featured === true;
      return `
      <div class="post-row" data-id="${escapeHtml(p.id)}">
        ${p.coverImage ? `<img class="post-thumb" src="${escapeHtml(p.coverImage)}" alt="" />` : '<div class="post-thumb"></div>'}
        <div class="t"><strong>${escapeHtml(p.title)}</strong><span>${fmtDate(p.createdAt)} &bull; ${escapeHtml(p.readTime || '')}</span>
          <span class="row-cats">${names.length ? escapeHtml(names.join(' · ')) : 'No category'}${names.length && p.categoriesAuto ? ' <em title="Matched from the post\'s tags. Saving the post in the editor makes this explicit.">(from tags)</em>' : ''}</span></div>
        <span class="status-chip ${p.published ? 'pub' : 'draft'}">${p.published ? 'Published' : 'Draft'}</span>
        <div class="row-actions">
          <button class="icon-btn feat-btn${isFeat ? ' on' : ''}${isFeat && !p.published ? ' sched' : ''}" data-act="feature" aria-pressed="${isFeat}" title="${isFeat ? 'Remove from the featured section on /blog' : p.published ? 'Show in the featured section on /blog' : 'Feature in advance: shown once this draft is published'}">${isFeat ? (p.published ? '★ Featured' : '★ Scheduled') : '☆ Feature'}</button>
          <a class="icon-btn" href="/blog/${encodeURIComponent(p.id)}" target="_blank" rel="noopener">View</a>
          <button class="icon-btn" data-act="edit">Edit</button>
          <button class="icon-btn danger" data-act="delete">Delete</button>
        </div>
      </div>`;
    }).join('');

    // Order is shared by published and draft picks, so a draft keeps its place until it goes live.
    // The public carousel shows the first FEATURED_SLOTS *published* picks.
    const FEATURED_SLOTS = 6;
    let liveSeen = 0;
    const featRows = featured.map((p) => {
      const slot = liveSeen + 1;
      if (p.published) liveSeen += 1;
      let state;
      if (p.published && slot <= FEATURED_SLOTS) state = `<span class="feat-state live">Live · slot ${slot}</span>`;
      else if (p.published) state = '<span class="feat-state queued">Queued · carousel is full</span>';
      else state = `<span class="feat-state sched" title="Drafts never appear publicly. When this is published it takes this place in the order.">Scheduled draft${slot <= FEATURED_SLOTS ? ` · goes live in slot ${slot}` : ''}</span>`;
      return { p, state };
    });
    const nLive = Math.min(FEATURED_SLOTS, featured.filter((p) => p.published).length);
    const nSched = featured.filter((p) => !p.published).length;
    const featPanel = `
        <section class="panel feat-panel" aria-labelledby="feat-h">
          <div class="feat-head">
            <h2 id="feat-h">Featured on /blog</h2>
            <p>${featured.length
              ? `${nLive} live${nSched ? ` · ${nSched} scheduled draft${nSched === 1 ? '' : 's'}` : ''}. The carousel shows the first ${FEATURED_SLOTS} published picks in this order; drafts keep their place and go live when published.`
              : 'Nothing is featured, so /blog spotlights the newest posts automatically. Use “☆ Feature” on a post to pick it yourself (drafts can be featured in advance).'}</p>
          </div>
          ${featured.length ? `<ol class="feat-list">${featRows.map(({ p, state }, i) => `
            <li data-id="${escapeHtml(p.id)}" class="${p.published ? '' : 'is-draft'}">
              <span class="feat-n" aria-label="Position ${i + 1}">${i + 1}</span>
              <span class="feat-t"><span class="feat-title">${escapeHtml(p.title)}</span>${state}</span>
              <span class="row-actions">
                <button class="icon-btn" data-feat="up" aria-label="Move ${escapeHtml(p.title)} up"${i === 0 ? ' disabled' : ''}>↑</button>
                <button class="icon-btn" data-feat="down" aria-label="Move ${escapeHtml(p.title)} down"${i === featured.length - 1 ? ' disabled' : ''}>↓</button>
                <button class="icon-btn danger" data-feat="remove">Remove</button>
              </span>
            </li>`).join('')}</ol>` : ''}
        </section>`;

    app.innerHTML = `
      <div class="admin-shell">
        ${barHtml('Posts', `
          <a class="btn-secondary" href="/blog" target="_blank" rel="noopener">View blog</a>
          <button class="btn-secondary" id="export">Export backup</button>
          <button class="btn-secondary" id="import">Import backup</button>
          <input type="file" id="import-file" accept="application/json,.json" hidden />
          <button class="btn-primary" id="new">+ New post</button>
          <button class="btn-secondary" id="signout">Sign out</button>`, 'posts')}
        ${featPanel}
        <div class="panel post-table">
          ${posts.length ? rows : '<div class="empty-panel"><strong>No posts yet</strong>Write your first article with Markdown and LaTeX.</div>'}
        </div>
      </div>`;

    refreshPendingBadge();
    $('#new').addEventListener('click', () => { location.hash = '#new'; });
    $('#signout').addEventListener('click', signOut);
    $('#export').addEventListener('click', async () => {
      try {
        const blob = await withBusy('Preparing your backup (posts and images)…', async (signal) => {
          const res = await fetch('/api/admin/export', { credentials: 'same-origin', signal });
          if (res.status === 401) throw new AuthError('Your session has expired. Please sign in again.');
          if (!res.ok) throw new Error('Export failed');
          return res.blob();
        });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'blog-backup.json';
        a.click();
        URL.revokeObjectURL(a.href);
        toast('Backup downloaded');
      } catch (err) {
        if (err.name === 'AbortError') toast('Export cancelled');
        else if (err instanceof AuthError) { toast(err.message, true); boot(); }
        else toast('Export failed', true);
      }
    });
    $('#import').addEventListener('click', () => $('#import-file').click());
    $('#import-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const r = await withBusy(`Importing ${file.name}…`, async (signal) => api('/api/admin/import', { method: 'POST', body: await file.text(), headers: { 'Content-Type': 'application/json' }, signal }));
        toast(`Imported ${r.added} new post${r.added === 1 ? '' : 's'}, ${r.imagesRestored || 0} image${r.imagesRestored === 1 ? '' : 's'} (${r.valid - r.added} posts already existed)`);
        showDashboard();
      } catch (err) {
        if (err.name === 'AbortError') toast('Import cancelled. Posts already received may have been imported; running it again is safe.');
        else if (err instanceof AuthError) { toast(err.message, true); boot(); }
        else toast(err.message || 'Import failed', true);
      }
    });
    const reload = async () => { const y = window.scrollY; await showDashboard(); window.scrollTo(0, y); };
    async function setFeatured(id, on) {
      const p = posts.find((x) => x.id === id);
      await api(`/api/admin/blogs/${encodeURIComponent(id)}/featured`, { method: 'PUT', json: { featured: on } }); // server appends new picks at the end
      toast(on ? (p && !p.published ? 'Scheduled: it will be featured once published' : 'Featured on /blog') : 'Removed from featured');
    }
    /** Sends the full order. A partial failure is retried once (the request is idempotent); a stale list reloads. */
    async function saveOrder(ids) {
      for (let attempt = 0; ; attempt += 1) {
        try { await api('/api/admin/featured/order', { method: 'PUT', json: { ids } }); toast('Order saved'); return; }
        catch (err) {
          if (err instanceof AuthError) throw err;
          if (err.status === 409) { toast('The featured list changed elsewhere, so it was reloaded. Try again.', true); return; }
          if (attempt === 0 && err.status === 503) { await new Promise((r) => setTimeout(r, 600)); continue; }
          toast(err.data && err.data.partial ? 'Some positions could not be saved. The list below shows what was stored; try again.' : err.message, true);
          return;
        }
      }
    }
    const featList = $('.feat-list');
    if (featList) featList.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-feat]');
      if (!b || b.disabled) return;
      const id = b.closest('li').dataset.id;
      try {
        if (b.dataset.feat === 'remove') await setFeatured(id, false);
        else {
          const ids = featured.map((p) => p.id);
          const i = ids.indexOf(id);
          const j = b.dataset.feat === 'up' ? i - 1 : i + 1;
          [ids[i], ids[j]] = [ids[j], ids[i]];
          featList.querySelectorAll('button').forEach((x) => { x.disabled = true; });
          await saveOrder(ids);
        }
        reload();
      } catch (err) { handleFatal(err); }
    });
    $('.post-table').addEventListener('click', onRowClick);
    function onRowClick(e) {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const row = btn.closest('.post-row');
      const id = row.dataset.id;
      if (btn.dataset.act === 'edit') { location.hash = `#edit/${encodeURIComponent(id)}`; return; }
      if (btn.dataset.act === 'feature') {
        btn.disabled = true;
        setFeatured(id, btn.getAttribute('aria-pressed') !== 'true').then(reload).catch((err) => { btn.disabled = false; handleFatal(err); });
        return;
      }
      const title = $('strong', row).textContent;
      confirmDialog('Delete this post?', `“${title}” will be permanently removed.`, 'Delete').then(async (ok) => {
        if (!ok) return;
        try { await api(`/api/blogs/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('Post deleted'); showDashboard(); }
        catch (err) { handleFatal(err); }
      });
    }
  }

  /* ==========================================================================
     Editor
     ========================================================================== */
  async function showEditor(id) {
    window.onbeforeunload = null;
    let post = { title: '', summary: '', tags: [], content: '', coverImage: '', published: true, categories: [], featured: false };
    const catsP = api('/api/admin/categories').then((r) => r.categories).catch(() => null);
    if (id) {
      app.innerHTML = `<div class="admin-shell">${barHtml('Edit post', '')}<div class="blog-loading">Loading…</div></div>`;
      try { post = (await api(`/api/blogs/${encodeURIComponent(id)}`)).post; }
      catch (err) { if (err instanceof AuthError) return handleFatal(err); toast('Post not found', true); location.hash = ''; return; }
    }
    const allCats = await catsP;
    document.title = `${id ? 'Edit' : 'New'} post | Dashboard`;

    app.innerHTML = `
      <div class="admin-shell">
        ${barHtml(id ? 'Edit post' : 'New post', `
          <button class="btn-secondary" id="back">&larr; All posts</button>
          <button class="btn-secondary" id="signout">Sign out</button>`)}
        <div class="mobile-tabs" id="mtabs">
          <button class="chip on" data-pane="write">Write</button>
          <button class="chip" data-pane="preview">Preview</button>
        </div>
        <div class="editor-grid" id="grid" data-pane="write">
          <section class="panel editor-col">
            <div class="editor-meta">
              <div class="field wide"><label for="f-title">Title</label>
                <input class="input" id="f-title" maxlength="140" placeholder="A clear, specific title" /></div>
              <div class="field"><label for="f-tags">Tags</label>
                <input class="input" id="f-tags" placeholder="Linux, CUDA, Systems" /></div>
              <div class="field"><label for="f-status">Status</label>
                <select class="input select" id="f-status"><option value="1">Published</option><option value="0">Draft (hidden)</option></select></div>
              <div class="field"><label for="f-discussion">Discussion</label>
                <select class="input select" id="f-discussion"><option value="open">Open</option><option value="closed">Closed (read-only)</option><option value="hidden">Hidden</option></select></div>
              <div class="field wide"><span class="field-label" id="f-cats-l">Categories</span>
                <div class="cat-pick" id="f-cats" role="group" aria-labelledby="f-cats-l"></div>
                <p class="help-line" id="f-cats-hint"></p></div>
              <div class="field"><label for="f-featured">Featured on /blog</label>
                <select class="input select" id="f-featured"><option value="0">No</option><option value="1">Yes (drafts: once published)</option></select></div>
              <div class="field wide"><label for="f-summary">Summary</label>
                <input class="input" id="f-summary" maxlength="240" placeholder="One sentence shown on the blog card (optional)" /></div>
              <div class="field wide"><label>Cover image</label>
                <div class="cover-box" id="cover-box"></div></div>
            </div>
            <div class="field" style="margin-bottom:0"><label for="f-content">Content</label>
              <div class="toolbar" id="toolbar" role="toolbar" aria-label="Formatting">
                <button type="button" data-fmt="h2" title="Heading">H</button>
                <button type="button" data-fmt="bold" title="Bold (Ctrl+B)"><b>B</b></button>
                <button type="button" data-fmt="italic" title="Italic (Ctrl+I)"><i>I</i></button>
                <button type="button" data-fmt="code" title="Inline code">&lt;/&gt;</button>
                <button type="button" data-fmt="codeblock" title="Code block">{ }</button>
                <span class="sep"></span>
                <button type="button" data-fmt="ul" title="Bullet list">&bull;</button>
                <button type="button" data-fmt="ol" title="Numbered list">1.</button>
                <button type="button" data-fmt="quote" title="Quote">&ldquo;</button>
                <button type="button" data-fmt="link" title="Link (Ctrl+K)">Link</button>
                <button type="button" data-fmt="image" title="Upload image">Image</button>
                <span class="sep"></span>
                <button type="button" data-fmt="imath" title="Inline math">$x$</button>
                <button type="button" data-fmt="dmath" title="Display equation">$$</button>
              </div>
              <textarea class="textarea" id="f-content" spellcheck="true" placeholder="Write in Markdown. Use $E = mc^2$ for inline math, and $$ ... $$ for display equations. Drag &amp; drop or paste images."></textarea>
            </div>
            <p class="help-line">Math uses LaTeX: <code>$a^2 + b^2 = c^2$</code> inline or a <code>$$ … $$</code> block. Use <code>\$</code> for a literal dollar sign. Images can be dropped or pasted straight into the editor (PNG, JPEG, WebP, GIF, up to 6&nbsp;MB).</p>
            <input type="file" id="file-input" accept="image/png,image/jpeg,image/webp,image/gif" hidden />
            <div class="editor-actions">
              <span class="dirty-note" id="dirty"></span>
              <span class="spacer"></span>
              <button class="btn-secondary" id="cancel" type="button">Cancel</button>
              <button class="btn-primary" id="save" type="button">${id ? 'Save changes' : 'Create post'}</button>
            </div>
          </section>
          <aside class="panel preview-col" aria-label="Live preview">
            <div class="preview-label"><span>Live preview</span><span id="pv-time"></span></div>
            <div id="preview"></div>
          </aside>
        </div>
      </div>`;

    const el = {
      title: $('#f-title'), tags: $('#f-tags'), status: $('#f-status'), summary: $('#f-summary'),
      content: $('#f-content'), cover: $('#cover-box'), file: $('#file-input'), preview: $('#preview'), dirty: $('#dirty'),
    };
    el.title.value = post.title || '';
    el.tags.value = (post.tags || []).join(', ');
    el.status.value = post.published === false ? '0' : '1';
    $('#f-discussion').value = ['open', 'closed', 'hidden'].includes(post.discussion) ? post.discussion : 'open';
    $('#f-discussion').addEventListener('change', () => markDirty());
    el.summary.value = post.summary || '';
    el.content.value = post.content || '';
    let cover = post.coverImage || '';
    let dirty = false;
    let currentId = id;

    const markDirty = () => {
      if (!dirty) { dirty = true; el.dirty.textContent = 'Unsaved changes'; window.onbeforeunload = () => 'You have unsaved changes.'; }
    };

    $('#f-featured').value = post.featured === true ? '1' : '0';
    $('#f-featured').addEventListener('change', () => markDirty());
    const chosen = new Set(post.categories || []);
    const catBox = $('#f-cats');
    if (!allCats) {
      catBox.innerHTML = '<span class="help-line">Categories could not be loaded. Saving keeps the post\'s current categories.</span>';
    } else if (!allCats.length) {
      catBox.innerHTML = '<span class="help-line">No categories yet. <a href="#categories" style="color:var(--cyan)">Create some</a> to group posts on /blog.</span>';
    } else {
      catBox.innerHTML = allCats.map((c) => `<label class="cat-opt"><input type="checkbox" value="${escapeHtml(c.id)}"${chosen.has(c.id) ? ' checked' : ''} /><span>${(window.SPBlogIcons && window.SPBlogIcons.category[c.icon]) || ''}${escapeHtml(c.name)}</span></label>`).join('');
      catBox.addEventListener('change', markDirty);
      if (post.categoriesAuto && chosen.size) $('#f-cats-hint').textContent = 'Pre-selected from this post\'s tags. Saving keeps exactly what is ticked here.';
      else $('#f-cats-hint').textContent = 'A post can be in several categories. Tags stay separate and free-form.';
    }

    /* ----- preview ----- */
    let pvTimer;
    function drawPreview() {
      const tags = el.tags.value.split(',').map((t) => t.trim()).filter(Boolean);
      el.preview.innerHTML = `
        <article class="article-col" style="max-width:none">
          <header class="article-head">
            <h1>${escapeHtml(el.title.value || 'Untitled post')}</h1>
            ${el.summary.value ? `<p class="article-lede">${escapeHtml(el.summary.value)}</p>` : ''}
            ${tags.length ? `<div class="tags">${tags.map((t, i) => `<span class="tag ${['tag-cyan', 'tag-crimson', 'tag-emerald', 'tag-slate'][i % 4]}">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
          </header>
          ${cover ? `<img class="article-cover" src="${escapeHtml(cover)}" alt="" />` : ''}
          <div class="prose">${render(el.content.value) || '<p style="color:var(--text-muted)">Nothing to preview yet.</p>'}</div>
        </article>`;
    }
    const schedulePreview = () => { clearTimeout(pvTimer); pvTimer = setTimeout(drawPreview, 160); };
    [el.title, el.tags, el.summary, el.content].forEach((i) => i.addEventListener('input', () => { markDirty(); schedulePreview(); }));
    el.status.addEventListener('change', markDirty);

    /* ----- cover ----- */
    function drawCover() {
      el.cover.innerHTML = cover
        ? `<img src="${escapeHtml(cover)}" alt="Cover preview" />
           <div><div class="hint">Shown on the blog card and above the article.</div>
           <div class="row"><button type="button" class="icon-btn" id="cover-change">Replace</button><button type="button" class="icon-btn danger" id="cover-remove">Remove</button></div></div>`
        : `<div><div class="hint">Drop an image here, or choose a file. Recommended 16:9.</div>
           <div class="row"><button type="button" class="icon-btn" id="cover-change">Upload cover</button></div></div>`;
      $('#cover-change', el.cover).addEventListener('click', () => pickImage((url) => { cover = url; markDirty(); drawCover(); drawPreview(); }));
      const rm = $('#cover-remove', el.cover);
      if (rm) rm.addEventListener('click', () => { cover = ''; markDirty(); drawCover(); drawPreview(); });
    }

    /* ----- uploads ----- */
    async function uploadFile(file) {
      if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { toast('Use a PNG, JPEG, WebP or GIF image', true); return null; }
      if (file.size > 6 * 1024 * 1024) { toast('Image is larger than 6 MB', true); return null; }
      toast('Uploading image…');
      try {
        const { url } = await api('/api/admin/uploads', { method: 'POST', body: file, headers: { 'Content-Type': file.type } });
        toast('Image uploaded');
        return url;
      } catch (err) { if (err instanceof AuthError) { handleFatal(err); return null; } toast(err.message, true); return null; }
    }
    function pickImage(cb) {
      el.file.onchange = async () => {
        const f = el.file.files[0]; el.file.value = '';
        if (f) { const url = await uploadFile(f); if (url) cb(url); }
      };
      el.file.click();
    }
    function insertAtCursor(text) {
      const ta = el.content;
      const s = ta.selectionStart, e = ta.selectionEnd;
      ta.setRangeText(text, s, e, 'end');
      ta.focus();
      markDirty(); schedulePreview();
    }
    async function handleFiles(files) {
      for (const f of files) {
        const url = await uploadFile(f);
        if (url) insertAtCursor(`\n\n![${f.name.replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '')}](${url})\n\n`);
      }
    }
    // drag/drop + paste into the editor
    ['dragenter', 'dragover'].forEach((ev) => el.content.addEventListener(ev, (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); el.content.classList.add('drag'); } }));
    ['dragleave', 'drop'].forEach((ev) => el.content.addEventListener(ev, () => el.content.classList.remove('drag')));
    el.content.addEventListener('drop', (e) => { const f = [...(e.dataTransfer?.files || [])].filter((x) => x.type.startsWith('image/')); if (f.length) { e.preventDefault(); handleFiles(f); } });
    el.content.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith('image/')); if (f.length) { e.preventDefault(); handleFiles(f); } });
    // drag/drop onto the cover box
    ['dragenter', 'dragover'].forEach((ev) => el.cover.addEventListener(ev, (e) => { e.preventDefault(); el.cover.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((ev) => el.cover.addEventListener(ev, () => el.cover.classList.remove('drag')));
    el.cover.addEventListener('drop', async (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) { const url = await uploadFile(f); if (url) { cover = url; markDirty(); drawCover(); drawPreview(); } } });

    /* ----- toolbar ----- */
    function wrap(before, after, placeholder) {
      const ta = el.content;
      const s = ta.selectionStart, e = ta.selectionEnd;
      const sel = ta.value.slice(s, e) || placeholder;
      ta.setRangeText(before + sel + after, s, e, 'end');
      ta.setSelectionRange(s + before.length, s + before.length + sel.length);
      ta.focus(); markDirty(); schedulePreview();
    }
    function linePrefix(prefix) {
      const ta = el.content;
      const s = ta.selectionStart, e = ta.selectionEnd;
      const start = ta.value.lastIndexOf('\n', s - 1) + 1;
      const block = ta.value.slice(start, e) || 'Item';
      let n = 0;
      const out = block.split('\n').map((l) => (prefix === '1. ' ? `${++n}. ` : prefix) + l).join('\n');
      ta.setRangeText(out, start, e, 'end');
      ta.focus(); markDirty(); schedulePreview();
    }
    const formats = {
      h2: () => linePrefix('## '),
      bold: () => wrap('**', '**', 'bold text'),
      italic: () => wrap('*', '*', 'italic text'),
      code: () => wrap('`', '`', 'code'),
      codeblock: () => wrap('\n```\n', '\n```\n', 'code here'),
      ul: () => linePrefix('- '),
      ol: () => linePrefix('1. '),
      quote: () => linePrefix('> '),
      link: () => wrap('[', '](https://)', 'link text'),
      image: () => pickImage((url) => insertAtCursor(`\n\n![Describe the image](${url})\n\n`)),
      imath: () => wrap('$', '$', 'x^2'),
      dmath: () => wrap('\n$$\n', '\n$$\n', '\\int_0^\\infty e^{-x^2}\\,dx = \\tfrac{\\sqrt{\\pi}}{2}'),
    };
    $('#toolbar').addEventListener('click', (e) => { const b = e.target.closest('[data-fmt]'); if (b) formats[b.dataset.fmt](); });
    el.content.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); formats.bold(); }
      else if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); formats.italic(); }
      else if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); formats.link(); }
      else if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); insertAtCursor('  '); }
    });

    /* ----- save ----- */
    let saving = false;
    async function save() {
      if (saving) return;
      const title = el.title.value.trim();
      const content = el.content.value.trim();
      if (!title || !content) { toast('Add a title and some content first', true); (title ? el.content : el.title).focus(); return; }
      saving = true;
      const btn = $('#save');
      const label = btn.textContent;
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Saving…';
      const payload = { title, content, summary: el.summary.value.trim(), tags: el.tags.value, coverImage: cover, published: el.status.value === '1', discussion: $('#f-discussion').value, featured: $('#f-featured').value === '1' };
      if (allCats && allCats.length) payload.categories = [...$('#f-cats').querySelectorAll('input:checked')].map((i) => i.value);
      try {
        const res = currentId
          ? await api(`/api/blogs/${encodeURIComponent(currentId)}`, { method: 'PUT', json: payload })
          : await api('/api/blogs', { method: 'POST', json: payload });
        currentId = res.post.id;
        dirty = false; window.onbeforeunload = null; el.dirty.textContent = 'Saved';
        history.replaceState(null, '', `#edit/${encodeURIComponent(currentId)}`);
        toast(payload.published ? 'Saved and published' : 'Draft saved');
        btn.textContent = 'Save changes';
      } catch (err) {
        if (err instanceof AuthError) return handleFatal(err);
        toast(err.message, true);
        btn.textContent = label;
      } finally { saving = false; btn.disabled = false; }
    }
    $('#save').addEventListener('click', save);
    document.addEventListener('keydown', function onKey(e) {
      if (!document.body.contains($('#save'))) { document.removeEventListener('keydown', onKey); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    });

    /* ----- navigation ----- */
    async function leave() {
      if (dirty && !(await confirmDialog('Discard changes?', 'You have unsaved changes that will be lost.', 'Discard'))) return;
      dirty = false; window.onbeforeunload = null; location.hash = '';
    }
    $('#back').addEventListener('click', leave);
    $('#cancel').addEventListener('click', leave);
    $('#signout').addEventListener('click', async () => {
      if (dirty && !(await confirmDialog('Sign out?', 'You have unsaved changes that will be lost.', 'Sign out'))) return;
      dirty = false; window.onbeforeunload = null; signOut();
    });
    $('#mtabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pane]');
      if (!b) return;
      $('#grid').dataset.pane = b.dataset.pane;
      $('#mtabs').querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
      if (b.dataset.pane === 'preview') drawPreview();
    });

    drawCover(); drawPreview();
    if (!id) el.title.focus();
  }

  /* ==========================================================================
     Categories
     ========================================================================== */
  const catIconSvg = (k) => (window.SPBlogIcons && window.SPBlogIcons.category[k]) || '';

  async function showCategories() {
    document.title = 'Categories | Dashboard';
    window.onbeforeunload = null;
    app.innerHTML = `<div class="admin-shell">${barHtml('Categories', '', 'categories')}<div class="blog-loading">Loading…</div></div>`;
    let data;
    try { data = await api('/api/admin/categories'); } catch (err) { return handleFatal(err); }
    const list = data.categories;

    const rows = list.map((c, i) => `
      <div class="cat-row" data-id="${escapeHtml(c.id)}">
        <span class="cat-ico">${catIconSvg(c.icon)}</span>
        <div class="t"><strong>${escapeHtml(c.name)}</strong>
          <span>${escapeHtml(c.description || 'No description')}</span>
          <span class="row-cats">${c.published} published${c.drafts ? ` · ${c.drafts} draft${c.drafts === 1 ? '' : 's'}` : ''}${c.published ? '' : ' · hidden on /blog until it has a published post'}${c.matchTags && c.matchTags.length ? ` · auto-matches tags: ${escapeHtml(c.matchTags.join(', '))}` : ''}</span></div>
        <div class="row-actions">
          <button class="icon-btn" data-act="up" aria-label="Move ${escapeHtml(c.name)} up"${i === 0 ? ' disabled' : ''}>↑</button>
          <button class="icon-btn" data-act="down" aria-label="Move ${escapeHtml(c.name)} down"${i === list.length - 1 ? ' disabled' : ''}>↓</button>
          <a class="icon-btn" href="/blog?category=${encodeURIComponent(c.id)}" target="_blank" rel="noopener">View</a>
          <button class="icon-btn" data-act="edit">Edit</button>
          <button class="icon-btn danger" data-act="delete">Delete</button>
        </div>
      </div>`).join('');

    app.innerHTML = `
      <div class="admin-shell">
        ${barHtml('Categories', `
          <a class="btn-secondary" href="/blog" target="_blank" rel="noopener">View blog</a>
          <button class="btn-primary" id="new-cat"${data.available ? '' : ' disabled'}>+ New category</button>
          <button class="btn-secondary" id="signout">Sign out</button>`, 'categories')}
        ${data.available ? '' : `<div class="panel warn-panel" role="alert"><strong>Categories are read-only right now.</strong> The <code>blog_categories</code> table was not found in Supabase. Run <code>supabase/migrations/20261209000000_blog_categories.sql</code> in the Supabase SQL editor, then reload this page. Until then /blog uses the starter categories.</div>`}
        ${data.orphans && data.orphans.posts ? `<div class="panel warn-panel soft" role="status"><strong>${data.orphans.posts} post${data.orphans.posts === 1 ? '' : 's'} still reference${data.orphans.posts === 1 ? 's' : ''} deleted categor${data.orphans.ids.length === 1 ? 'y' : 'ies'}</strong> (${escapeHtml(data.orphans.ids.join(', '))}). They are already ignored on /blog; cleaning up removes the stale ids and changes nothing else. <button class="icon-btn" id="reconcile">Clean up</button></div>` : ''}
        <p class="help-line cat-intro">Categories are the editorial groupings shown under “Browse by category” on /blog. Assign them to posts in the post editor. <em>Auto-match tags</em> only apply to older posts that have never been given categories explicitly.</p>
        <div class="panel post-table cat-table">
          ${list.length ? rows : '<div class="empty-panel"><strong>No categories yet</strong>Create one to start grouping posts on /blog.</div>'}
        </div>
      </div>`;
    $('#signout').addEventListener('click', signOut);
    const rec = $('#reconcile');
    if (rec) rec.addEventListener('click', async () => {
      rec.disabled = true;
      try { const r = await api('/api/admin/categories/reconcile', { method: 'POST' }); toast(`Cleaned up ${r.postsUpdated} post${r.postsUpdated === 1 ? '' : 's'}`); showCategories(); }
      catch (err) { rec.disabled = false; handleFatal(err); }
    });
    $('#new-cat').addEventListener('click', () => categoryDialog(null, data.icons).then((ok) => ok && showCategories()));
    $('.cat-table').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || b.disabled) return;
      const id = b.closest('.cat-row').dataset.id;
      const cat = list.find((c) => c.id === id);
      const act = b.dataset.act;
      try {
        if (act === 'edit') { if (await categoryDialog(cat, data.icons)) showCategories(); return; }
        if (act === 'delete') {
          const used = cat.published + cat.drafts;
          if (!(await confirmDialog(`Delete “${cat.name}”?`, `${used ? `It is removed from ${used} post${used === 1 ? '' : 's'}; their content, tags and status are unchanged. ` : ''}This cannot be undone.`, 'Delete'))) return;
          const r = await api(`/api/admin/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
          toast(r.cleanupPending ? r.warning : `Category deleted${r.postsUpdated ? ` and removed from ${r.postsUpdated} post${r.postsUpdated === 1 ? '' : 's'}` : ''}`, Boolean(r.cleanupPending));
          showCategories(); return;
        }
        // reorder: renumber everything 1..n in the new order, saving only what changed
        const ids = list.map((c) => c.id);
        const i = ids.indexOf(id);
        const j = act === 'up' ? i - 1 : i + 1;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        for (let k = 0; k < ids.length; k += 1) {
          const c = list.find((x) => x.id === ids[k]);
          if (c.order !== k + 1) await api(`/api/admin/categories/${encodeURIComponent(c.id)}`, { method: 'PUT', json: { order: k + 1 } });
        }
        toast('Order saved'); showCategories();
      } catch (err) { handleFatal(err); }
    });
  }

  /** Create / edit form in a modal dialog. Resolves true when something was saved. */
  function categoryDialog(cat, icons) {
    return new Promise((resolve) => {
      const d = document.createElement('dialog');
      d.className = 'confirm cat-dialog';
      d.setAttribute('aria-labelledby', 'cat-dlg-h');
      d.innerHTML = `<form method="dialog" novalidate>
          <h3 id="cat-dlg-h">${cat ? 'Edit category' : 'New category'}</h3>
          <div class="field"><label for="c-name">Name</label><input class="input" id="c-name" maxlength="40" required placeholder="e.g. Distributed Systems" /></div>
          <div class="field"><label for="c-desc">Description <small>(optional)</small></label><input class="input" id="c-desc" maxlength="200" placeholder="One line shown on the category tile" /></div>
          <fieldset class="field icon-pick"><legend>Icon <small>(optional)</small></legend>
            <label class="icon-opt"><input type="radio" name="c-icon" value="" /><span title="No icon">—</span></label>
            ${icons.map((k) => `<label class="icon-opt"><input type="radio" name="c-icon" value="${k}" /><span title="${k}">${catIconSvg(k)}<span class="sr-only">${k}</span></span></label>`).join('')}
          </fieldset>
          <div class="field"><label for="c-tags">Auto-match tags <small>(optional, comma separated)</small></label><input class="input" id="c-tags" placeholder="CUDA, GPU" />
            <p class="help-line">Only used for posts that have never had categories set in the editor.</p></div>
          <p class="cat-err" role="alert"></p>
          <div class="row"><button type="button" class="btn-secondary btn-sm" value="cancel">Cancel</button><button type="submit" class="btn-primary btn-sm" value="save">${cat ? 'Save' : 'Create'}</button></div>
        </form>`;
      document.body.appendChild(d);
      const f = d.querySelector('form');
      d.querySelector('#c-name').value = cat ? cat.name : '';
      d.querySelector('#c-desc').value = cat ? cat.description || '' : '';
      d.querySelector('#c-tags').value = cat ? (cat.matchTags || []).join(', ') : '';
      const radio = d.querySelector(`input[name="c-icon"][value="${cat && icons.includes(cat.icon) ? cat.icon : ''}"]`);
      if (radio) radio.checked = true;
      let saved = false;
      d.querySelector('[value="cancel"]').addEventListener('click', () => d.close());
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = d.querySelector('.cat-err');
        const name = d.querySelector('#c-name').value.trim();
        if (!name) { err.textContent = 'Give the category a name.'; d.querySelector('#c-name').focus(); return; }
        const body = { name, description: d.querySelector('#c-desc').value.trim(), icon: (d.querySelector('input[name="c-icon"]:checked') || {}).value || '', matchTags: d.querySelector('#c-tags').value };
        const btn = d.querySelector('[type="submit"]');
        btn.disabled = true;
        try {
          if (cat) await api(`/api/admin/categories/${encodeURIComponent(cat.id)}`, { method: 'PUT', json: body });
          else await api('/api/admin/categories', { method: 'POST', json: body });
          saved = true; toast(cat ? 'Category saved' : 'Category created'); d.close();
        } catch (ex) {
          btn.disabled = false;
          if (ex instanceof AuthError) { d.close(); handleFatal(ex); return; }
          err.textContent = ex.message;
        }
      });
      d.addEventListener('close', () => { d.remove(); resolve(saved); });
      d.showModal();
      d.querySelector('#c-name').focus();
    });
  }

  /* ==========================================================================
     Comments moderation
     ========================================================================== */
  const QUEUES = [['pending', 'Pending'], ['approved', 'Approved'], ['reported', 'Reported'], ['rejected', 'Rejected'], ['deleted', 'Deleted']];
  const REACT_EMOJI = { '+1': '\u{1F44D}', heart: '\u2764\uFE0F', rocket: '\u{1F680}', eyes: '\u{1F440}', tada: '\u{1F389}' };
  const relTime = (iso) => {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
    return fmtDate(iso);
  };

  async function showComments(queue, postFilter) {
    document.title = 'Comments | Dashboard';
    window.onbeforeunload = null;
    app.innerHTML = `
      <div class="admin-shell">
        ${barHtml('Comments', `
          <a class="btn-secondary" href="/blog" target="_blank" rel="noopener">View blog</a>
          <button class="btn-secondary" id="signout">Sign out</button>`, 'comments')}
        <div class="mod-layout">
          <div class="mod-main">
            <div class="mod-tabs" role="tablist" aria-label="Moderation queues" id="mod-tabs">
              ${QUEUES.map(([k, label]) => `<a role="tab" href="#comments/${k}${postFilter ? `/${encodeURIComponent(postFilter)}` : ''}" aria-selected="${k === queue}" data-q="${k}">${label}<span class="n" data-count="${k}"></span></a>`).join('')}
            </div>
            <div class="mod-toolbar">
              <label class="sr-only" for="mod-post">Filter by post</label>
              <select class="select" id="mod-post"><option value="">All posts</option></select>
              <span id="post-mode"></span>
              <span class="spacer"></span>
              <label class="mod-all"><input type="checkbox" id="mod-all" /> Select all</label>
              <div class="mod-bulk" id="mod-bulk" hidden>
                <span id="mod-selected"></span>
                ${queue === 'deleted' || queue === 'rejected' ? '<button class="icon-btn" data-bulk="restore">Restore</button>' : '<button class="icon-btn" data-bulk="approve">Approve</button>'}
                ${queue !== 'rejected' ? '<button class="icon-btn" data-bulk="reject">Reject</button>' : ''}
                ${queue !== 'deleted' ? '<button class="icon-btn danger" data-bulk="delete">Delete</button>' : ''}
              </div>
            </div>
            <div class="panel mod-list" id="mod-list" aria-live="polite"><div class="blog-loading">Loading…</div></div>
            <div class="blog-more"><button type="button" class="btn-secondary" id="mod-more" hidden>Load more</button></div>
          </div>
          <aside class="panel mod-side" aria-label="Discussion settings" id="mod-side"><div class="blog-loading" style="padding:30px 0">Loading…</div></aside>
        </div>
      </div>`;
    $('#signout').addEventListener('click', signOut);

    const listEl = $('#mod-list');
    const selected = new Set();
    let items = [];
    let next = null;

    // counts + post filter + settings run in parallel with the list
    const countsP = api(`/api/admin/comments/counts${postFilter ? `?post=${encodeURIComponent(postFilter)}` : ''}`).then((r) => {
      for (const [k, n] of Object.entries(r.counts)) { const c = app.querySelector(`[data-count="${k}"]`); if (c) c.textContent = n ? ` ${n}` : ''; }
    }).catch(() => {});
    refreshPendingBadge();
    api('/api/admin/blogs').then(({ posts }) => {
      const sel = $('#mod-post');
      if (!sel) return;
      sel.innerHTML = `<option value="">All posts</option>${posts.map((p) => `<option value="${escapeHtml(p.id)}"${p.id === postFilter ? ' selected' : ''}>${escapeHtml(p.title)}</option>`).join('')}`;
      const current = posts.find((p) => p.id === postFilter);
      if (current) drawPostMode(current);
    }).catch(() => {});
    $('#mod-post').addEventListener('change', (e) => { location.hash = `#comments/${queue}${e.target.value ? `/${encodeURIComponent(e.target.value)}` : ''}`; });

    function drawPostMode(p) {
      const mode = p.discussion || 'open';
      $('#post-mode').innerHTML = `<label class="mode-pick">Discussion <select class="select" id="mode-sel" aria-label="Discussion mode for this post">
        <option value="open"${mode === 'open' ? ' selected' : ''}>Open</option><option value="closed"${mode === 'closed' ? ' selected' : ''}>Closed</option><option value="hidden"${mode === 'hidden' ? ' selected' : ''}>Hidden</option></select></label>`;
      $('#mode-sel').addEventListener('change', async (e) => {
        try { await api(`/api/admin/blogs/${encodeURIComponent(p.id)}/discussion`, { method: 'PUT', json: { mode: e.target.value } }); toast(`Discussion ${e.target.value} for this post`); }
        catch (err) { handleFatal(err); }
      });
    }

    async function drawSettings() {
      const side = $('#mod-side');
      try {
        const r = await api('/api/admin/discussion/settings');
        const row = (key, title, desc) => `<label class="switch-row"><span><strong>${title}</strong><small>${desc}</small></span>
          <input type="checkbox" role="switch" data-setting="${key}"${r.settings[key] ? ' checked' : ''} /></label>`;
        side.innerHTML = `
          <h2>Settings</h2>
          ${row('enabled', 'Discussions on', 'Turn off to pause new comments site-wide. Existing comments stay readable.')}
          ${row('guestMode', 'Guest comments', 'Let readers comment without GitHub. Always moderated and rate limited.')}
          ${row('autoApproveTrusted', 'Auto-approve trusted', 'Publish comments from members you marked as trusted without review.')}
          <h2>Status</h2>
          <dl class="mod-status">
            <dt>GitHub sign-in</dt><dd class="${r.github ? 'on' : 'off'}">${r.github ? 'Configured' : 'Not configured'}</dd>
            <dt>Turnstile</dt><dd class="${r.turnstile ? 'on' : 'off'}">${r.turnstile ? 'On for guests' : 'Off'}</dd>
            <dt>Storage</dt><dd>${escapeHtml(r.storage)}</dd>
          </dl>
          <p class="help-line">All new comments wait here for review unless they come from you or a trusted member. Edits to approved comments are reviewed too; readers keep seeing the approved text meanwhile.</p>`;
        side.addEventListener('change', async (e) => {
          const box = e.target.closest('[data-setting]');
          if (!box) return;
          box.disabled = true;
          try { await api('/api/admin/discussion/settings', { method: 'PUT', json: { [box.dataset.setting]: box.checked } }); toast('Setting saved'); }
          catch (err) { box.checked = !box.checked; handleFatal(err); }
          finally { box.disabled = false; }
        });
      } catch (err) { side.innerHTML = '<p class="help-line">Settings unavailable.</p>'; if (err instanceof AuthError) handleFatal(err); }
    }
    drawSettings();

    function actionsFor(it) {
      const a = [];
      const btn = (act, label, cls = '') => `<button class="icon-btn ${cls}" data-act="${act}">${label}</button>`;
      if (queue === 'pending') {
        if (it.status === 'pending') a.push(btn('approve', 'Approve', 'ok'), btn('reject', 'Reject'), btn('delete', 'Delete', 'danger'));
        else a.push(btn('approve', 'Approve edit', 'ok'), btn('reject-edit', 'Reject edit'));
      } else if (queue === 'approved') {
        if (!it.threadId) a.push(btn(it.pinned ? 'unpin' : 'pin', it.pinned ? 'Unpin' : 'Pin'));
        a.push(btn('reply', 'Reply'), btn('reject', 'Hide'), btn('delete', 'Delete', 'danger'));
      } else if (queue === 'reported') {
        a.push(btn('dismiss-reports', 'Keep', 'ok'), btn('reject', 'Reject'), btn('delete', 'Delete', 'danger'));
      } else if (queue === 'rejected') {
        a.push(btn('approve', 'Approve', 'ok'), btn('delete', 'Move to deleted'), btn('purge', 'Delete forever', 'danger'));
      } else {
        a.push(btn('restore', 'Restore', 'ok'), btn('purge', 'Delete forever', 'danger'));
      }
      if (it.author.userId) {
        a.push('<span class="sep"></span>');
        a.push(btn(it.author.trusted ? 'untrust' : 'trust', it.author.trusted ? 'Untrust author' : 'Trust author'));
        a.push(btn(it.author.banned ? 'unban' : 'ban', it.author.banned ? 'Unblock author' : 'Block author', it.author.banned ? '' : 'danger'));
      }
      return a.join('');
    }

    function itemHtml(it) {
      const au = it.author;
      const av = au.avatar ? `<img class="av" src="${escapeHtml(au.avatar)}" alt="" width="32" height="32" loading="lazy" referrerpolicy="no-referrer" />`
        : `<span class="av mono" aria-hidden="true">${escapeHtml((au.name || '?').slice(0, 1).toUpperCase())}</span>`;
      const name = au.profileUrl ? `<a href="${escapeHtml(au.profileUrl)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(au.name)}</strong></a>` : `<strong>${escapeHtml(au.name)}</strong>`;
      const chips = [
        au.isAuthor ? '<span class="badge author">Author</span>' : '',
        au.kind === 'guest' ? '<span class="badge guest">Guest</span>' : '',
        au.trusted ? '<span class="badge trusted">Trusted</span>' : '',
        au.banned ? '<span class="badge blocked">Blocked</span>' : '',
        it.pinned ? '<span class="badge trusted">Pinned</span>' : '',
        it.pendingHtml ? '<span class="badge pending">Edited, needs review</span>' : '',
      ].join('');
      const reacts = Object.entries(it.reactions || {}).filter(([, n]) => n > 0).map(([k, n]) => `${REACT_EMOJI[k] || k} ${n}`).join(' &nbsp;');
      return `<article class="mod-item" data-id="${escapeHtml(it.id)}">
        <input type="checkbox" class="mod-check" aria-label="Select comment by ${escapeHtml(au.name)}"${selected.has(it.id) ? ' checked' : ''} />
        ${av}
        <div class="mod-body">
          <div class="mod-head">${name}${au.login && au.kind !== 'admin' ? `<span class="muted mono">@${escapeHtml(au.login)}</span>` : ''}${chips}
            <span class="muted">&middot; <time datetime="${escapeHtml(it.createdAt)}" title="${escapeHtml(new Date(it.createdAt).toLocaleString())}">${relTime(it.createdAt)}</time></span>
            ${au.email ? `<span class="muted mono mod-email" title="Private: only visible here">${escapeHtml(au.email)}</span>` : ''}</div>
          <div class="mod-where">on <a href="/blog/${encodeURIComponent(it.postId)}${it.status === 'approved' ? `#comment-${escapeHtml(it.id)}` : '#discussion'}" target="_blank" rel="noopener">${escapeHtml(it.postTitle)}</a>${it.context ? ` &middot; in reply to <strong>${escapeHtml(it.context.author)}</strong>: <span class="excerpt">${escapeHtml(it.context.excerpt)}</span>` : ''}</div>
          ${it.pendingHtml ? `<div class="mod-diff"><div><span class="lbl">Live version</span><div class="cmt-body">${it.html}</div></div><div><span class="lbl">Proposed edit</span><div class="cmt-body">${it.pendingHtml}</div></div></div>` : `<div class="cmt-body">${it.html}</div>`}
          ${it.reports && it.reports.length ? `<ul class="mod-reports">${it.reports.map((r) => `<li><strong>${escapeHtml(r.reason)}</strong>${r.note ? `: ${escapeHtml(r.note)}` : ''} <span class="muted">${relTime(r.createdAt)}</span></li>`).join('')}</ul>` : ''}
          <div class="mod-meta muted">${it.replyCount ? `${it.replyCount} repl${it.replyCount === 1 ? 'y' : 'ies'}` : ''}${reacts ? ` &nbsp;${reacts}` : ''}${it.editedAt ? ' &middot; edited' : ''}${it.deletedBy ? ` &middot; deleted by ${escapeHtml(it.deletedBy)}` : ''}</div>
          <div class="mod-actions">${actionsFor(it)}</div>
          <div class="mod-reply" hidden></div>
        </div>
      </article>`;
    }

    function draw() {
      listEl.innerHTML = items.length ? items.map(itemHtml).join('') : `<div class="empty-panel"><strong>${queue === 'pending' ? 'All caught up' : 'Nothing here'}</strong>${queue === 'pending' ? 'New comments and edits that need review will appear here.' : 'No comments in this queue.'}</div>`;
      $('#mod-more').hidden = !next;
      syncBulk();
    }
    function syncBulk() {
      const n = selected.size;
      $('#mod-bulk').hidden = !n;
      $('#mod-selected').textContent = `${n} selected`;
      $('#mod-all').checked = n > 0 && n === items.length;
    }
    async function loadPage(append) {
      try {
        const q = new URLSearchParams({ queue });
        if (postFilter) q.set('post', postFilter);
        if (append && next) q.set('cursor', next);
        const r = await api(`/api/admin/comments?${q}`);
        items = append ? items.concat(r.items) : r.items;
        next = r.next;
        draw();
      } catch (err) {
        if (err instanceof AuthError) return handleFatal(err);
        listEl.innerHTML = `<div class="empty-panel"><strong>Could not load comments</strong>${escapeHtml(err.message)}</div>`;
      }
    }
    $('#mod-more').addEventListener('click', () => loadPage(true));
    listEl.addEventListener('error', (e) => {
      if (!(e.target instanceof HTMLImageElement) || !e.target.classList.contains('av')) return;
      const span = document.createElement('span');
      span.className = 'av mono';
      span.setAttribute('aria-hidden', 'true');
      span.textContent = (e.target.closest('.mod-item').querySelector('.mod-head strong') || {}).textContent?.slice(0, 1).toUpperCase() || '?';
      e.target.replaceWith(span);
    }, true);

    async function refreshCounts() {
      try {
        const r = await api(`/api/admin/comments/counts${postFilter ? `?post=${encodeURIComponent(postFilter)}` : ''}`);
        for (const [k, n] of Object.entries(r.counts)) { const c = app.querySelector(`[data-count="${k}"]`); if (c) c.textContent = n ? ` ${n}` : ''; }
        refreshPendingBadge();
      } catch { /* ignore */ }
    }

    async function act(it, action, row) {
      try {
        if (action === 'purge') {
          const extra = it.replyCount && !it.threadId ? ` Its ${it.replyCount} repl${it.replyCount === 1 ? 'y is' : 'ies are'} removed too.` : '';
          if (!(await confirmDialog('Delete forever?', `This comment is removed from the database and cannot be restored.${extra}`, 'Delete forever'))) return;
          await api(`/api/admin/comments/${encodeURIComponent(it.id)}`, { method: 'DELETE' });
        } else if (['trust', 'untrust', 'ban', 'unban'].includes(action)) {
          if (action === 'ban' && !(await confirmDialog(`Block ${it.author.name}?`, 'They will no longer be able to comment or react. Their existing comments are unchanged.', 'Block'))) return;
          const patch = action === 'trust' || action === 'untrust' ? { trusted: action === 'trust' } : { banned: action === 'ban' };
          await api(`/api/admin/members/${encodeURIComponent(it.author.userId)}`, { method: 'PATCH', json: patch });
          for (const x of items) if (x.author.userId === it.author.userId) Object.assign(x.author, patch);
          draw();
          toast(action === 'trust' ? 'Author trusted' : action === 'untrust' ? 'Trust removed' : action === 'ban' ? 'Author blocked' : 'Author unblocked');
          return;
        } else if (action === 'reply') {
          openReply(it, row);
          return;
        } else {
          if (action === 'delete' && !(await confirmDialog('Delete this comment?', 'Readers will see a "removed" placeholder if it has replies. You can restore it from Deleted.', 'Delete'))) return;
          await api(`/api/admin/comments/${encodeURIComponent(it.id)}/moderate`, { method: 'POST', json: { action } });
        }
        const stays = (action === 'pin' || action === 'unpin') && queue === 'approved';
        if (stays) { it.pinned = action === 'pin'; draw(); }
        else { items = items.filter((x) => x !== it); selected.delete(it.id); draw(); }
        toast({ approve: 'Approved', reject: 'Rejected', 'reject-edit': 'Edit rejected', delete: 'Deleted', restore: 'Restored', pin: 'Pinned', unpin: 'Unpinned', 'dismiss-reports': 'Reports dismissed', purge: 'Deleted forever' }[action] || 'Saved');
        refreshCounts();
      } catch (err) { handleFatal(err); }
    }

    function openReply(it, row) {
      const box = row.querySelector('.mod-reply');
      if (!box.hidden) { box.querySelector('textarea').focus(); return; }
      box.hidden = false;
      box.innerHTML = `<textarea class="textarea" rows="4" placeholder="Reply as the author (published immediately). Markdown supported." aria-label="Reply as the author"></textarea>
        <div class="row"><button class="btn-secondary btn-sm" data-r="cancel">Cancel</button><button class="btn-primary btn-sm" data-r="send">Publish reply</button></div>`;
      const ta = box.querySelector('textarea');
      ta.focus();
      const send = async () => {
        const content = ta.value.trim();
        if (!content) return ta.focus();
        const b = box.querySelector('[data-r="send"]');
        b.disabled = true; b.innerHTML = '<span class="spinner"></span>Publishing…';
        try {
          await api(`/api/blogs/${encodeURIComponent(it.postId)}/comments`, { method: 'POST', json: { content, replyTo: it.id, asAuthor: true, clientToken: `admin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` } });
          box.hidden = true; box.innerHTML = '';
          toast('Reply published');
          refreshCounts();
        } catch (err) { b.disabled = false; b.textContent = 'Publish reply'; handleFatal(err); }
      };
      box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-r]');
        if (!b) return;
        if (b.dataset.r === 'cancel') { box.hidden = true; box.innerHTML = ''; } else send();
      });
      ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); send(); } });
    }

    listEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const row = b.closest('.mod-item');
      const it = items.find((x) => x.id === row.dataset.id);
      if (it) act(it, b.dataset.act, row);
    });
    listEl.addEventListener('change', (e) => {
      if (!e.target.classList.contains('mod-check')) return;
      const id = e.target.closest('.mod-item').dataset.id;
      if (e.target.checked) selected.add(id); else selected.delete(id);
      syncBulk();
    });
    $('#mod-all').addEventListener('change', (e) => {
      selected.clear();
      if (e.target.checked) items.forEach((x) => selected.add(x.id));
      listEl.querySelectorAll('.mod-check').forEach((c) => { c.checked = e.target.checked; });
      syncBulk();
    });
    $('#mod-bulk').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-bulk]');
      if (!b || !selected.size) return;
      const action = b.dataset.bulk;
      if (action === 'delete' && !(await confirmDialog(`Delete ${selected.size} comments?`, 'They can be restored from Deleted.', 'Delete'))) return;
      try {
        const r = await api('/api/admin/comments/bulk', { method: 'POST', json: { ids: [...selected], action } });
        const okIds = new Set(r.results.filter((x) => x.ok).map((x) => x.id));
        items = items.filter((x) => !okIds.has(x.id));
        selected.clear();
        draw();
        const failed = r.results.length - okIds.size;
        toast(failed ? `${okIds.size} updated, ${failed} could not be changed` : `${okIds.size} updated`, failed > 0);
        refreshCounts();
      } catch (err) { handleFatal(err); }
    });

    await Promise.all([loadPage(false), countsP]);
  }

  /* ==========================================================================
     Boot / routing
     ========================================================================== */
  function handleFatal(err) {
    if (err instanceof AuthError) { boot(err.message); return; }
    toast(err.message || 'Something went wrong', true);
  }

  async function boot(notice) {
    let status;
    try { status = await api('/api/auth/status'); }
    catch { app.innerHTML = '<div class="blog-empty-state">Could not reach the server. Please refresh.</div>'; return; }
    if (!status.authenticated) return showLogin(status, typeof notice === 'string' ? notice : '');
    route();
  }

  function route() {
    const h = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (h === 'new') return showEditor(null);
    if (h === 'categories') return showCategories();
    const cm = h.match(/^comments(?:\/(pending|approved|reported|rejected|deleted))?(?:\/([A-Za-z0-9_-]+))?$/);
    if (cm) return showComments(cm[1] || 'pending', cm[2] || '');
    const m = h.match(/^edit\/([A-Za-z0-9_-]+)$/);
    if (m) return showEditor(m[1]);
    return showDashboard();
  }

  window.addEventListener('hashchange', () => { if (!$('.auth-card')) route(); });
  boot();
})();
