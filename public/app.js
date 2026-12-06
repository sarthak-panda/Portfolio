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

const FALLBACK_BLOGS = [
  {
    id: 'gang-scheduler-notes',
    title: 'Co-Scheduling HPC Threads in the Linux Kernel',
    summary: 'Notes on building a custom gang scheduling class with IPI synchronization, per-CPU state, and custom runqueues.',
    tags: ['Linux Kernel', 'C', 'HPC'],
    readTime: '4 min read',
    createdAt: '2026-04-12T10:00:00.000Z',
    content: '## Why Gang Scheduling Matters\n\nWhen parallel HPC threads communicate through fine-grained barriers, descheduling even one worker stalls the rest of the group.\n\n- Registered custom scheduling callbacks.\n- Exposed `sys_register_gang`, `sys_exit_gang`, and `sys_list`.\n- Coordinated context switches using IPIs.',
  },
  {
    id: 'mcp-eval-framework-notes',
    title: 'Evaluating Multi-Server MCP Agents with LLM-as-a-Judge',
    summary: 'Practical lessons from scoring tool selection, argument accuracy, and groundedness across document attachments.',
    tags: ['GenAI', 'MCP', 'Python'],
    readTime: '3 min read',
    createdAt: '2026-08-18T14:30:00.000Z',
    content: '## Breaking Down Agent Quality\n\nSplitting evaluation into **Tool Correctness**, **Argument Correctness**, and **Groundedness** makes regressions obvious.',
  },
];

let blogState = {
  posts: [],
  isAdmin: false,
  activePostId: null,
};

/* ==========================================================================
   1. Animated Interactive Network Graph Background (3D Parallax + Pulses)
   ========================================================================== */
function initGraphBackground() {
  const canvas = document.getElementById('bg-graph');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  let width = 0;
  let height = 0;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let nodes = [];
  let pulses = [];
  const isLight = () => document.documentElement.getAttribute('data-theme') === 'light';
  // [crimson, cyan] rgb strings per theme (darker hues so the graph stays visible on a light page)
  const palette = () => (isLight()
    ? { crimson: '200, 30, 58', cyan: '13, 148, 136', boost: 1.5 }
    : { crimson: '225, 66, 88', cyan: '56, 226, 216', boost: 1 });
  const mouse = { x: -9999, y: -9999, active: false };

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = Math.max(38, Math.min(82, Math.floor((width * height) / 18500)));
    nodes = Array.from({ length: count }, (_, idx) => {
      const biasRight = idx % 3 === 0;
      const x = biasRight ? width * (0.48 + Math.random() * 0.52) : Math.random() * width;
      const y = Math.random() * height;
      const z = 0.45 + Math.random() * 0.85;
      return {
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 0.38 * z,
        vy: (Math.random() - 0.5) * 0.38 * z,
        r: (1.2 + Math.random() * 1.5) * z,
        accent: idx % 5 === 0 ? 'crimson' : 'cyan',
      };
    });
    pulses = [];
  }

  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.active = true;
  }, { passive: true });
  window.addEventListener('pointerleave', () => {
    mouse.active = false;
  });

  resize();

  const maxDist = 165;

  function tick() {
    ctx.clearRect(0, 0, width, height);

    for (const n of nodes) {
      n.x += n.vx;
      n.y += n.vy;

      if (n.x < -30) n.x = width + 30;
      if (n.x > width + 30) n.x = -30;
      if (n.y < -30) n.y = height + 30;
      if (n.y > height + 30) n.y = -30;

      if (mouse.active) {
        const dx = n.x - mouse.x;
        const dy = n.y - mouse.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 1 && dist < 130) {
          const force = ((130 - dist) / 130) * 0.04;
          n.x += (dx / dist) * force * 8;
          n.y += (dy / dist) * force * 8;
        }
      }
    }

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.hypot(dx, dy);
        if (dist < maxDist) {
          const alpha = (1 - dist / maxDist) * 0.24;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          const pal = palette();
          ctx.strokeStyle = a.accent === 'crimson' && b.accent === 'crimson'
            ? `rgba(${pal.crimson}, ${alpha * 1.15 * pal.boost})`
            : `rgba(${pal.cyan}, ${alpha * pal.boost})`;
          ctx.lineWidth = 0.9;
          ctx.stroke();

          if (pulses.length < 18 && Math.random() < 0.00075) {
            pulses.push({
              a,
              b,
              t: 0,
              speed: 0.012 + Math.random() * 0.014,
              color: Math.random() < 0.35 ? 'crimson' : 'cyan',
            });
          }
        }
      }

      if (mouse.active) {
        const md = Math.hypot(a.x - mouse.x, a.y - mouse.y);
        if (md < 175) {
          const alpha = (1 - md / 175) * 0.34;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(mouse.x, mouse.y);
          ctx.strokeStyle = `rgba(${palette().cyan}, ${alpha * palette().boost})`;
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }
      }
    }

    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.t += p.speed;
      if (p.t >= 1) {
        pulses.splice(i, 1);
        continue;
      }
      const px = p.a.x + (p.b.x - p.a.x) * p.t;
      const py = p.a.y + (p.b.y - p.a.y) * p.t;
      ctx.beginPath();
      ctx.arc(px, py, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${palette()[p.color]}, 0.92)`;
      ctx.fill();
    }

    for (const n of nodes) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fillStyle = isLight()
        ? (n.accent === 'crimson' ? 'rgba(200, 30, 58, 0.7)' : 'rgba(13, 148, 136, 0.65)')
        : (n.accent === 'crimson' ? 'rgba(225, 66, 88, 0.65)' : 'rgba(130, 232, 235, 0.58)');
      ctx.fill();
    }

    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}

/* ==========================================================================
   2. Mouse Spotlight Effect on Cards
   ========================================================================== */
function initSpotlights() {
  document.querySelectorAll('.spotlight').forEach((card) => {
    if (card.dataset.spotlightBound) return;
    card.dataset.spotlightBound = '1';
    card.addEventListener('pointermove', (e) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      card.style.setProperty('--my', `${e.clientY - rect.top}px`);
    });
  });
}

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
    blog: 'Scroll to #blog to read notes. Owner sign-in unlocks post authoring.',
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
  });
}

/* ==========================================================================
   4. Safe Minimal Markdown Renderer (Escapes HTML first to prevent XSS)
   ========================================================================== */
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineMarkdown(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return out;
}

function renderMarkdown(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let inCode = false;
  let codeLines = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      closeList();
      if (inCode) {
        html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }

    if (trimmed.startsWith('### ')) {
      closeList();
      html.push(`<h3>${renderInlineMarkdown(trimmed.slice(4))}</h3>`);
      continue;
    }

    if (trimmed.startsWith('## ')) {
      closeList();
      html.push(`<h2>${renderInlineMarkdown(trimmed.slice(3))}</h2>`);
      continue;
    }

    if (trimmed.startsWith('# ')) {
      closeList();
      html.push(`<h2>${renderInlineMarkdown(trimmed.slice(2))}</h2>`);
      continue;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${renderInlineMarkdown(trimmed.slice(2))}</li>`);
      continue;
    }

    closeList();
    html.push(`<p>${renderInlineMarkdown(trimmed)}</p>`);
  }

  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }
  closeList();
  return html.join('\n');
}

