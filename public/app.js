'use strict';

const GITHUB_USER = 'sarthak-panda';

const PROJECTS = {
  'gang-scheduler': {
    title: 'Linux Kernel Gang Scheduler',
    meta: 'Mar 2025 • Operating Systems • IIT Delhi',
    tags: [{ label: 'C++', cls: 'tag-crimson' }, { label: 'Linux', cls: 'tag-slate' }],
    url: `https://github.com/${GITHUB_USER}`,
    points: [
      'Custom Linux gang scheduling class co-scheduling HPC threads simultaneously across cores.',
      'Added kernel syscalls (sys_register_gang, sys_exit_gang, sys_list) and linked-list runqueues.',
      'IPI-based cross-core synchronization with per-CPU variables and timer callbacks.',
    ],
  },
  'block-driver': {
    title: 'Smart Block Device Driver',
    meta: 'Apr 2025 • Operating Systems • IIT Delhi',
    tags: [{ label: 'C++', cls: 'tag-crimson' }, { label: 'Linux', cls: 'tag-slate' }],
    url: `https://github.com/${GITHUB_USER}`,
    points: [
      'Loadable Linux kernel module built on the multi-queue block layer (blk-mq).',
      'Async writes with workqueue-managed in-memory caching and runtime procfs size tuning.',
      'Validated coherency on ext4 loopback devices with automated direct I/O stress tests.',
    ],
  },
  'cuda-matrix': {
    title: 'CUDA Parallel Matrix Rearrangement',
    meta: 'Apr 2025 • Parallel Programming • IIT Delhi',
    tags: [{ label: 'CUDA', cls: 'tag-emerald' }, { label: 'C++', cls: 'tag-slate' }],
    url: `https://github.com/${GITHUB_USER}`,
    points: [
      'GPU frequency counting across CUDA block threads using lock-free atomic increments.',
      'Shared-memory Blelloch scan (upsweep + downsweep) for O(log n) exclusive prefix sums.',
      'Rearranges matrix entries so each cell equals the max of its top-left submatrix.',
    ],
  },
  'tcp-udp-sdn': {
    title: 'TCP-over-UDP SDN Protocol',
    meta: 'Oct 2024 • Computer Networks • IIT Delhi',
    tags: [{ label: 'Python', cls: 'tag-slate' }, { label: 'C++', cls: 'tag-slate' }],
    url: `https://github.com/${GITHUB_USER}`,
    points: [
      'Reliable transport over UDP with cumulative ACKs, timeout resends, and fast recovery.',
      'Implemented TCP Reno (slow-start, AIMD) and TCP Cubic congestion control.',
      'Benchmarked throughput, RTT, and Jain fairness on linear & dumbbell Mininet topologies.',
    ],
  },
};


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

  setInterval(() => {
    const sched = (1.6 + Math.random() * 0.4).toFixed(1);
    const blk = Math.floor(236 + Math.random() * 14);
    const cuda = (0.35 + Math.random() * 0.12).toFixed(2);
    const mcp = Math.floor(295 + Math.random() * 35);
    const elS = document.getElementById('st-sched-avg');
    const elB = document.getElementById('st-blk-avg');
    const elC = document.getElementById('st-cuda-avg');
    const elM = document.getElementById('st-mcp-avg');
    if (elS) elS.textContent = `${sched}us`;
    if (elB) elB.textContent = `${blk}k`;
    if (elC) elC.textContent = `${cuda}ms`;
    if (elM) elM.textContent = `${mcp}ms`;
  }, 2400);

  const COMMANDS = {
    help: 'Commands: whoami, exp, projects, skills, blog, contact, clear',
    whoami: 'Sarthak Panda | IIT Delhi Dual Degree CSE (CGPA 9.05, Dept. Rank 8)',
    exp: 'Goldman Sachs GenAI Team (2026) | IIT Delhi SURA SVP Research (2024)',
    projects: 'Linux Gang Scheduler | Smart Block Driver | CUDA Parallel Matrix | TCP-over-UDP SDN',
    skills: 'C/C++, Python, CUDA, Linux Kernel, OpenMP, MPI, PyTorch, MCP, DeepEval, Ragas',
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
    out.textContent = COMMANDS[cmd] || `command not found: ${raw} (try 'help')`;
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
  const section = document.getElementById('live-repos-section');
  if (!container || !section) return;

  const list = repos && repos.length ? repos.slice(0, 3) : [];
  if (!list.length) {
    section.classList.add('hidden');
    return;
  }

  section.classList.remove('hidden');
  container.innerHTML = '';
  for (const r of list) {
    const a = document.createElement('a');
    a.href = r.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'card repo-pill-card spotlight';

    const name = document.createElement('span');
    name.className = 'repo-name';
    name.textContent = r.name;

    const meta = document.createElement('span');
    meta.className = 'repo-lang';
    meta.textContent = r.stars > 0 ? `${r.language} • ★${r.stars}` : r.language;

    a.appendChild(name);
    a.appendChild(meta);
    container.appendChild(a);
  }
  initSpotlights();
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
function initProjectModal() {
  const modal = document.getElementById('project-modal');
  const closeBtn = document.getElementById('modal-close');
  const titleEl = document.getElementById('modal-title');
  const metaEl = document.getElementById('modal-meta');
  const pointsEl = document.getElementById('modal-points');
  const tagsEl = document.getElementById('modal-tags');
  const ghLink = document.getElementById('modal-gh-link');

  function openProject(key) {
    const p = PROJECTS[key];
    if (!p) return;
    titleEl.textContent = p.title;
    metaEl.textContent = p.meta;
    ghLink.href = p.url;
    pointsEl.innerHTML = p.points.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('');
    tagsEl.innerHTML = p.tags.map((t) => `<span class="tag ${t.cls}">${escapeHtml(t.label)}</span>`).join('');
    modal.classList.remove('hidden');
  }

  function closeModal() {
    modal.classList.add('hidden');
  }

  document.querySelectorAll('.project-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('a')) return; // let the GitHub arrow link work without opening the modal
      openProject(card.dataset.project);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openProject(card.dataset.project);
      }
    });
  });

  closeBtn.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initTerminal();
  initProjectModal();
  loadGitHubActivity();
});
