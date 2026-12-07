'use strict';

const GITHUB_USER = 'sarthak-panda';



/* ==========================================================================
   3. Terminal Tabs, Live Telemetry Ticker & Interactive Shell
   ========================================================================== */
function initTerminal() {
  const tabs = document.querySelectorAll('.term-tab[data-tab]');
  const codePane = document.getElementById('tab-code');
  const shellPane = document.getElementById('tab-shell');
  const shellForm = document.getElementById('shell-form');
  const shellInput = document.getElementById('shell-input');
  const shellOutput = document.getElementById('shell-output');

  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabs.forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');

      if (btn.dataset.tab === 'shell') {
        codePane.classList.add('hidden');
        shellPane.classList.remove('hidden');
        shellInput.focus();
      } else {
        shellPane.classList.add('hidden');
        codePane.classList.remove('hidden');
      }
    });
  });

  const COMMANDS = {
    help: 'Commands: whoami, exp, projects, skills, leetcode, blog, contact, clear',
    whoami: 'Sarthak Panda | IIT Delhi Dual Degree CSE (CGPA 9.05, Dept. Rank 8)',
    exp: 'Goldman Sachs GenAI Team (2026) | IIT Delhi SURA SVP Research (2024)',
    projects: 'Linux Gang Scheduler | Smart Block Driver | CUDA Parallel Matrix | TCP-over-UDP SDN',
    skills: 'C/C++, Python, CUDA, Linux Kernel, OpenMP, MPI, PyTorch, MCP, DeepEval, Ragas',
    leetcode: () => (window.__leetcode ? `LeetCode: ${window.__leetcode.solved.all} / ${window.__leetcode.total.all} solved (${window.__leetcode.percent}%)` : 'LeetCode stats are still loading, try again in a moment.'),
    blog: 'Notes & articles live at /blog (opening now...)',
    contact: 'cs5221217@iitd.ac.in | github.com/sarthak-panda | linkedin.com/in/panda-sarthak',
  };

  shellForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = shellInput.value.trim();
    if (!raw) return;
    const cmd = raw.toLowerCase();

    if (cmd === 'clear') {
      shellOutput.innerHTML = '';
      shellInput.value = '';
      return;
    }

    const line = document.createElement('div');
    line.innerHTML = '<span class="sh-prompt">sarthak@iitd:~$</span> <span class="sh-cmd"></span>';
    line.querySelector('.sh-cmd').textContent = raw;
    shellOutput.appendChild(line);

    const out = document.createElement('div');
    out.className = 'sh-res';
    const reply = COMMANDS[cmd];
    out.textContent = typeof reply === 'function' ? reply() : (reply || `command not found: ${raw} (try 'help')`);
    shellOutput.appendChild(out);

    shellOutput.scrollTop = shellOutput.scrollHeight;
    shellInput.value = '';

    if (cmd === 'blog') setTimeout(() => { window.location.href = '/blog'; }, 700);
  });
}

/* ==========================================================================
   6. Live GitHub Data (Backend /api/github -> Client Fallback -> Offline Safe)
   ========================================================================== */