/* ==========================================================================
   5. Blog Subsection (Visitors Read-Only, Authenticated Owner UI CRUD)
   ========================================================================== */
function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function updateAdminUI() {
  const loginBtn = document.getElementById('btn-admin-login');
  const toolbar = document.getElementById('admin-toolbar');
  if (blogState.isAdmin) {
    loginBtn.classList.add('hidden');
    toolbar.classList.remove('hidden');
  } else {
    loginBtn.classList.remove('hidden');
    toolbar.classList.add('hidden');
  }
  renderBlogGrid();
}

function renderBlogGrid() {
  const grid = document.getElementById('blog-grid');
  const countPill = document.getElementById('blog-count-pill');
  if (!grid) return;

  const posts = blogState.posts;
  if (countPill) {
    countPill.textContent = `${posts.length} ${posts.length === 1 ? 'post' : 'posts'}`;
  }

  grid.innerHTML = '';
  if (!posts.length) {
    const empty = document.createElement('div');
    empty.className = 'card blog-empty';
    empty.textContent = blogState.isAdmin
      ? 'No posts yet. Click "+ New Post" to publish your first note.'
      : 'No blog posts published yet.';
    grid.appendChild(empty);
    return;
  }

  for (const post of posts) {
    const card = document.createElement('article');
    card.className = 'card blog-card spotlight';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');

    const meta = document.createElement('div');
    meta.className = 'blog-card-meta';
    meta.innerHTML = `<span>${escapeHtml(formatDate(post.createdAt))}</span><span>${escapeHtml(post.readTime || '3 min read')}</span>`;

    const title = document.createElement('h3');
    title.textContent = post.title;

    const summary = document.createElement('p');
    summary.className = 'blog-card-summary';
    summary.textContent = post.summary;

    const foot = document.createElement('div');
    foot.className = 'blog-card-foot';

    const tagsDiv = document.createElement('div');
    tagsDiv.className = 'tags';
    (post.tags || []).slice(0, 3).forEach((t, idx) => {
      const span = document.createElement('span');
      span.className = `tag ${idx === 0 ? 'tag-cyan' : 'tag-slate'}`;
      span.textContent = t;
      tagsDiv.appendChild(span);
    });
    foot.appendChild(tagsDiv);

    if (blogState.isAdmin) {
      const actions = document.createElement('div');
      actions.className = 'blog-card-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-tiny';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openEditorModal(post);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-tiny del';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteBlogPost(post.id, post.title);
      });

      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      foot.appendChild(actions);
    } else {
      const arrow = document.createElement('span');
      arrow.className = 'card-arrow';
      arrow.innerHTML = '&rarr;';
      foot.appendChild(arrow);
    }

    card.appendChild(meta);
    card.appendChild(title);
    card.appendChild(summary);
    card.appendChild(foot);

    card.addEventListener('click', () => openReaderModal(post));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openReaderModal(post);
      }
    });

    grid.appendChild(card);
  }

  initSpotlights();
}

