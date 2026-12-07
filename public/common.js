/* ==========================================================================
   Shared across all pages: theme toggle, animated background, nav, reveal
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

  let skip = false;
  function tick() {
    if (document.hidden) { requestAnimationFrame(tick); return; }
    if (document.body.classList.contains('bg-lite') && (skip = !skip)) { requestAnimationFrame(tick); return; } // half rate while the 3D stack plays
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
  initNavAndReveal();
});