function timeAgo(iso) {
  if (!iso) return '';
  const diffSec = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

function buildFallbackDays() {
  const days = [];
  const today = new Date();
  const totalDays = 34 * 7;
  for (let i = totalDays - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const seed = Math.sin(i * 12.9898) * 43758.5453;
    const r = seed - Math.floor(seed);
    const level = r > 0.84 ? 4 : r > 0.66 ? 3 : r > 0.44 ? 2 : r > 0.25 ? 1 : 0;
    const count = level === 0 ? 0 : level * 2 + Math.floor(r * 3);
    days.push({ date: d.toISOString().slice(0, 10), count, level });
  }
  return days;
}

/* ==========================================================================
   Contribution heatmap
   - full-year grids (Sun..Sat rows, real weekday alignment), "Last 12 months" + one tab per year of history
   - month labels are placed on the column where the month starts and thinned so they can never overlap
   - cell size is computed from the card width; if 53 weeks do not fit it scrolls (starting at the newest weeks)
   ========================================================================== */
const HM_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HM_DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HM_GAP = 3;
const hm = { byDate: new Map(), lastDate: null, years: [], mode: 'last', cuts: [1, 3, 6], sample: false, weeks: 53 };

const utcDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const isoOf = (dt) => dt.toISOString().slice(0, 10);
const addDays = (dt, n) => new Date(dt.getTime() + n * 86400000);
const fmtDay = (dt, withDow) => `${withDow ? `${HM_DOW[dt.getUTCDay()]}, ` : ''}${HM_MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}, ${dt.getUTCFullYear()}`;
const hmLevel = (c) => (c <= 0 ? 0 : c <= hm.cuts[0] ? 1 : c <= hm.cuts[1] ? 2 : c <= hm.cuts[2] ? 3 : 4);

function initHeatmap(daysInput) {
  const real = Boolean(daysInput && daysInput.length >= 70);
  const days = real ? daysInput : buildFallbackDays();
  hm.sample = !real;
  hm.byDate = new Map(days.map((d) => [d.date, Number(d.count) || 0]));
  hm.lastDate = days.reduce((m, d) => (d.date > m ? d.date : m), days[0].date);

  const years = [...new Set(days.map((d) => Number(d.date.slice(0, 4))))].sort((a, b) => b - a);
  hm.years = years.slice(0, 6);

  // GitHub-style intensity: quartiles of the non-zero days across the whole history, so years are comparable
  const nz = days.map((d) => Number(d.count) || 0).filter((c) => c > 0).sort((a, b) => a - b);
  const q = (p) => (nz.length ? nz[Math.min(nz.length - 1, Math.floor(p * nz.length))] : 1);
  const c1 = Math.max(1, q(0.25));
  const c2 = Math.max(c1 + 1, q(0.5));
  const c3 = Math.max(c2 + 1, q(0.75));
  hm.cuts = [c1, c2, c3];

  buildYearTabs();
  selectPeriod('last', false);

  const wrap = document.getElementById('heatmap-wrapper');
  if (wrap && 'ResizeObserver' in window) {
    let lastW = wrap.clientWidth;
    new ResizeObserver(() => {
      if (Math.abs(wrap.clientWidth - lastW) > 2) { lastW = wrap.clientWidth; layoutHeatmap(); }
    }).observe(wrap);
  }
}

function buildYearTabs() {
  const tabs = document.getElementById('year-tabs');
  if (!tabs) return;
  tabs.innerHTML = '';
  const make = (key, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'year-tab';
    b.dataset.key = String(key);
    b.setAttribute('role', 'tab');
    b.textContent = label;
    b.addEventListener('click', () => selectPeriod(key, true));
    tabs.appendChild(b);
  };
  make('last', 'Last 12 months');
  hm.years.forEach((y) => make(y, String(y)));
  tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const list = [...tabs.querySelectorAll('.year-tab')];
    const i = list.findIndex((t) => t.classList.contains('on'));
    const next = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
    next.focus();
    next.click();
  });
}

function periodRange(key) {
  const last = utcDate(hm.lastDate);
  if (key === 'last') return { start: addDays(last, -364), end: last, label: null };
  return { start: new Date(Date.UTC(key, 0, 1)), end: new Date(Date.UTC(key, 11, 31)), label: String(key) };
}