function openReaderModal(post) {
  const modal = document.getElementById('blog-reader-modal');
  document.getElementById('reader-meta').textContent = `${formatDate(post.createdAt)} • ${post.readTime || '3 min read'}`;
  document.getElementById('reader-title').textContent = post.title;

  const tagsEl = document.getElementById('reader-tags');
  tagsEl.innerHTML = (post.tags || [])
    .map((t, idx) => `<span class="tag ${idx === 0 ? 'tag-cyan' : 'tag-slate'}">${escapeHtml(t)}</span>`)
    .join('');

  document.getElementById('reader-body').innerHTML = renderMarkdown(post.content);

  const adminFoot = document.getElementById('reader-admin-foot');
  blogState.activePostId = post.id;
  if (blogState.isAdmin) {
    adminFoot.classList.remove('hidden');
  } else {
    adminFoot.classList.add('hidden');
  }

  modal.classList.remove('hidden');
}

function openEditorModal(post = null) {
  const modal = document.getElementById('blog-editor-modal');
  const heading = document.getElementById('editor-title');
  const saveBtn = document.getElementById('editor-save-btn');
  const errEl = document.getElementById('editor-error');

  errEl.classList.add('hidden');
  document.getElementById('editor-post-id').value = post ? post.id : '';
  document.getElementById('editor-post-title').value = post ? post.title : '';
  document.getElementById('editor-post-tags').value = post && Array.isArray(post.tags) ? post.tags.join(', ') : '';
  document.getElementById('editor-post-summary').value = post ? post.summary : '';
  document.getElementById('editor-post-content').value = post ? post.content : '';

  heading.textContent = post ? 'Edit Blog Post' : 'New Blog Post';
  saveBtn.textContent = post ? 'Save Changes' : 'Publish Post';

  // Reset to Write tab
  setEditorTab('write');
  modal.classList.remove('hidden');
  document.getElementById('editor-post-title').focus();
}

function setEditorTab(tabName) {
  const tabs = document.querySelectorAll('[data-editor-tab]');
  const textarea = document.getElementById('editor-post-content');
  const preview = document.getElementById('editor-preview-pane');

  tabs.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.editorTab === tabName);
  });

  if (tabName === 'preview') {
    preview.innerHTML = renderMarkdown(textarea.value || '*Nothing to preview yet.*');
    textarea.classList.add('hidden');
    preview.classList.remove('hidden');
  } else {
    preview.classList.add('hidden');
    textarea.classList.remove('hidden');
  }
}

