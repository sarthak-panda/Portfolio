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

function renderHeatmap(daysInput) {
  const grid = document.getElementById('heatmap-grid');
  const monthsEl = document.getElementById('heatmap-months');
  const tooltip = document.getElementById('heatmap-tooltip');
  if (!grid || !monthsEl) return;

  const sliceCount = 32 * 7;
  const days = (daysInput && daysInput.length >= 70 ? daysInput : buildFallbackDays()).slice(-sliceCount);

  grid.innerHTML = '';
  monthsEl.innerHTML = '';

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const weeksCount = Math.ceil(days.length / 7);
  let lastMonth = -1;

  for (let w = 0; w < weeksCount; w++) {
    const label = document.createElement('span');
    const dayObj = days[w * 7];
    if (dayObj && dayObj.date) {
      const m = new Date(`${dayObj.date}T00:00:00`).getMonth();
      if (m !== lastMonth) {
        label.textContent = monthNames[m];
        lastMonth = m;
      }
    }
    monthsEl.appendChild(label);
  }

  for (const d of days) {
    const cell = document.createElement('span');
    const lv = Math.max(0, Math.min(4, Number(d.level ?? (d.count > 8 ? 4 : d.count > 4 ? 3 : d.count > 1 ? 2 : d.count > 0 ? 1 : 0))));
    cell.className = `cell lv-${lv}`;
    cell.dataset.date = d.date;
    cell.dataset.count = String(d.count || 0);

    cell.addEventListener('pointerenter', (e) => {
      const c = Number(cell.dataset.count);
      tooltip.textContent = `${c} contribution${c === 1 ? '' : 's'} on ${cell.dataset.date}`;
      tooltip.classList.remove('hidden');
      tooltip.style.left = `${e.clientX + 12}px`;
      tooltip.style.top = `${e.clientY - 34}px`;
    });
    cell.addEventListener('pointermove', (e) => {
      tooltip.style.left = `${e.clientX + 12}px`;
      tooltip.style.top = `${e.clientY - 34}px`;
    });
    cell.addEventListener('pointerleave', () => {
      tooltip.classList.add('hidden');
    });

    grid.appendChild(cell);
  }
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

async function fetchClientFallback() {
  const [profileRes, reposRes, eventsRes, contribRes] = await Promise.allSettled([
    fetch(`https://api.github.com/users/${GITHUB_USER}`).then((r) => r.ok ? r.json() : null),
    fetch(`https://api.github.com/users/${GITHUB_USER}/repos?sort=updated&per_page=6`).then((r) => r.ok ? r.json() : []),
    fetch(`https://api.github.com/users/${GITHUB_USER}/events/public?per_page=10`).then((r) => r.ok ? r.json() : []),
    fetch(`https://github-contributions-api.jogruber.de/v4/${GITHUB_USER}?y=last`).then((r) => r.ok ? r.json() : null),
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
        summary: ev.type === 'PushEvent' && ev.payload?.commits?.[0]?.message
          ? ev.payload.commits[0].message.split('\n')[0]
          : ev.type.replace(/Event$/, ''),
        createdAt: ev.created_at,
      }))
    : [];

  const contributions = contribRes.status === 'fulfilled' && contribRes.value?.contributions
    ? {
        total: contribRes.value.total?.lastYear ?? contribRes.value.contributions.reduce((s, d) => s + (d.count || 0), 0),
        days: contribRes.value.contributions,
      }
    : null;

  return { live: Boolean(contributions || events.length || repos.length), profile, repos, events, contributions };
}

async function loadGitHubActivity() {
  const totalEl = document.getElementById('gh-total-count');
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

  if (data.contributions && data.contributions.days) {
    renderHeatmap(data.contributions.days);
    totalEl.textContent = `${data.contributions.total} / yr`;
  } else {
    renderHeatmap(null);
    totalEl.textContent = 'Live';
  }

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
  loadGitHubActivity();
});