function selectPeriod(key, animate) {
  hm.mode = key;
  document.querySelectorAll('#year-tabs .year-tab').forEach((t) => {
    const on = t.dataset.key === String(key);
    t.classList.toggle('on', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
    t.tabIndex = on ? 0 : -1;
  });
  renderHeatmapRange(periodRange(key), animate);
}

function layoutHeatmap() {
  const wrap = document.getElementById('heatmap-wrapper');
  if (!wrap) return;
  const avail = wrap.clientWidth - 30 - 6; // day-label column + gap
  const cell = Math.max(11, Math.min(18, Math.floor((avail - (hm.weeks - 1) * HM_GAP) / hm.weeks)));
  wrap.style.setProperty('--cell', `${cell}px`);
  placeMonthLabels(cell);
}

let hmMonthStarts = [];
function placeMonthLabels(cell) {
  const monthsEl = document.getElementById('heatmap-months');
  if (!monthsEl) return;
  monthsEl.innerHTML = '';
  const minGap = Math.max(3, Math.ceil(40 / (cell + HM_GAP)));   // ~40px of room for a 3-letter label
  let starts = hmMonthStarts.slice();
  if (starts.length > 1 && starts[1].col - starts[0].col < minGap) starts = starts.slice(1);   // tiny partial first month
  let lastCol = -99;
  for (const s of starts) {
    if (s.col - lastCol < minGap) continue;
    const span = document.createElement('span');
    span.textContent = HM_MONTHS[s.month];
    span.style.gridColumn = String(s.col + 1);
    monthsEl.appendChild(span);
    lastCol = s.col;
  }
}

function renderHeatmapRange({ start, end, label }, animate) {
  const grid = document.getElementById('heatmap-grid');
  const monthsEl = document.getElementById('heatmap-months');
  const tooltip = document.getElementById('heatmap-tooltip');
  const wrap = document.getElementById('heatmap-wrapper');
  if (!grid || !monthsEl || !wrap) return;

  const lead = start.getUTCDay();                       // blank slots so day 1 lands on its real weekday row
  const nDays = Math.round((end - start) / 86400000) + 1;
  hm.weeks = Math.ceil((lead + nDays) / 7);
  grid.style.gridTemplateColumns = `repeat(${hm.weeks}, var(--cell))`;
  monthsEl.style.gridTemplateColumns = `repeat(${hm.weeks}, var(--cell))`;
  grid.innerHTML = '';
  grid.classList.toggle('animate', Boolean(animate) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  for (let i = 0; i < lead; i++) {
    const pad = document.createElement('span');
    pad.className = 'cell pad';
    grid.appendChild(pad);
  }

  hmMonthStarts = [];
  const frag = document.createDocumentFragment();
  let total = 0, active = 0, run = 0, longest = 0, best = { c: 0, d: null };
  for (let i = 0; i < nDays; i++) {
    const dt = addDays(start, i);
    const iso = isoOf(dt);
    const col = Math.floor((lead + i) / 7);
    if (dt.getUTCDate() === 1 || i === 0) hmMonthStarts.push({ col, month: dt.getUTCMonth() });

    const future = iso > hm.lastDate;
    const count = future ? 0 : (hm.byDate.get(iso) || 0);
    const cell = document.createElement('span');
    cell.className = `cell lv-${hmLevel(count)}${future ? ' future' : ''}`;
    cell.style.setProperty('--d', `${Math.min(col, 60) * 9}ms`);
    if (!future) {
      cell.dataset.tip = `${count} contribution${count === 1 ? '' : 's'} on ${fmtDay(dt, true)}`;
      total += count;
      if (count > 0) { active += 1; run += 1; if (run > longest) longest = run; } else run = 0;
      if (count > best.c) best = { c: count, d: dt };
    }
    frag.appendChild(cell);
  }
  grid.appendChild(frag);

  // one delegated tooltip handler instead of three listeners per cell
  if (!grid.dataset.bound) {
    grid.dataset.bound = '1';
    const show = (e) => {
      const cell = e.target.closest && e.target.closest('.cell[data-tip]');
      if (!cell) { tooltip.classList.add('hidden'); return; }
      tooltip.textContent = cell.dataset.tip;
      tooltip.classList.remove('hidden');
      const w = tooltip.offsetWidth || 180;
      tooltip.style.left = `${Math.max(8, Math.min(e.clientX + 12, window.innerWidth - w - 8))}px`;
      tooltip.style.top = `${Math.max(8, e.clientY - 38)}px`;
    };
    grid.addEventListener('pointerover', show);
    grid.addEventListener('pointermove', show);
    grid.addEventListener('pointerleave', () => tooltip.classList.add('hidden'));
  }

  layoutHeatmap();
  wrap.scrollLeft = label && Number(label) < Number(hm.lastDate.slice(0, 4)) ? 0 : wrap.scrollWidth;

  // stats, badge, caption
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  set('gs-total', total.toLocaleString('en-US'));
  set('gs-active', String(active));
  set('gs-longest', `${longest} day${longest === 1 ? '' : 's'}`);
  set('gs-best', best.d ? `${best.c} · ${HM_MONTHS[best.d.getUTCMonth()]} ${best.d.getUTCDate()}` : '–');
  set('gh-total-count', label ? `${total.toLocaleString('en-US')} in ${label}` : `${total.toLocaleString('en-US')} / yr`);
  set('heatmap-caption', hm.sample
    ? 'sample data (GitHub unreachable)'
    : `${fmtDay(start)} – ${fmtDay(end > utcDate(hm.lastDate) ? utcDate(hm.lastDate) : end)}`);
  grid.setAttribute('aria-label', `GitHub contribution heatmap, ${total} contributions ${label ? `in ${label}` : 'in the last 12 months'}`);
}

function renderEvents(events) {
  const list = document.getElementById('commit-list');
  if (!list) return;
  list.innerHTML = '';

  const items = events && events.length
    ? events.slice(0, 3)
    : [{ repo: 'sarthak-panda', summary: 'Systems, CUDA & GenAI repositories', url: `https://github.com/${GITHUB_USER}`, createdAt: '' }];

  for (const ev of items) {
    const li = document.createElement('li');
    li.className = 'commit-item';

    const link = document.createElement('a');
    link.href = ev.url || `https://github.com/${GITHUB_USER}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';

    const repoSpan = document.createElement('span');
    repoSpan.className = 'commit-repo';
    repoSpan.textContent = ev.repo;

    const msgSpan = document.createElement('span');
    msgSpan.className = 'commit-msg';
    msgSpan.textContent = ev.summary;

    link.appendChild(repoSpan);
    link.appendChild(msgSpan);
    li.appendChild(link);

    if (ev.createdAt) {
      const timeSpan = document.createElement('span');
      timeSpan.className = 'commit-time';
      timeSpan.textContent = timeAgo(ev.createdAt);
      li.appendChild(timeSpan);
    }

    list.appendChild(li);
  }
}

function renderRepos(repos) {
  const container = document.getElementById('live-repos');
  const card = document.getElementById('live-repos-section');
  if (!container || !card) return;

  const list = repos && repos.length ? repos.slice(0, 6) : [];
  if (!list.length) {
    container.innerHTML = '<a class="repo-row" href="https://github.com/sarthak-panda?tab=repositories" target="_blank" rel="noopener noreferrer"><span class="repo-name">Browse all repositories</span><span class="repo-lang">GitHub &rarr;</span></a>';
    return;
  }

  container.innerHTML = '';
  for (const r of list) {
    const a = document.createElement('a');
    a.href = r.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'repo-row';

    const name = document.createElement('span');
    name.className = 'repo-name';
    name.textContent = r.name;

    const meta = document.createElement('span');
    meta.className = 'repo-lang';
    meta.textContent = r.stars > 0 ? `${r.language || ''} \u2022 \u2605${r.stars}` : (r.language || '');

    a.appendChild(name);
    a.appendChild(meta);
    container.appendChild(a);
  }
}

function describeEventClient(ev) {
  const p = ev.payload || {};
  const first = (t) => String(t || '').split('\n')[0].trim();
  const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : 'Updated');
  switch (ev.type) {
    case 'PushEvent': return p.commits && p.commits.length ? first(p.commits[p.commits.length - 1].message) : 'Pushed commits';
    case 'CreateEvent': return `Created ${p.ref_type || 'branch'}${p.ref ? ` ${p.ref}` : ''}`;
    case 'DeleteEvent': return `Deleted ${p.ref_type || 'branch'}${p.ref ? ` ${p.ref}` : ''}`;
    case 'PullRequestEvent': return `${p.action === 'closed' && p.pull_request && p.pull_request.merged ? 'Merged' : cap(p.action)} PR${p.pull_request && p.pull_request.title ? `: ${first(p.pull_request.title)}` : ''}`;
    case 'WatchEvent': return 'Starred this repository';
    default: return ev.type.replace(/Event$/, '');
  }
}

async function fetchClientFallback() {
  const [profileRes, reposRes, eventsRes, contribRes] = await Promise.allSettled([
    fetch(`https://api.github.com/users/${GITHUB_USER}`).then((r) => r.ok ? r.json() : null),
    fetch(`https://api.github.com/users/${GITHUB_USER}/repos?sort=updated&per_page=6`).then((r) => r.ok ? r.json() : []),
    fetch(`https://api.github.com/users/${GITHUB_USER}/events/public?per_page=10`).then((r) => r.ok ? r.json() : []),
    fetch(`https://github-contributions-api.jogruber.de/v4/${GITHUB_USER}?y=all`).then((r) => r.ok ? r.json() : null),
  ]);

  const profile = profileRes.status === 'fulfilled' && profileRes.value
    ? { publicRepos: profileRes.value.public_repos ?? 0 }
    : { publicRepos: 0 };

  const repos = reposRes.status === 'fulfilled' && Array.isArray(reposRes.value)
    ? reposRes.value.filter((r) => !r.fork).slice(0, 6).map((r) => ({
        name: r.name,
        language: r.language || 'Code',
        stars: r.stargazers_count || 0,
        url: r.html_url,
      }))
    : [];

  const events = eventsRes.status === 'fulfilled' && Array.isArray(eventsRes.value)
    ? eventsRes.value.slice(0, 5).map((ev) => ({
        repo: (ev.repo?.name || '').replace(`${GITHUB_USER}/`, ''),
        url: ev.repo ? `https://github.com/${ev.repo.name}` : `https://github.com/${GITHUB_USER}`,
        summary: describeEventClient(ev),
        createdAt: ev.created_at,
      }))
    : [];

  const contributions = contribRes.status === 'fulfilled' && contribRes.value?.contributions
    ? {
        total: 0,
        days: contribRes.value.contributions.map((d) => ({ date: d.date, count: d.count || 0 })),
      }
    : null;

  return { live: Boolean(contributions || events.length || repos.length), profile, repos, events, contributions };
}

async function loadGitHubActivity() {
  const repoCountEl = document.getElementById('gh-repo-count');

  let data = null;
  try {
    const res = await fetch('/api/github');
    if (res.ok) data = await res.json();
  } catch {
    // Running statically without Node server
  }

  if (!data || !data.live) {
    try {
      data = await fetchClientFallback();
    } catch {
      data = { live: false, profile: { publicRepos: 0 }, repos: [], events: [], contributions: null };
    }
  }

  initHeatmap(data.contributions && data.contributions.days ? data.contributions.days : null);

  renderEvents(data.events);
  renderRepos(data.repos);

  if (data.profile && data.profile.publicRepos > 0 && repoCountEl) {
    repoCountEl.textContent = `${data.profile.publicRepos} public repos`;
  }
}

/* ==========================================================================
   7. Project Quick-View Modal, Mobile Nav & Scroll Reveal
   ========================================================================== */
/* ==========================================================================
   Live telemetry in the terminal: real values, no random numbers.
   - LeetCode: solved / total problems via /api/leetcode (server-side proxy)
   - cpu / gpu / ram / net: what the visitor's browser reports about their machine
   - fps / heap: measured live in this tab
   ========================================================================== */
/* Turn a raw WebGL renderer string into a short, readable GPU name. */
function cleanGpuName(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  const angle = s.match(/^ANGLE \((.*)\)$/);
  if (angle) {
    const parts = angle[1].split(',').map((x) => x.trim());
    s = parts.length >= 2 ? parts[1] : parts[0];       // vendor, renderer, backend
  }
  return s
    .replace(/\(R\)|\(TM\)/gi, '')
    .replace(/\(0x[0-9a-f]+\)/gi, '')
    .replace(/ANGLE\s+\w+\s+Renderer:\s*/i, '')
    .replace(/\b(Direct3D\d*|vs_\d_\d|ps_\d_\d)\b/gi, '')
    .replace(/\/PCIe\/SSE2/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[,\s]+$/, '')
    .trim();
}

function initContacts() {
  document.querySelectorAll('.contact').forEach((el) => {
    const ico = el.querySelector('.contact-ico');
    if (ico && el.dataset.color) ico.style.background = el.dataset.color;
  });
}

function initTelemetry() {
  const $ = (id) => document.getElementById(id);
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const compact = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

  async function loadLeetCode() {
    try {
      const res = await fetch('/api/leetcode');
      if (!res.ok) throw new Error('bad status');
      const d = await res.json();
      if (!d.live) throw new Error('not live');
      window.__leetcode = d;
      set('st-lc-solved', `${d.solved.all}/${compact(d.total.all)}`);
      set('st-lc-pct', `${d.percent.toFixed(1)}%`);
      const fill = $('st-lc-fill');
      if (fill) fill.style.width = `${Math.max(2, Math.min(100, d.percent))}%`;
      const row = $('st-lc-solved') && $('st-lc-solved').parentElement;
      if (row) row.title = `LeetCode: ${d.solved.easy} easy, ${d.solved.medium} medium, ${d.solved.hard} hard solved of ${d.total.all} problems`;
    } catch {
      set('st-lc-solved', 'offline');
      set('st-lc-pct', '');
    }
  }
  loadLeetCode();
  setInterval(loadLeetCode, 10 * 60 * 1000);

  const nav = navigator;
  set('st-cpu', nav.hardwareConcurrency ? `${nav.hardwareConcurrency} thr` : 'n/a');
  const plat = (nav.userAgentData && nav.userAgentData.platform) || nav.platform || '';
  set('st-arch', plat.replace(/^Win32$/, 'Windows').replace(/^MacIntel$/, 'macOS').slice(0, 9));
  set('st-ram', nav.deviceMemory ? `${nav.deviceMemory >= 8 ? '\u2265' : ''}${nav.deviceMemory} GB` : 'n/a');

  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    let name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
    name = cleanGpuName(name);
    set('st-gpu', name || 'hidden by browser');
    const g = $('st-gpu');
    if (g) g.title = name;
  } catch {
    set('st-gpu', 'n/a');
  }

  let frames = 0;
  let last = performance.now();
  function loop(now) {
    frames += 1;
    if (now - last >= 1000) {
      const fps = Math.round((frames * 1000) / (now - last));
      set('st-fps', `${fps}`);
      const ms = 1000 / Math.max(1, fps);
      set('st-frame', `${ms >= 10 ? Math.round(ms) : ms.toFixed(1)}ms`);
      frames = 0; last = now;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  function slow() {
    const c = nav.connection || nav.mozConnection || nav.webkitConnection;
    set('st-net', c && c.effectiveType ? c.effectiveType : (nav.onLine ? 'online' : 'offline'));
    set('st-rtt', c && typeof c.rtt === 'number' ? `${c.rtt}ms` : '');
    const m = performance && performance.memory;
    if (m) set('st-heap', `${Math.round(m.usedJSHeapSize / 1048576)}MB`);
  }
  slow();
  setInterval(slow, 2000);
}

document.addEventListener('DOMContentLoaded', () => {
  initTerminal();
  initTelemetry();
  initContacts();
  loadGitHubActivity();
});