async function deleteBlogPost(id, title) {
  if (!window.confirm(`Delete "${title}"?`)) return;
  try {
    const res = await fetch(`/api/blogs/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.status === 401) {
      blogState.isAdmin = false;
      updateAdminUI();
      return;
    }
    if (!res.ok) throw new Error('Delete failed');
    blogState.posts = blogState.posts.filter((p) => p.id !== id);
    document.getElementById('blog-reader-modal').classList.add('hidden');
    renderBlogGrid();
  } catch {
    window.alert('Could not delete post. Check your admin session.');
  }
}

async function initBlogSection() {
  const loginModal = document.getElementById('admin-login-modal');
  const loginForm = document.getElementById('admin-login-form');
  const loginInput = document.getElementById('admin-password-input');
  const loginError = document.getElementById('login-error');

  const readerModal = document.getElementById('blog-reader-modal');
  const editorModal = document.getElementById('blog-editor-modal');
  const editorForm = document.getElementById('blog-editor-form');
  const editorError = document.getElementById('editor-error');

  // Wire controls
  document.getElementById('btn-admin-login').addEventListener('click', () => {
    loginError.classList.add('hidden');
    loginInput.value = '';
    loginModal.classList.remove('hidden');
    loginInput.focus();
  });

  document.getElementById('btn-new-post').addEventListener('click', () => openEditorModal(null));

  document.getElementById('btn-export-blogs').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(blogState.posts, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'blogs.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('btn-admin-logout').addEventListener('click', async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error
    }
    blogState.isAdmin = false;
    updateAdminUI();
  });

  document.getElementById('login-close').addEventListener('click', () => loginModal.classList.add('hidden'));
  document.getElementById('reader-close').addEventListener('click', () => readerModal.classList.add('hidden'));
  document.getElementById('editor-close').addEventListener('click', () => editorModal.classList.add('hidden'));
  document.getElementById('editor-cancel-btn').addEventListener('click', () => editorModal.classList.add('hidden'));

  [loginModal, readerModal, editorModal].forEach((m) => {
    m.addEventListener('click', (e) => {
      if (e.target === m) m.classList.add('hidden');
    });
  });

  document.querySelectorAll('[data-editor-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setEditorTab(btn.dataset.editorTab));
  });

  document.getElementById('reader-edit-btn').addEventListener('click', () => {
    const post = blogState.posts.find((p) => p.id === blogState.activePostId);
    if (!post) return;
    readerModal.classList.add('hidden');
    openEditorModal(post);
  });

  document.getElementById('reader-delete-btn').addEventListener('click', () => {
    const post = blogState.posts.find((p) => p.id === blogState.activePostId);
    if (!post) return;
    deleteBlogPost(post.id, post.title);
  });

  // Login submit
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.add('hidden');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: loginInput.value }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        loginError.textContent = err.error || 'Invalid passphrase.';
        loginError.classList.remove('hidden');
        return;
      }
      blogState.isAdmin = true;
      loginModal.classList.add('hidden');
      updateAdminUI();
    } catch {
      loginError.textContent = 'Admin sign-in requires the Node/Docker server.';
      loginError.classList.remove('hidden');
    }
  });

  // Save/publish blog post
  editorForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    editorError.classList.add('hidden');

    const id = document.getElementById('editor-post-id').value.trim();
    const payload = {
      title: document.getElementById('editor-post-title').value.trim(),
      tags: document.getElementById('editor-post-tags').value.trim(),
      summary: document.getElementById('editor-post-summary').value.trim(),
      content: document.getElementById('editor-post-content').value.trim(),
    };

    try {
      const url = id ? `/api/blogs/${encodeURIComponent(id)}` : '/api/blogs';
      const method = id ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        blogState.isAdmin = false;
        updateAdminUI();
        editorModal.classList.add('hidden');
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        editorError.textContent = data.error || 'Could not save post.';
        editorError.classList.remove('hidden');
        return;
      }
      if (id) {
        const idx = blogState.posts.findIndex((p) => p.id === id);
        if (idx !== -1) blogState.posts[idx] = data.post;
      } else {
        blogState.posts.unshift(data.post);
      }
      editorModal.classList.add('hidden');
      renderBlogGrid();
    } catch {
      editorError.textContent = 'Network error while saving post.';
      editorError.classList.remove('hidden');
    }
  });

  // Initial fetch of blogs + auth status
  try {
    const [blogsRes, authRes] = await Promise.all([
      fetch('/api/blogs'),
      fetch('/api/auth/status'),
    ]);
    if (blogsRes.ok) {
      const bData = await blogsRes.json();
      blogState.posts = Array.isArray(bData.posts) ? bData.posts : [];
    } else {
      blogState.posts = FALLBACK_BLOGS;
    }
    if (authRes.ok) {
      const aData = await authRes.json();
      blogState.isAdmin = Boolean(aData.authenticated);
    }
  } catch {
    blogState.posts = FALLBACK_BLOGS;
    blogState.isAdmin = false;
  }

  updateAdminUI();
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
    card.addEventListener('click', () => openProject(card.dataset.project));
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

function initNavAndReveal() {
  const toggle = document.getElementById('menu-toggle');
  const links = document.getElementById('nav-links');

  toggle?.addEventListener('click', () => {
    const isOpen = links.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(isOpen));
  });

  links?.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', () => {
      links.classList.remove('open');
      toggle?.setAttribute('aria-expanded', 'false');
    });
  });

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.08 }
  );

  document.querySelectorAll('.reveal').forEach((el) => observer.observe(el));
}

document.addEventListener('DOMContentLoaded', () => {
  initGraphBackground();
  initSpotlights();
  initTerminal();
  initProjectModal();
  initNavAndReveal();
  initBlogSection();
  loadGitHubActivity();
});


/* ==========================================================================
   Theme toggle (light / dark), persisted in localStorage
   ========================================================================== */
(function initThemeToggle() {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;
  const root = document.documentElement;
  const sync = () => {
    const light = root.getAttribute('data-theme') === 'light';
    btn.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
  };
  sync();
  btn.addEventListener('click', () => {
    const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (e) {}
    sync();
  });
})();
