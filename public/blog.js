(function () {
  'use strict';
  const root = document.getElementById('blog-root');
  const { render, escapeHtml } = window.SPMarkdown;

  const fmtDate = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  };
  const tagClass = (i) => ['tag-cyan', 'tag-crimson', 'tag-emerald', 'tag-slate'][i % 4];
  const tagsHtml = (tags) => (tags && tags.length
    ? `<div class="tags">${tags.map((t, i) => `<span class="tag ${tagClass(i)}">${escapeHtml(t)}</span>`).join('')}</div>` : '');

  async function getJson(url) {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }

  /* ---------------- Listing ---------------- */
  async function showList() {
    document.title = 'Blog | Sarthak Panda';
    let posts;
    try {
      posts = (await getJson('/api/blogs')).posts;
    } catch {
      root.innerHTML = '<div class="blog-empty-state">Could not load posts right now. Please refresh in a moment.</div>';
      return;
    }

    const allTags = [...new Set(posts.flatMap((p) => p.tags || []))].sort((a, b) => a.localeCompare(b));
    const state = { q: '', tag: '' };

    root.innerHTML = `
      <section class="blog-hero fade-in">
        <div class="blog-eyebrow">Notes &amp; Writing</div>
        <h1>Blog</h1>
        <p>Write-ups on systems, kernels, GPUs and applied GenAI: what I built, what broke, and what I learned.</p>
      </section>
      <div class="blog-toolbar fade-in">
        <label class="blog-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input type="search" id="blog-q" placeholder="Search posts" aria-label="Search posts" autocomplete="off" />
        </label>
        <div class="chip-row" id="blog-chips"></div>
      </div>
      <div class="post-grid" id="post-grid"></div>`;

    const grid = document.getElementById('post-grid');
    const chips = document.getElementById('blog-chips');

    const drawChips = () => {
      chips.innerHTML = allTags.map((t) => `<button type="button" class="chip${state.tag === t ? ' on' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('');
    };
    const drawGrid = () => {
      const q = state.q.trim().toLowerCase();
      const list = posts.filter((p) =>
        (!state.tag || (p.tags || []).includes(state.tag)) &&
        (!q || `${p.title} ${p.summary} ${(p.tags || []).join(' ')}`.toLowerCase().includes(q)));
      if (!list.length) {
        grid.innerHTML = `<div class="blog-empty-state" style="grid-column:1/-1">${posts.length ? 'No posts match your search.' : 'No posts yet. Check back soon.'}</div>`;
        return;
      }
      grid.innerHTML = list.map((p, i) => `
        <a class="card spotlight post-card fade-in" style="animation-delay:${Math.min(i, 8) * 40}ms" href="/blog/${encodeURIComponent(p.id)}">
          ${p.coverImage ? `<img class="post-cover" src="${escapeHtml(p.coverImage)}" alt="" loading="lazy" />` : ''}
          <div class="post-card-body">
            <div class="post-meta"><span>${fmtDate(p.createdAt)}</span><span>&bull;</span><span>${escapeHtml(p.readTime || '')}</span></div>
            <h2>${escapeHtml(p.title)}</h2>
            <p>${escapeHtml(p.summary || '')}</p>
            ${tagsHtml(p.tags)}
          </div>
        </a>`).join('');
      if (window.initSpotlights) window.initSpotlights();
    };

    chips.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tag]');
      if (!b) return;
      state.tag = state.tag === b.dataset.tag ? '' : b.dataset.tag;
      drawChips(); drawGrid();
    });
    document.getElementById('blog-q').addEventListener('input', (e) => { state.q = e.target.value; drawGrid(); });
    drawChips(); drawGrid();
  }

  /* ---------------- Article ---------------- */
  async function showPost(id) {
    let post;
    try {
      post = (await getJson(`/api/blogs/${encodeURIComponent(id)}`)).post;
    } catch {
      root.innerHTML = '<div class="blog-empty-state">This post could not be found. <a href="/blog" style="color:var(--cyan)">Back to all posts</a></div>';
      return;
    }
    document.title = `${post.title} | Sarthak Panda`;

    const body = render(post.content);
    root.innerHTML = `
      <div class="article-layout" id="article-layout">
        <article class="article-col fade-in">
          <a class="back-link" href="/blog">&larr; All posts</a>
          <header class="article-head">
            <div class="post-meta"><span>${fmtDate(post.createdAt)}</span><span>&bull;</span><span>${escapeHtml(post.readTime || '')}</span>${post.published === false ? '<span class="tag tag-crimson">Draft</span>' : ''}</div>
            <h1>${escapeHtml(post.title)}</h1>
            ${post.summary ? `<p class="article-lede">${escapeHtml(post.summary)}</p>` : ''}
            ${tagsHtml(post.tags)}
            <div class="article-actions" id="article-actions">
              <button type="button" class="btn-secondary" id="copy-link">Copy link</button>
            </div>
          </header>
          ${post.coverImage ? `<img class="article-cover" src="${escapeHtml(post.coverImage)}" alt="" />` : ''}
          <div class="prose" id="prose">${body}</div>
        </article>
        <aside class="toc hidden" id="toc" aria-label="On this page"></aside>
      </div>`;

    // copy link
    const copyBtn = document.getElementById('copy-link');
    copyBtn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(location.href); copyBtn.textContent = 'Link copied'; }
      catch { copyBtn.textContent = 'Press Ctrl+C to copy the URL'; }
      setTimeout(() => { copyBtn.textContent = 'Copy link'; }, 1800);
    });

    // table of contents
    const heads = [...document.querySelectorAll('#prose h2, #prose h3')];
    if (heads.length >= 3) {
      const toc = document.getElementById('toc');
      toc.innerHTML = `<h4>On this page</h4>${heads.map((h) => `<a href="#${h.id}" class="${h.tagName === 'H3' ? 'sub' : ''}">${escapeHtml(h.textContent)}</a>`).join('')}`;
      toc.classList.remove('hidden');
      document.getElementById('article-layout').classList.add('has-toc');
      const links = [...toc.querySelectorAll('a')];
      const io = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            links.forEach((l) => l.classList.toggle('on', l.getAttribute('href') === `#${en.target.id}`));
          }
        }
      }, { rootMargin: '-80px 0px -70% 0px' });
      heads.forEach((h) => io.observe(h));
    }

    // owner shortcut (only when signed in)
    try {
      const s = await getJson('/api/auth/status');
      if (s.authenticated) {
        const a = document.createElement('a');
        a.className = 'btn-primary';
        a.href = `/admin#edit/${encodeURIComponent(post.id)}`;
        a.textContent = 'Edit post';
        document.getElementById('article-actions').appendChild(a);
      }
    } catch { /* ignore */ }
  }

  const m = location.pathname.match(/^\/blog\/([^/]+)\/?$/);
  if (m) showPost(decodeURIComponent(m[1])); else showList();
})();
