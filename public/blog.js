(function () {
  'use strict';
  const root = document.getElementById('blog-root');
  const { render, escapeHtml } = window.SPMarkdown;
  const ICONS = window.SPBlogIcons || { category: {}, ui: {} };
  const UI = ICONS.ui;
  const catIcon = (key) => ICONS.category[key] || ICONS.category.book || '';

  const fmtDate = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  };
  const commentIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg>';
  const commentsLabel = (n) => `${n} comment${n === 1 ? '' : 's'}`;
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const tagClass = (i) => ['tag-cyan', 'tag-crimson', 'tag-emerald', 'tag-slate'][i % 4];
  const tagsHtml = (tags) => (tags && tags.length
    ? `<div class="tags">${tags.map((t, i) => `<span class="tag ${tagClass(i)}">${escapeHtml(t)}</span>`).join('')}</div>` : '');
  const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Data the server embedded in the page, so the first paint needs no extra round trip.
  let boot = null;
  try { boot = JSON.parse(document.getElementById('blog-boot').textContent); } catch { /* fetch instead */ }

  async function getJson(url, signal) {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }

  /* ==========================================================================
     Discovery page (/blog)
     ========================================================================== */
  const HOME_PAGE = 6;
  const RESULTS_PAGE = 12;
  const ACCENTS = ['cyan', 'crimson', 'emerald'];

  async function showList() {
    document.title = 'Blog | Sarthak Panda';
    let discover = boot && boot.discover ? boot.discover : null;
    let latest = boot && boot.latest ? boot.latest : null;
    boot = null;
    if (!discover) {
      root.innerHTML = '<div class="blog-loading">Loading…</div>';
      try {
        discover = await getJson('/api/blog/discover');
        latest = await getJson(`/api/blogs?limit=${HOME_PAGE}&exclude=${encodeURIComponent(discover.featured.map((p) => p.id).join(','))}`);
      } catch {
        root.innerHTML = `<div class="blog-empty-state">Could not load posts right now. <button type="button" class="bx-link" id="bx-retry">Try again</button></div>`;
        document.getElementById('bx-retry').addEventListener('click', () => showList());
        return;
      }
    }

    const cats = discover.categories;
    const catById = new Map(cats.map((c, i) => [c.id, { ...c, accent: ACCENTS[i % ACCENTS.length] }]));
    const featuredIds = discover.featured.map((p) => p.id);

    const st = {
      q: '', category: '', tag: '', view: '',
      home: { posts: latest.posts, next: latest.next, total: latest.total, busy: false },
      res: { posts: [], next: null, total: 0, loading: false, error: false },
      seq: 0, ctrl: null,
    };
    const isFiltering = () => Boolean(st.q.trim() || st.category || st.tag || st.view === 'all');

    /* ----- URL state ----- */
    function readUrl() {
      const sp = new URLSearchParams(location.search);
      st.q = (sp.get('q') || '').slice(0, 120);
      st.category = catById.has(sp.get('category')) ? sp.get('category') : '';
      st.tag = sp.get('tag') || '';
      st.view = sp.get('view') === 'all' ? 'all' : '';
    }
    function urlFor() {
      const sp = new URLSearchParams();
      if (st.q.trim()) sp.set('q', st.q.trim());
      if (st.category) sp.set('category', st.category);
      if (st.tag) sp.set('tag', st.tag);
      if (st.view === 'all' && !st.q.trim() && !st.category && !st.tag) sp.set('view', 'all');
      const qs = sp.toString();
      return `/blog${qs ? `?${qs}` : ''}`;
    }
    function syncUrl(push) {
      const url = urlFor();
      if (url === location.pathname + location.search) return;
      history[push ? 'pushState' : 'replaceState']({ bx: 1 }, '', url);
    }

    /* ----- building blocks ----- */
    const metaHtml = (p) => `<div class="bx-meta">
        <span>${UI.clock || ''}${escapeHtml(p.readTime || '')}</span>
        <span><time datetime="${escapeHtml(p.createdAt)}">${fmtDate(p.createdAt)}</time></span>
        ${p.commentCount ? `<span aria-label="${commentsLabel(p.commentCount)}">${commentIcon}${p.commentCount}</span>` : ''}
      </div>`;
    const catLabels = (p, max = 2) => {
      const names = (p.categories || []).map((id) => catById.get(id)).filter(Boolean).slice(0, max);
      return names.length ? `<div class="bx-cats">${names.map((c) => `<span class="bx-cat-label acc-${c.accent}">${escapeHtml(c.name)}</span>`).join('')}</div>` : '';
    };
    const media = (p, cls) => {
      const c = (p.categories || []).map((id) => catById.get(id)).find(Boolean);
      return p.coverImage
        ? `<img class="${cls}" src="${escapeHtml(p.coverImage)}" alt="" loading="lazy" decoding="async" />`
        : `<div class="${cls} bx-ph acc-${c ? c.accent : 'cyan'}" aria-hidden="true">${catIcon(c && c.icon)}</div>`;
    };
    const href = (p) => `/blog/${encodeURIComponent(p.id)}`;

    function highlight(text, terms) {
      const raw = String(text || '');
      if (!terms.length) return escapeHtml(raw);
      const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
      return raw.split(re).map((part, i) => (i % 2 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part))).join('');
    }

    /** Horizontal list card used for Latest and for search / filter results. */
    function rowCard(p, i, terms = []) {
      return `<article class="bx-row card spotlight fade-in" style="animation-delay:${Math.min(i, 8) * 35}ms" data-id="${escapeHtml(p.id)}">
          <div class="bx-row-media">${media(p, 'bx-row-img')}</div>
          <div class="bx-row-body">
            ${catLabels(p)}
            <h3><a class="bx-stretch" href="${href(p)}">${highlight(p.title, terms)}</a></h3>
            <p class="bx-row-sum">${highlight(p.summary, terms)}</p>
            ${terms.length && p.tags && p.tags.length ? `<div class="bx-row-tags">${p.tags.map((t) => `<span>#${highlight(t, terms)}</span>`).join('')}</div>` : ''}
            ${metaHtml(p)}
          </div>
        </article>`;
    }
    /** Compact vertical card used inside horizontal shelves. */
    function shelfCard(p) {
      return `<article class="bx-tile card spotlight" data-id="${escapeHtml(p.id)}">
          ${media(p, 'bx-tile-img')}
          <div class="bx-tile-body">
            ${catLabels(p, 1)}
            <h3><a class="bx-stretch" href="${href(p)}">${escapeHtml(p.title)}</a></h3>
            ${metaHtml(p)}
          </div>
        </article>`;
    }

    function heroHtml() {
      const list = discover.featured;
      if (!list.length) return '';
      const curated = discover.featuredMode === 'curated';
      const slides = list.map((p, i) => `
          <article class="bx-slide" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${list.length}: ${escapeHtml(p.title)}" data-id="${escapeHtml(p.id)}">
            <div class="bx-slide-text">
              <div class="bx-slide-top"><span class="bx-badge">${curated ? `${UI.star || ''}Featured` : 'Newest'}</span>${catLabels(p, 3)}</div>
              <h2><a href="${href(p)}">${escapeHtml(p.title)}</a></h2>
              ${p.summary ? `<p>${escapeHtml(p.summary)}</p>` : ''}
              ${tagsHtml((p.tags || []).slice(0, 4))}
              <div class="bx-slide-foot">
                <a class="btn-primary bx-cta" href="${href(p)}" tabindex="-1" aria-hidden="true">Read article ${UI.arrowRight || ''}</a>
                ${metaHtml(p)}
              </div>
            </div>
            <a class="bx-slide-media" href="${href(p)}" tabindex="-1" aria-hidden="true">${media(p, 'bx-slide-img')}</a>
          </article>`).join('');
      const controls = list.length > 1 ? `
          <div class="bx-hero-controls">
            <div class="bx-dots" role="group" aria-label="Choose featured article">${list.map((p, i) => `<button type="button" class="bx-dot" data-go="${i}" aria-label="Show ${escapeHtml(p.title)}"${i === 0 ? ' aria-current="true"' : ''}></button>`).join('')}</div>
            <span class="bx-hero-count" aria-hidden="true"><b id="bx-hero-i">01</b> / ${String(list.length).padStart(2, '0')}</span>
            <button type="button" class="bx-icon-btn" data-step="-1" aria-label="Previous featured article">${UI.chevronLeft || '&lsaquo;'}</button>
            <button type="button" class="bx-icon-btn" data-step="1" aria-label="Next featured article">${UI.chevronRight || '&rsaquo;'}</button>
          </div>` : '';
      return `<section class="bx-hero card fade-in" id="bx-featured" aria-roledescription="carousel" aria-label="${curated ? 'Featured articles' : 'Newest article'}">
          <div class="bx-hero-track" id="bx-hero-track">${slides}</div>${controls}
        </section>`;
    }

    function categoriesHtml(compact) {
      if (!cats.length) return '';
      const tiles = cats.map((c) => {
        const acc = catById.get(c.id).accent;
        const on = st.category === c.id;
        return `<button type="button" class="bx-cat acc-${acc}${on ? ' on' : ''}" data-category="${escapeHtml(c.id)}" aria-pressed="${on}">
            <span class="bx-cat-icon">${catIcon(c.icon)}</span>
            <span class="bx-cat-text"><span class="bx-cat-name">${escapeHtml(c.name)}</span><span class="bx-cat-count">${plural(c.count, 'article')}</span></span>
            ${!compact && c.description ? `<span class="bx-cat-desc">${escapeHtml(c.description)}</span>` : ''}
          </button>`;
      }).join('');
      if (compact) return `<div class="bx-scroller bx-cat-strip" role="group" aria-label="Filter by category">${tiles}</div>`;
      return `<section class="bx-sec" id="bx-categories" aria-labelledby="bx-cat-h">
          <div class="bx-sec-head"><div><h2 id="bx-cat-h">Browse by category</h2><p>Pick a lane. Articles can sit in more than one.</p></div></div>
          <div class="bx-cat-grid bx-scroller" role="group" aria-label="Categories">${tiles}</div>
        </section>`;
    }

    function topicsHtml(list, { compact = false, limit = 0 } = {}) {
      const tags = limit ? list.slice(0, limit) : list;
      if (!tags.length) return '';
      const chips = tags.map((t) => `<button type="button" class="bx-topic${st.tag === t.name ? ' on' : ''}" data-tag="${escapeHtml(t.name)}" aria-pressed="${st.tag === t.name}"><span class="bx-hash" aria-hidden="true">#</span>${escapeHtml(t.name)}<span class="bx-topic-n" aria-label="${plural(t.count, 'article')}">${t.count}</span></button>`).join('');
      return compact ? `<div class="bx-scroller bx-topic-strip" role="group" aria-label="Filter by topic">${chips}</div>` : chips;
    }

    function latestHtml() {
      if (!st.home.posts.length) return '';
      const others = discover.total - featuredIds.length;
      return `<section class="bx-sec" id="bx-latest" aria-labelledby="bx-latest-h">
          <div class="bx-sec-head">
            <div><h2 id="bx-latest-h">Latest</h2><p>${featuredIds.length ? 'Recent writing, newest first.' : 'Everything, newest first.'}</p></div>
            ${discover.total > 1 ? `<button type="button" class="bx-link" data-view-all>View all ${plural(discover.total, 'article')} ${UI.arrowRight || ''}</button>` : ''}
          </div>
          <div class="bx-row-grid" id="bx-latest-list">${st.home.posts.map((p, i) => rowCard(p, i)).join('')}</div>
          <div class="blog-more"><button type="button" class="btn-secondary" id="bx-latest-more"${st.home.next ? '' : ' hidden'}>Show more <span class="bx-more-n">(${Math.max(0, others - st.home.posts.length)} more)</span></button></div>
        </section>`;
    }

    function sectionsHtml() {
      return discover.sections.map((s) => `
        <section class="bx-sec" aria-labelledby="bx-s-${escapeHtml(s.id)}">
          <div class="bx-sec-head">
            <div><h2 id="bx-s-${escapeHtml(s.id)}">${escapeHtml(s.title)}</h2>${s.description ? `<p>${escapeHtml(s.description)}</p>` : ''}</div>
            ${s.category ? `<button type="button" class="bx-link" data-category="${escapeHtml(s.category)}">See all ${UI.arrowRight || ''}</button>` : ''}
          </div>
          <div class="bx-shelf bx-scroller">${s.posts.map(shelfCard).join('')}</div>
        </section>`).join('');
    }

    function homeHtml() {
      const topics = topicsHtml(discover.tags);
      return `${heroHtml()}
        ${categoriesHtml(false)}
        ${latestHtml()}
        ${sectionsHtml()}
        ${topics ? `<section class="bx-sec" id="bx-topics" aria-labelledby="bx-topics-h">
          <div class="bx-sec-head"><div><h2 id="bx-topics-h">Explore by topic</h2><p>Every tag used across published articles, with how many use it.</p></div></div>
          <div class="bx-topic-cloud">${topics}</div>
        </section>` : ''}
        ${!discover.total ? '<div class="bx-empty"><strong>No articles yet</strong>New writing will show up here as soon as it is published.</div>' : ''}`;
    }

    /* ----- results view ----- */
    function resultsTitle() {
      if (st.q.trim()) return 'Search results';
      if (st.category && st.tag) return `${catById.get(st.category).name} · #${st.tag}`;
      if (st.category) return catById.get(st.category).name;
      if (st.tag) return `#${st.tag}`;
      return 'All articles';
    }
    function activeFiltersHtml() {
      const pills = [];
      if (st.q.trim()) pills.push(`<button type="button" class="bx-pill" data-clear="q" aria-label="Remove search “${escapeHtml(st.q.trim())}”">“${escapeHtml(st.q.trim())}”${UI.close}</button>`);
      if (st.category) pills.push(`<button type="button" class="bx-pill" data-clear="category" aria-label="Remove category ${escapeHtml(catById.get(st.category).name)}">${escapeHtml(catById.get(st.category).name)}${UI.close}</button>`);
      if (st.tag) pills.push(`<button type="button" class="bx-pill" data-clear="tag" aria-label="Remove topic ${escapeHtml(st.tag)}">#${escapeHtml(st.tag)}${UI.close}</button>`);
      return pills.length ? `<div class="bx-pills">${pills.join('')}<button type="button" class="bx-link" data-clear="all">Clear all</button></div>` : '';
    }
    function resultsShellHtml() {
      const cat = st.category && catById.get(st.category);
      return `<section class="bx-results" aria-labelledby="bx-res-h">
          <div class="bx-res-head">
            <button type="button" class="bx-back" data-home>${UI.chevronLeft || ''}Explore</button>
            <h2 id="bx-res-h">${escapeHtml(resultsTitle())}</h2>
            ${cat && cat.description ? `<p class="bx-res-desc">${escapeHtml(cat.description)}</p>` : ''}
            <p class="bx-count" id="bx-count" role="status" aria-live="polite"></p>
            ${activeFiltersHtml()}
          </div>
          <div class="bx-refine">
            ${categoriesHtml(true)}
            ${topicsHtml(discover.tags, { compact: true })}
          </div>
          <div class="bx-res-list" id="bx-res-list"></div>
          <div class="blog-more"><button type="button" class="btn-secondary" id="bx-res-more" hidden>Load more</button></div>
        </section>`;
    }
    function drawResults() {
      const list = document.getElementById('bx-res-list');
      if (!list) return;
      const count = document.getElementById('bx-count');
      const more = document.getElementById('bx-res-more');
      const r = st.res;
      list.setAttribute('aria-busy', r.loading ? 'true' : 'false');
      list.classList.toggle('is-loading', r.loading && r.posts.length > 0);
      if (r.error) {
        count.textContent = '';
        list.innerHTML = '<div class="bx-empty"><strong>Could not load articles</strong>Check your connection and try again.<button type="button" class="btn-secondary" data-retry>Retry</button></div>';
        more.hidden = true;
        return;
      }
      if (r.loading && !r.posts.length) {
        count.textContent = 'Searching…';
        list.innerHTML = Array.from({ length: 3 }, () => '<div class="bx-row bx-skel" aria-hidden="true"><div class="bx-row-media"></div><div class="bx-row-body"><span></span><span></span><span></span></div></div>').join('');
        more.hidden = true;
        return;
      }
      if (r.loading) return; // keep current results visible (dimmed) until the new ones arrive
      count.textContent = r.total ? `${plural(r.total, 'article')}${st.q.trim() ? ` matching “${st.q.trim()}”` : ''}` : '';
      if (!r.posts.length) {
        list.innerHTML = `<div class="bx-empty"><strong>No articles match${st.q.trim() ? ` “${escapeHtml(st.q.trim())}”` : ' these filters'}</strong>
          ${st.q.trim() ? 'Try a shorter or different search term, or ' : 'Try '}removing a filter.
          <button type="button" class="btn-secondary" data-clear="all">Clear filters</button></div>`;
        count.textContent = 'No matches';
      } else {
        const terms = st.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
        list.innerHTML = r.posts.map((p, i) => rowCard(p, i, terms)).join('');
      }
      more.hidden = !r.next;
      if (window.initSpotlights) window.initSpotlights();
    }

    function apiUrl({ before = '', limit = RESULTS_PAGE } = {}) {
      const sp = new URLSearchParams({ limit: String(limit) });
      if (st.q.trim()) sp.set('q', st.q.trim());
      if (st.category) sp.set('category', st.category);
      if (st.tag) sp.set('tag', st.tag);
      if (before) sp.set('before', before);
      return `/api/blogs?${sp}`;
    }

    /** Every new query supersedes (and aborts) the previous one, so a slow response can never overwrite a newer one. */
    async function loadResults(append = false) {
      const seq = ++st.seq;
      if (st.ctrl) st.ctrl.abort();
      const ctrl = new AbortController();
      st.ctrl = ctrl;
      const r = st.res;
      const prevCount = append ? r.posts.length : 0;
      r.error = false;
      if (!append) { r.loading = true; drawResults(); }
      const more = document.getElementById('bx-res-more');
      if (append && more) { more.disabled = true; more.textContent = 'Loading…'; }
      try {
        const data = await getJson(apiUrl({ before: append ? r.next : '' }), ctrl.signal);
        if (seq !== st.seq) return;
        r.posts = append ? r.posts.concat(data.posts) : data.posts;
        r.next = data.next; r.total = data.total; r.loading = false;
      } catch (e) {
        if (e.name === 'AbortError' || seq !== st.seq) return;
        r.loading = false;
        if (!append) r.error = true;
      } finally {
        if (more && seq === st.seq) { more.disabled = false; more.textContent = 'Load more'; }
      }
      drawResults();
      if (append && prevCount < r.posts.length) {
        // move focus to the first newly loaded article so keyboard users continue where they were
        const first = document.querySelectorAll('#bx-res-list .bx-row')[prevCount];
        const link = first && first.querySelector('a');
        if (link) link.focus({ preventScroll: true });
      }
    }

    /* ----- rail (desktop) ----- */
    function railHtml() {
      const nav = [
        ['bx-top', 'Explore', UI.home, true],
        ['bx-featured', discover.featuredMode === 'curated' ? 'Featured' : 'Newest', UI.star, discover.featured.length > 0],
        ['bx-categories', 'Categories', UI.grid, cats.length > 0],
        ['bx-latest', 'Latest', UI.clock, st.home.posts.length > 0],
        ['bx-topics', 'Topics', UI.tag, discover.tags.length > 0],
      ].filter((x) => x[3]);
      return `<nav class="bx-rail-nav" aria-label="Blog sections">${nav.map(([id, label, icon]) => `<a href="#${id}" data-jump="${id}">${icon || ''}<span>${label}</span></a>`).join('')}</nav>
        ${discover.tags.length ? `<div class="bx-rail-block"><h3>Popular topics</h3><div class="bx-rail-topics">${topicsHtml(discover.tags, { limit: 10 })}</div></div>` : ''}`;
    }

    /* ----- shell + render ----- */
    root.innerHTML = `
      <div class="bx" id="bx-top">
        <header class="bx-intro fade-in">
          <div class="blog-eyebrow">Notes &amp; Writing</div>
          <h1>Blog</h1>
          <p class="bx-lede">Write-ups on systems, kernels, GPUs and applied GenAI: what I built, what broke, and what I learned.</p>
          ${discover.total ? `<p class="bx-stats">${plural(discover.total, 'article')}${cats.length ? ` · ${plural(cats.length, 'category', 'categories')}` : ''}${discover.tags.length ? ` · ${plural(discover.tags.length, 'topic')}` : ''}</p>` : ''}
        </header>
        <form class="bx-search fade-in" role="search" id="bx-search-form" action="/blog" method="get">
          <label for="bx-q" class="sr-only">Search articles</label>
          <span class="bx-search-icon">${UI.search || ''}</span>
          <input type="search" id="bx-q" name="q" placeholder="Search by title, summary or topic" autocomplete="off" spellcheck="false" maxlength="120" enterkeyhint="search" />
          <kbd class="bx-kbd" aria-hidden="true">/</kbd>
          <button type="button" class="bx-clear" id="bx-clear" aria-label="Clear search" hidden>${UI.close || '&times;'}</button>
        </form>
        <div class="bx-layout">
          <aside class="bx-rail" aria-label="Browse">${railHtml()}</aside>
          <div class="bx-main" id="bx-main"></div>
        </div>
      </div>`;

    const main = document.getElementById('bx-main');
    const input = document.getElementById('bx-q');
    const clearBtn = document.getElementById('bx-clear');
    const rail = root.querySelector('.bx-rail');
    let mode = '';

    function renderMain({ focusResults = false } = {}) {
      const filtering = isFiltering();
      if (filtering) {
        main.innerHTML = resultsShellHtml();
        mode = 'results';
        drawResults();
        if (focusResults) { const h = document.getElementById('bx-res-h'); h.tabIndex = -1; h.focus({ preventScroll: true }); }
      } else {
        main.innerHTML = homeHtml();
        mode = 'home';
        bindHero();
      }
      spyRail();
      rail.querySelectorAll('[data-tag]').forEach((b) => { const on = b.dataset.tag === st.tag; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      // bring the active category / topic chip into view inside its horizontal strip
      main.querySelectorAll('.bx-cat-strip .on, .bx-topic-strip .on').forEach((chip) => {
        const strip = chip.parentElement;
        strip.scrollLeft = Math.max(0, chip.offsetLeft - strip.offsetLeft - 16);
      });
      if (window.initSpotlights) window.initSpotlights();
    }
    function syncInput() {
      if (input.value !== st.q) input.value = st.q;
      clearBtn.hidden = !st.q;
    }

    /** Applies a state change: updates URL, renders the right view, fetches results if needed. */
    function apply({ push = true, scroll = true } = {}) {
      const wasFiltering = mode === 'results';
      syncUrl(push);
      syncInput();
      st.res = { posts: [], next: null, total: 0, loading: false, error: false };
      if (isFiltering()) {
        renderMain({ focusResults: false });
        loadResults(false);
      } else {
        if (st.ctrl) st.ctrl.abort();
        st.seq += 1;
        renderMain();
      }
      if (scroll && (!wasFiltering || !isFiltering())) {
        const top = root.querySelector('.bx-search').getBoundingClientRect().top + window.scrollY - 84;
        if (window.scrollY > top) window.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
      }
    }

    /* ----- rail: mark the section currently in view (home view only) ----- */
    let spy = null;
    function spyRail() {
      if (spy) { spy.disconnect(); spy = null; }
      const links = [...rail.querySelectorAll('[data-jump]')];
      links.forEach((a) => a.removeAttribute('aria-current'));
      if (mode !== 'home' || !('IntersectionObserver' in window) || getComputedStyle(rail).display === 'none') return;
      const visible = new Map();
      spy = new IntersectionObserver((entries) => {
        entries.forEach((en) => visible.set(en.target.id, en.isIntersecting));
        const current = links.map((a) => a.dataset.jump).find((id) => id !== 'bx-top' && visible.get(id)) || 'bx-top';
        links.forEach((a) => (a.dataset.jump === current ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current')));
      }, { rootMargin: '-90px 0px -55% 0px' });
      links.forEach((a) => { const el = document.getElementById(a.dataset.jump); if (el && a.dataset.jump !== 'bx-top') spy.observe(el); });
    }

    /* ----- hero carousel ----- */
    function bindHero() {
      const track = document.getElementById('bx-hero-track');
      if (!track) return;
      const slides = [...track.children];
      if (slides.length < 2) return;
      const hero = document.getElementById('bx-featured');
      const dots = [...hero.querySelectorAll('.bx-dot')];
      const counter = document.getElementById('bx-hero-i');
      let index = 0;
      const go = (i) => {
        index = (i + slides.length) % slides.length;
        track.scrollTo({ left: slides[index].offsetLeft - track.offsetLeft, behavior: reducedMotion() ? 'auto' : 'smooth' });
        mark(index);
      };
      const mark = (i) => {
        index = i;
        dots.forEach((d, k) => (k === i ? d.setAttribute('aria-current', 'true') : d.removeAttribute('aria-current')));
        if (counter) counter.textContent = String(i + 1).padStart(2, '0');
      };
      let raf = 0;
      track.addEventListener('scroll', () => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
          if (i !== index && i >= 0 && i < slides.length) mark(i);
        });
      }, { passive: true });
      hero.addEventListener('click', (e) => {
        const step = e.target.closest('[data-step]');
        const dot = e.target.closest('[data-go]');
        if (step) go(index + Number(step.dataset.step));
        else if (dot) go(Number(dot.dataset.go));
      });
      hero.addEventListener('keydown', (e) => {
        if (e.target.closest('input, textarea')) return;
        if (e.key === 'ArrowRight') { e.preventDefault(); go(index + 1); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); go(index - 1); }
      });
      window.addEventListener('resize', () => { track.scrollLeft = slides[index].offsetLeft - track.offsetLeft; }, { passive: true });
    }

    /* ----- events ----- */
    let typing = null;
    input.addEventListener('input', () => {
      const firstKeystroke = !isFiltering();
      st.q = input.value.slice(0, 120);
      clearBtn.hidden = !st.q;
      clearTimeout(typing);
      typing = setTimeout(() => apply({ push: firstKeystroke && Boolean(st.q.trim()), scroll: false }), 250);
    });
    document.getElementById('bx-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(typing);
      st.q = input.value.slice(0, 120);
      apply({ push: true, scroll: false });
      if (window.matchMedia('(max-width: 680px)').matches) input.blur(); // dismiss the on-screen keyboard to reveal results
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && input.value) { e.preventDefault(); clearTimeout(typing); st.q = ''; apply({ push: false, scroll: false }); }
    });
    clearBtn.addEventListener('click', () => { clearTimeout(typing); st.q = ''; apply({ push: false, scroll: false }); input.focus(); });
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!document.body.contains(input)) return;
      e.preventDefault(); input.focus(); input.select();
    });

    root.addEventListener('click', (e) => {
      const el = e.target.closest('button, a');
      if (!el || !root.contains(el)) return;
      if (el.dataset.category !== undefined && el.matches('button')) {
        st.category = st.category === el.dataset.category ? '' : el.dataset.category;
        st.view = ''; apply(); return;
      }
      if (el.dataset.tag !== undefined) {
        st.tag = st.tag === el.dataset.tag ? '' : el.dataset.tag;
        st.view = ''; apply(); return;
      }
      if (el.hasAttribute('data-view-all')) { st.view = 'all'; apply(); return; }
      if (el.hasAttribute('data-home')) { clearTimeout(typing); Object.assign(st, { q: '', category: '', tag: '', view: '' }); apply(); return; }
      if (el.dataset.clear) {
        const k = el.dataset.clear;
        if (k === 'all') Object.assign(st, { q: '', category: '', tag: '', view: '' }); else st[k] = '';
        clearTimeout(typing);
        apply({ push: true, scroll: false });
        return;
      }
      if (el.hasAttribute('data-retry')) { loadResults(false); return; }
      if (el.id === 'bx-res-more') { loadResults(true); return; }
      if (el.id === 'bx-latest-more') { loadMoreLatest(el); return; }
      if (el.dataset.jump) {
        e.preventDefault();
        const id = el.dataset.jump;
        if (mode !== 'home') { clearTimeout(typing); Object.assign(st, { q: '', category: '', tag: '', view: '' }); apply({ scroll: false }); }
        const target = document.getElementById(id);
        if (target) {
          target.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
          const focusable = id === 'bx-top' ? input : target.querySelector('h2') || target;
          if (focusable !== input) focusable.tabIndex = -1;
          focusable.focus({ preventScroll: true });
        }
      }
    });

    async function loadMoreLatest(btn) {
      if (st.home.busy || !st.home.next) return;
      st.home.busy = true; btn.disabled = true;
      const seq = st.seq;
      try {
        const sp = new URLSearchParams({ limit: String(HOME_PAGE), before: st.home.next });
        if (featuredIds.length) sp.set('exclude', featuredIds.join(','));
        const r = await getJson(`/api/blogs?${sp}`);
        if (seq !== st.seq || mode !== 'home') return;
        const list = document.getElementById('bx-latest-list');
        const start = st.home.posts.length;
        st.home.posts = st.home.posts.concat(r.posts); st.home.next = r.next;
        list.insertAdjacentHTML('beforeend', r.posts.map((p, i) => rowCard(p, start + i)).join(''));
        const firstNew = list.children[start] && list.children[start].querySelector('a');
        if (firstNew) firstNew.focus({ preventScroll: true });
        const n = btn.querySelector('.bx-more-n');
        if (n) n.textContent = `(${Math.max(0, discover.total - featuredIds.length - st.home.posts.length)} more)`;
        btn.hidden = !r.next;
        if (window.initSpotlights) window.initSpotlights();
      } catch { /* button stays available for another try */ }
      finally { st.home.busy = false; btn.disabled = false; }
    }

    // warm the article a reader is likely to open next
    const warmed = new Set();
    root.addEventListener('pointerover', (e) => {
      const a = e.target.closest('[data-id]');
      if (!a || warmed.has(a.dataset.id)) return;
      warmed.add(a.dataset.id);
      fetch(`/api/blogs/${encodeURIComponent(a.dataset.id)}`, { headers: { Accept: 'application/json' } }).catch(() => {});
    });

    window.addEventListener('popstate', () => { readUrl(); apply({ push: false, scroll: false }); });

    readUrl();
    syncInput();
    if (isFiltering()) { renderMain(); loadResults(false); } else renderMain();
  }

  /* ---------------- Article ---------------- */
  async function showPost(id) {
    let post = boot && boot.post && boot.post.id === id ? boot.post : null;
    boot = null;
    try {
      if (!post) post = (await getJson(`/api/blogs/${encodeURIComponent(id)}`)).post;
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
            <div class="post-meta"><span>${fmtDate(post.createdAt)}</span><span>&bull;</span><span>${escapeHtml(post.readTime || '')}</span>${post.discussion !== 'hidden' && post.published !== false ? `<span>&bull;</span><a class="cmt-count-link" href="#discussion">${commentIcon}<span id="article-comment-count">${typeof post.commentCount === 'number' ? commentsLabel(post.commentCount) : 'Discussion'}</span></a>` : ''}${post.published === false ? '<span class="tag tag-crimson">Draft</span>' : ''}</div>
            <h1>${escapeHtml(post.title)}</h1>
            ${post.summary ? `<p class="article-lede">${escapeHtml(post.summary)}</p>` : ''}
            ${tagsHtml(post.tags)}
            ${post.categories && post.categories.length && post.categoryNames ? `<p class="article-filed">Filed under ${post.categories.filter((id) => post.categoryNames[id]).map((id) => `<a href="/blog?category=${encodeURIComponent(id)}">${escapeHtml(post.categoryNames[id])}</a>`).join('<span aria-hidden="true"> · </span>')}</p>` : ''}
            <div class="article-actions" id="article-actions">
              <button type="button" class="btn-secondary" id="copy-link">Copy link</button>
            </div>
          </header>
          ${post.coverImage ? `<img class="article-cover" src="${escapeHtml(post.coverImage)}" alt="" />` : ''}
          <div class="prose" id="prose">${body}</div>
          <section class="discuss" id="discussion"${post.discussion === 'hidden' || post.published === false ? ' hidden' : ''}></section>
        </article>
        <aside class="toc hidden" id="toc" aria-label="On this page"></aside>
      </div>`;

    // reader discussion + code copy buttons (isolated: the article never depends on them)
    try {
      if (window.SPDiscussion) {
        window.SPDiscussion.enhanceCode(document.getElementById('prose'));
        const section = document.getElementById('discussion');
        if (!section.hidden) window.SPDiscussion.mount(section, post);
      }
    } catch (e) { console.warn('discussion unavailable', e); }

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
