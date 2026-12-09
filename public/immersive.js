/* ==========================================================================
   Immersive 3D layer (Three.js, vendored, lazy-loaded)
   1. #stack      : isometric layered system diagram that "explodes" on scroll
   2. #interests  : four live 3D cards (CPU package, CUDA grid launch,
                    network topology, neural / MCP pipeline)
   Everything is procedural: no external models, textures or CDNs.
   ========================================================================== */
'use strict';

(function () {
  const stackSec = document.getElementById('stack');
  const interests = document.getElementById('interests');
  const connect = document.getElementById('connect-globe');
  if (!stackSec && !interests && !connect) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = document.documentElement;
  const assetVer = (((document.currentScript && document.currentScript.src) || '').match(/[?&]v=([0-9a-f]+)/) || [])[1];
  /** Tells the preloader (preload.js) that the 3D layer is warmed up, or has settled on the 2D fallback. */
  const ready = () => { window.__sp3d = true; document.dispatchEvent(new Event('sp:3d')); };
  /** Switches one scene (or all, with no argument) to its 2D fallback. */
  const fail = (name, why) => {
    if (name) root.classList.add(`fb-${name}`); else { root.classList.add('no3d'); ready(); }
    try { console.info(`[3d] using 2D fallback${name ? ` for ${name}` : ''}${why ? `: ${why}` : ''}`); } catch { /* ignore */ }
  };

  /* ?3d=off / ?3d=on applies to this page view only (nothing is remembered), so a visitor is never stuck in one mode.
     An earlier build stored the choice; clear it so those browsers go back to automatic. */
  const pref = (() => {
    try { localStorage.removeItem('sp-3d'); } catch { /* ignore */ }
    try {
      const q = new URLSearchParams(location.search).get('3d');
      return q === 'off' || q === 'on' ? q : null;
    } catch { return null; }
  })();

  /** WebGL must exist, be hardware-backed and actually draw: a context that can be created but renders nothing is the failure seen on some Linux GPUs. */
  function probeWebGL() {
    if (pref === 'off') return 'turned off with ?3d=off';
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 16;
      const opts = { failIfMajorPerformanceCaveat: pref !== 'on', alpha: false, antialias: false };
      const gl = c.getContext('webgl2', opts) || c.getContext('webgl', opts);
      if (!gl) return 'no usable WebGL context';
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const name = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      if (pref !== 'on' && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name)) return `software renderer (${name})`;
      gl.clearColor(1, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const px = new Uint8Array(4);
      gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (gl.isContextLost() || px[0] < 200 || px[1] > 60) return 'test draw did not render';
      return '';
    } catch (e) { return `probe threw (${e && e.message})`; }
  }
  const probeIssue = probeWebGL();
  if (probeIssue) { fail(null, probeIssue); return; }

  /* Start right away (the preloader covers the wait): fetch three.js, build every scene, and draw a few frames so shaders
     are compiled and buffers uploaded before the visitor can scroll to them. */
  import(`/vendor/three/three.module.min.js${assetVer ? `?v=${assetVer}` : ''}`)
    .then((THREE) => { try { boot(THREE); } catch (e) { fail(null, `boot failed: ${e && e.message}`); } })
    .catch((e) => fail(null, `three.js failed to load: ${e && e.message}`));

  /* ------------------------------------------------------------------ */
  function boot(THREE) {
    const isLight = () => document.documentElement.getAttribute('data-theme') === 'light';
    const clamp01 = (x) => Math.min(1, Math.max(0, x));
    const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
    const lerp = (a, b, k) => a + (b - a) * k;
    const rand = (() => { let s = 1337; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

    const tickers = []; // { visible, tick(t, dt), name, renderer }

    /** Watches a scene's renderer: context loss, or a canvas that never actually shows anything, switches that scene to 2D. */
    function guard(name, renderer, entry) {
      entry.name = name; entry.renderer = renderer; entry.frames = 0;
      renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); entry.dead = true; fail(name, 'context lost'); });
    }
    /** Reads back a block of the canvas right after a render; fully transparent means nothing was drawn. */
    function looksBlank(renderer) {
      try {
        const gl = renderer.getContext();
        const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
        if (!W || !H) return null; // not laid out yet: no verdict
        const w = Math.min(W, 320), h = Math.min(H, 240);
        const buf = new Uint8Array(w * h * 4);
        gl.readPixels(Math.floor((W - w) / 2), Math.floor((H - h) / 2), w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        for (let i = 3; i < buf.length; i += 4) if (buf[i] > 8) return false;
        return true;
      } catch { return false; }
    }
    // Reduced motion: keep the ambient scenes alive (they are contained, decorative loops) but calmer.
    // Freezing them looked like a bug on Windows machines that have OS animation effects turned off.
    const TS = reduced ? 0.45 : 1;

    /* ---------- shared helpers ---------- */
    function textTexture(text, { w = 512, h = 160, bg = '#ffffff', fg = '#0b1020', size = 64, mono = true } = {}) {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = bg; x.fillRect(0, 0, w, h);
      x.fillStyle = fg;
      x.font = `700 ${size}px ${mono ? "'JetBrains Mono', ui-monospace, monospace" : "'Inter', system-ui, sans-serif"}`;
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(text, w / 2, h / 2 + 4);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    }
    function iconTexture(draw, bg) {
      const c = document.createElement('canvas');
      c.width = c.height = 160;
      const x = c.getContext('2d');
      x.fillStyle = bg; x.fillRect(0, 0, 160, 160);
      x.strokeStyle = '#fff'; x.fillStyle = '#fff'; x.lineWidth = 9; x.lineCap = 'round'; x.lineJoin = 'round';
      draw(x);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }
    function glowTexture() {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const x = c.getContext('2d');
      const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(c);
    }
    const GLOW = glowTexture();
    const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.2, ...o });
    const emissive = (color, k = 0.5, o = {}) => std(color, { emissive: color, emissiveIntensity: k, ...o });

    /* =====================================================================
       1. ISOMETRIC LAYERED STACK
       ===================================================================== */
    const safe = (name, fn) => { try { fn(); } catch (e) { fail(name, e && e.message); } };
    if (stackSec) safe('stack', initStack);

    function initStack() {
      const canvas = document.getElementById('stack-canvas');
      const labelHost = document.getElementById('stack-labels');
      const labelEls = Array.from(labelHost.querySelectorAll('.stack-label'));
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 300);
      scene.add(new THREE.AmbientLight(0xffffff, 1.15));
      const sun = new THREE.DirectionalLight(0xffffff, 1.9);
      sun.position.set(9, 16, 7);
      scene.add(sun);
      const rim = new THREE.PointLight(0x8b7cf6, 120, 40);
      rim.position.set(-8, -3, 8);
      scene.add(rim);

      const SZ = 9;
      const SLAB = [0x2f7df6, 0x4768f5, 0x6556ee, 0x7a45e8];
      const LAYERS = [];

      function makeLayer(i) {
        const g = new THREE.Group();
        const slabMat = std(SLAB[i], { transparent: true, opacity: 0.93, roughness: 0.3, metalness: 0.1, emissive: SLAB[i], emissiveIntensity: 0.16 });
        const slab = new THREE.Mesh(new THREE.BoxGeometry(SZ, 0.16, SZ), slabMat);
        g.add(slab);
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(slab.geometry),
          new THREE.LineBasicMaterial({ color: 0xbfd4ff, transparent: true, opacity: 0.55 })
        );
        g.add(edges);
        const grid = new THREE.GridHelper(SZ - 0.4, 9, 0xffffff, 0xffffff);
        grid.material.transparent = true; grid.material.opacity = 0.12;
        grid.position.y = 0.09;
        g.add(grid);
        const content = new THREE.Group();
        content.position.y = 0.1;
        g.add(content);
        scene.add(g);
        const L = { g, slab, slabMat, content, y: 0, glow: 0 };
        LAYERS.push(L);
        return L;
      }
      for (let i = 0; i < 4; i++) makeLayer(i);
      const anim = [];

      /* --- L0 user space: app tiles --- */
      {
        const c = LAYERS[0].content;
        const icons = [
          [(x) => { x.beginPath(); x.moveTo(40, 50); x.lineTo(80, 80); x.lineTo(40, 110); x.stroke(); x.beginPath(); x.moveTo(90, 112); x.lineTo(125, 112); x.stroke(); }, '#0ea5e9'],
          [(x) => { x.strokeRect(36, 44, 88, 62); x.beginPath(); x.moveTo(60, 106); x.lineTo(52, 128); x.lineTo(82, 106); x.stroke(); }, '#e14258'],
          [(x) => { for (let k = 0; k < 4; k++) { x.beginPath(); x.moveTo(42, 46 + k * 22); x.lineTo(118 - (k === 3 ? 30 : 0), 46 + k * 22); x.stroke(); } }, '#8b5cf6'],
          [(x) => { x.beginPath(); x.arc(80, 80, 38, 0, Math.PI * 2); x.stroke(); x.beginPath(); x.moveTo(80, 80); x.lineTo(80, 54); x.moveTo(80, 80); x.lineTo(100, 90); x.stroke(); }, '#10b981'],
        ];
        const pos = [[-2.1, -1.8], [1.9, -1.9], [-1.9, 1.9], [2.1, 1.7]];
        icons.forEach(([draw, bg], i) => {
          const tile = new THREE.Group();
          const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.28, 1.5), std(0xf5f7ff, { roughness: 0.25 }));
          const top = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), new THREE.MeshBasicMaterial({ map: iconTexture(draw, bg) }));
          top.rotation.x = -Math.PI / 2; top.position.y = 0.15;
          tile.add(base, top);
          tile.position.set(pos[i][0], 0.5, pos[i][1]);
          c.add(tile);
          anim.push((t) => { tile.position.y = 0.55 + Math.sin(t * 1.4 + i * 1.7) * 0.12; tile.rotation.y = Math.sin(t * 0.5 + i) * 0.12; });
        });
        // central request ring
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.05, 12, 64), emissive(0x7dd3fc, 0.9));
        ring.rotation.x = Math.PI / 2; ring.position.y = 0.25;
        c.add(ring);
        anim.push((t) => { const k = (t * 0.6) % 1; ring.scale.setScalar(1 + k * 1.6); ring.material.opacity = 1 - k; ring.material.transparent = true; });
      }

      /* --- L1 kernel: scheduler + block layer --- */
      let taskCubes = [], laneBars = [];
      {
        const c = LAYERS[1].content;
        const mk = (w, d, label, x, z) => {
          const g = new THREE.Group();
          const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, d), std(0xffffff, { roughness: 0.2 }));
          const top = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.92, 0.5), new THREE.MeshBasicMaterial({ map: textTexture(label, { w: 640, h: 128, size: 64 }) }));
          top.rotation.x = -Math.PI / 2; top.position.set(0, 0.26, d / 2 - 0.42);
          g.add(b, top); g.position.set(x, 0.33, z); c.add(g);
          return g;
        };
        mk(4.0, 2.4, 'gang_sched', -1.9, -1.4);
        mk(3.2, 2.4, 'blk-mq', 2.4, 1.5);
        // task tokens marching along the scheduler run-queue
        for (let i = 0; i < 6; i++) {
          const m = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 0.42), emissive(0xe14258, 0.6));
          m.userData.i = i; c.add(m); taskCubes.push(m);
        }
        for (let i = 0; i < 9; i++) {
          const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.26), emissive(0x38e2d8, 0.55));
          m.userData.i = i; c.add(m); laneBars.push(m);
        }
        anim.push((t) => {
          taskCubes.forEach((m) => {
            const k = ((t * 0.18 + m.userData.i / 6) % 1);
            const gang = Math.floor(t * 0.9) % 3; // three tasks hop up together = gang
            m.position.set(-3.5 + k * 3.3, 0.7 + ((m.userData.i % 3 === gang) ? 0.22 + Math.sin(t * 8) * 0.03 : 0), -0.9);
          });
          laneBars.forEach((m) => {
            const lane = m.userData.i % 3;
            const k = ((t * 0.35 + m.userData.i * 0.31) % 1);
            m.position.set(0.9 + k * 3.0, 0.62, 0.75 + lane * 0.42 + 0.0);
          });
        });
      }

      /* --- L2 network: nodes, dashed links, packets --- */
      {
        const c = LAYERS[2].content;
        const pts = [[-3, -2.4], [0, -3], [3, -2], [-3.4, 0.4], [0, 0], [3.2, 0.8], [-2, 3], [1.2, 3.2], [3.4, 3]].map(([x, z], i) => new THREE.Vector3(x, 0.45 + (i % 2) * 0.1, z));
        const cols = [0xe14258, 0x38e2d8, 0xfbbf24, 0x38e2d8, 0xffffff, 0xe14258, 0x34d399, 0x38e2d8, 0xfbbf24];
        pts.forEach((p, i) => {
          const n = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.34, 0.56), emissive(cols[i], 0.6, { roughness: 0.3 }));
          n.position.copy(p); c.add(n);
          const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: cols[i], transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
          s.scale.setScalar(1.8); s.position.copy(p); c.add(s);
        });
        const edges = [[0, 1], [1, 2], [0, 3], [1, 4], [2, 5], [3, 4], [4, 5], [3, 6], [4, 7], [5, 8], [6, 7], [7, 8], [4, 0], [4, 2]];
        const linkMat = new THREE.LineDashedMaterial({ color: 0xcfe0ff, dashSize: 0.28, gapSize: 0.18, transparent: true, opacity: 0.75 });
        edges.forEach(([a, b]) => {
          const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([pts[a], pts[b]]), linkMat);
          l.computeLineDistances(); c.add(l);
        });
        const packets = Array.from({ length: 12 }, (_, i) => {
          const m = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), emissive(0xffffff, 1.2));
          c.add(m);
          return { m, e: edges[i % edges.length], k: rand(), s: 0.25 + rand() * 0.3, dir: rand() > 0.5 ? 1 : -1 };
        });
        anim.push((t, dt) => {
          linkMat.dashOffset -= dt * 0.5;
          packets.forEach((p) => {
            p.k += dt * p.s;
            if (p.k > 1) { p.k = 0; p.e = edges[Math.floor(rand() * edges.length)]; p.dir = rand() > 0.5 ? 1 : -1; }
            const a = pts[p.e[0]], b = pts[p.e[1]];
            const k = p.dir > 0 ? p.k : 1 - p.k;
            p.m.position.lerpVectors(a, b, k);
          });
        });
      }

      /* --- L3 hardware: CPU package, GPU SM array, memory stacks --- */
      {
        const c = LAYERS[3].content;
        const pkg = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.3, 3.3), std(0x1e3a8a, { roughness: 0.35 }));
        pkg.position.set(-2.2, 0.25, 0.2); c.add(pkg);
        const die = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.14, 2.0), std(0x60a5fa, { roughness: 0.2, metalness: 0.5 }));
        die.position.set(-2.2, 0.47, 0.2); c.add(die);
        const cores = [];
        for (let r = 0; r < 4; r++) for (let q = 0; q < 4; q++) {
          const m = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.34), emissive(0x38e2d8, 0.2));
          m.position.set(-2.2 + (q - 1.5) * 0.43, 0.6, 0.2 + (r - 1.5) * 0.43);
          m.userData.row = r; c.add(m); cores.push(m);
        }
        for (let i = 0; i < 20; i++) { // package pins
          const side = i % 4, off = -1.4 + (Math.floor(i / 4) * 0.7);
          const pin = new THREE.Mesh(new THREE.BoxGeometry(side % 2 ? 0.28 : 0.1, 0.06, side % 2 ? 0.1 : 0.28), std(0xe5e7eb, { metalness: 0.8 }));
          pin.position.set(-2.2 + (side === 0 ? -1.75 : side === 1 ? off : side === 2 ? 1.75 : off), 0.3, 0.2 + (side === 0 ? off : side === 1 ? -1.75 : side === 2 ? off : 1.75));
          c.add(pin);
        }
        const sms = [];
        for (let r = 0; r < 4; r++) for (let q = 0; q < 6; q++) {
          const m = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.42), emissive(0x34d399, 0.15));
          m.position.set(1.0 + q * 0.55, 0.42, -1.4 + r * 0.55); c.add(m); sms.push(m);
        }
        const mem = [];
        for (let s = 0; s < 2; s++) for (let k = 0; k < 5; k++) {
          const d = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.14, 32), std(0xc7d2fe, { metalness: 0.4 }));
          d.position.set(1.9 + s * 1.35, 0.3 + k * 0.17, 2.0 - s * 0.5); c.add(d); mem.push(d);
        }
        anim.push((t) => {
          const gang = Math.floor(t * 0.9) % 4;
          cores.forEach((m) => { const on = m.userData.row === gang; m.material.emissiveIntensity += ((on ? 1.1 : 0.15) - m.material.emissiveIntensity) * 0.15; });
          sms.forEach((m, i) => { m.material.emissiveIntensity = 0.25 + 0.55 * Math.max(0, Math.sin(t * 2.2 - (i % 6) * 0.7 - Math.floor(i / 6) * 0.5)); });
        });
      }

      /* --- vertical connectors + request pulses --- */
      const cornerXZ = [[-SZ / 2 + 0.2, SZ / 2 - 0.2], [SZ / 2 - 0.2, -SZ / 2 + 0.2]];
      const connMat = new THREE.LineDashedMaterial({ color: 0x9db8ff, dashSize: 0.3, gapSize: 0.22, transparent: true, opacity: 0.7 });
      const conns = cornerXZ.map(() => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
        const l = new THREE.Line(g, connMat); scene.add(l); return l;
      });
      const pulses = Array.from({ length: 5 }, (_, i) => {
        const g = new THREE.Group();
        g.add(new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })));
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: i % 2 ? 0xe14258 : 0x38e2d8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        s.scale.setScalar(1.3); g.add(s); scene.add(g);
        return { g, c: i % 2, off: i / 5, dir: i % 2 ? 1 : -1, sp: 0.16 + (i % 3) * 0.05 };
      });

      /* --- state: scroll progress, hover, pointer --- */
      const panel = document.getElementById('stack-panel');
      const items = Array.from(panel.querySelectorAll('.d-item'));
      const STEPS = items.length;
      const layerOf = items.map((it) => Number(it.dataset.layer));
      const countEl = document.getElementById('panel-count');
      const railFill = document.getElementById('panel-rail-fill');
      const pointer = { x: 0, y: 0, nx: 9, ny: 9 };
      let p = 0, pS = 0, hover = -1, step = -1, camY = 0;
      let W = 1, H = 1;
      const bw = [120, 120, 120, 120];
      const labY = [], lastOn = [], lastDim = [];
      const ray = new THREE.Raycaster();
      const v3 = new THREE.Vector3();
      const scrollToP = (tp) => {
        const r = stackSec.getBoundingClientRect();
        const total = r.height - viewH();
        scrollTo({ top: scrollY + r.top + tp * total, behavior: reduced ? 'auto' : 'smooth' });
      };

      function setStep(s) {
        if (s === step) return;
        step = s;
        items.forEach((it, i) => {
          const on = i === s;
          it.classList.toggle('on', on);
          it.setAttribute('aria-expanded', on ? 'true' : 'false');
        });
        if (countEl) countEl.textContent = `${s + 1} / ${STEPS}`;
        // keep the open card in view inside the panel's own scroll area (mobile)
        const list = items[s].parentElement;
        if (list && list.scrollHeight > list.clientHeight) list.scrollTo({ top: Math.max(0, items[s].offsetTop - 8), behavior: 'smooth' });
      }
      items.forEach((it, i) => {
        const go = () => scrollToP((i + 0.5) / STEPS);
        it.addEventListener('click', (e) => { if (!e.target.closest('a')) go(); });
        it.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
      });
      labelEls.forEach((el, i) => {
        el.addEventListener('click', () => scrollToP((layerOf.indexOf(i) + 0.5) / STEPS));
        el.addEventListener('pointerenter', () => { hover = i; });
        el.addEventListener('pointerleave', () => { hover = -1; });
      });
      window.addEventListener('pointermove', (e) => {
        pointer.x = (e.clientX / innerWidth - 0.5) * 2; pointer.y = (e.clientY / innerHeight - 0.5) * 2;
        const r = canvas.getBoundingClientRect();
        pointer.nx = ((e.clientX - r.left) / r.width) * 2 - 1; pointer.ny = -(((e.clientY - r.top) / r.height) * 2 - 1);
      }, { passive: true });

      function measurePanel() {
        // reserve exactly the tallest card's height so a long description is never clipped
        const head = panel.querySelector('.panel-head');
        let tallest = 0;
        items.forEach((it) => {
          const h = it.querySelector('.d-head').offsetHeight + it.querySelector('.d-body-in').scrollHeight + 52;
          if (h > tallest) tallest = h;
        });
        stackSec.style.setProperty('--panel-h', `${Math.ceil(tallest + (head ? head.offsetHeight + 20 : 40) + 14)}px`);
      }
      function measureLabels() {
        labelEls.forEach((el, i) => { bw[i] = (el.firstElementChild ? el.firstElementChild.offsetWidth : 120) + 34; });
      }
      function resize() {
        W = canvas.clientWidth; H = canvas.clientHeight;
        if (!W || !H) return;
        renderer.setSize(W, H, false);
        camera.aspect = W / H;
        camera.updateProjectionMatrix();
        measureLabels();
        measurePanel();
      }
      new ResizeObserver(resize).observe(canvas);
      resize();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { measureLabels(); measurePanel(); });

      const entry = { visible: true, tick };
      guard('stack', renderer, entry);
      tickers.push(entry);
      new IntersectionObserver((e) => {
        entry.visible = e[0].isIntersecting;
        document.body.classList.toggle('bg-lite', entry.visible); // 2D background keeps moving, at half rate, while 3D plays
      }).observe(stackSec);

      /* Mobile browsers that collapse their toolbars while scrolling can leave the layout viewport out of step with
         what is actually visible (the pinned stack then sits too high with a blank strip below). Size the pinned
         box from the *visual* viewport and nudge it to its top edge so it always fills what the person sees. */
      const stickyEl = stackSec.querySelector('.stack-sticky');
      const vv = window.visualViewport;
      let stickyAdj = 0;
      const viewH = () => (vv && Math.abs(vv.scale - 1) < 0.02 ? vv.height : window.innerHeight);
      function fitSticky(pinned) {
        if (!stickyEl) return;
        if (innerWidth > 900 || !vv || Math.abs(vv.scale - 1) > 0.02) {
          stackSec.style.removeProperty('--app-h');
          if (stickyAdj) { stickyAdj = 0; stickyEl.style.transform = ''; }
          return;
        }
        stackSec.style.setProperty('--app-h', `${Math.round(vv.height)}px`);
        if (!pinned) { if (stickyAdj) { stickyAdj = 0; stickyEl.style.transform = ''; } return; }
        const err = stickyEl.getBoundingClientRect().top - vv.offsetTop; // 0 when the box sits exactly at the visible top
        if (Math.abs(err) > 1.5 && Math.abs(err) < 400) {
          stickyAdj -= err * 0.6;
          stickyEl.style.transform = `translate3d(0, ${stickyAdj.toFixed(1)}px, 0)`;
        }
      }
      if (vv) { vv.addEventListener('resize', () => fitSticky(p > 0.001 && p < 0.999), { passive: true }); }

      function readProgress() {
        const r = stackSec.getBoundingClientRect();
        const total = r.height - viewH();
        return total > 0 ? clamp01(-r.top / total) : 0;
      }
      p = pS = readProgress();

      function tick(t, dt) {
        p = readProgress();
        fitSticky(p > 0.001 && p < 0.999);
        pS += (p - pS) * (reduced ? 1 : 1 - Math.exp(-dt * 7));

        const e = smooth(pS / 0.12);                                   // explode amount (finished after step 0)
        const s = Math.min(STEPS - 1, Math.floor(pS * STEPS + 1e-6));   // current detail step
        setStep(s);
        const activeLayer = e > 0.55 ? layerOf[s] : -1;
        const gap = lerp(1.7, 4.5, e);

        // hover from the 3D scene (only when the pointer is over the canvas)
        let h3d = -1;
        if (Math.abs(pointer.nx) <= 1 && Math.abs(pointer.ny) <= 1) {
          ray.setFromCamera({ x: pointer.nx, y: pointer.ny }, camera);
          const hit = ray.intersectObjects(LAYERS.map((L) => L.slab), false)[0];
          h3d = hit ? LAYERS.findIndex((L) => L.slab === hit.object) : -1;
        }
        const hot = hover >= 0 ? hover : h3d;
        const kL = 1 - Math.exp(-dt * 8);

        LAYERS.forEach((L, i) => {
          const targetY = (1.5 - i) * gap;
          L.y += (targetY - L.y) * (reduced ? 1 : 1 - Math.exp(-dt * 8));
          L.g.position.y = L.y;
          const on = i === activeLayer || i === hot;
          L.glow += ((on ? 1 : 0) - L.glow) * kL;
          L.slabMat.emissiveIntensity = 0.16 + L.glow * 0.6;
          const dimmed = activeLayer >= 0 && i !== activeLayer && i !== hot;
          const target = lerp(0.93, 0.8, e) - (dimmed ? 0.34 * e : 0);
          L.slabMat.opacity += (target - L.slabMat.opacity) * kL;
        });

        anim.forEach((f) => f(t, dt));

        // connectors + pulses
        const top = LAYERS[0].y, bot = LAYERS[3].y;
        conns.forEach((l, ci) => {
          const a = l.geometry.attributes.position;
          a.setXYZ(0, cornerXZ[ci][0], top, cornerXZ[ci][1]);
          a.setXYZ(1, cornerXZ[ci][0], bot, cornerXZ[ci][1]);
          a.needsUpdate = true; l.computeLineDistances();
        });
        connMat.dashOffset -= dt * 0.6;
        pulses.forEach((q) => {
          const k = (t * q.sp + q.off) % 1;
          const y = q.dir < 0 ? lerp(top, bot, k) : lerp(bot, top, k);
          q.g.position.set(cornerXZ[q.c][0], y, cornerXZ[q.c][1]);
        });

        // camera: ONE full 360 degree turn across the whole scroll, gently re-aimed at the active layer
        const aspect = camera.aspect;
        const dist = Math.max(lerp(29, 50, e), 48 / aspect);
        const az = Math.PI / 4 + pS * Math.PI * 2 + pointer.x * 0.06;
        const el = 0.56 - e * 0.06 + Math.sin(pS * Math.PI * 2) * 0.07 - pointer.y * 0.03;
        const wantY = activeLayer >= 0 ? LAYERS[activeLayer].y * 0.22 : 0;
        camY += (wantY - camY) * (reduced ? 1 : 1 - Math.exp(-dt * 3));
        camera.position.set(Math.sin(az) * Math.cos(el) * dist, camY + Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist);
        camera.lookAt(0, camY, 0);

        // labels: fixed left / right columns; only the height follows the layer (eased), so nothing slides sideways while the stack spins
        const half = Math.min(W / 2 - 8, W * (W < 700 ? 0.36 : 0.31));
        const kY = reduced ? 1 : 1 - Math.exp(-dt * 10);
        labelEls.forEach((el2, i) => {
          const side = i % 2 === 0 ? 1 : -1;
          v3.set(0, LAYERS[i].y, 0).project(camera);
          const ty = (-v3.y * 0.5 + 0.5) * H;
          labY[i] = labY[i] === undefined ? ty : labY[i] + (ty - labY[i]) * kY;
          const sx = side > 0
            ? Math.min(W / 2 + half, W - 8 - bw[i])
            : Math.max(W / 2 - half, 8 + bw[i]);
          el2.style.transform = `translate3d(${sx.toFixed(1)}px, ${labY[i].toFixed(1)}px, 0)`;
          const on = i === activeLayer || i === hot;
          if (on !== lastOn[i]) { lastOn[i] = on; el2.classList.toggle('on', on); }
          const dim = activeLayer >= 0 && !on;
          if (dim !== lastDim[i]) { lastDim[i] = dim; el2.classList.toggle('dim', dim); }
        });
        railFill.style.transform = `scaleY(${pS.toFixed(4)})`;
        stackSec.classList.toggle('exploded', e > 0.6);
        renderer.render(scene, camera);
      }
      stackSec.classList.add('ready');
    }

    /* =====================================================================
       2. FOUR LIVE 3D CARDS
       ===================================================================== */
    function mini(card, build) {
      const canvas = card.querySelector('canvas');
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
      scene.add(new THREE.AmbientLight(0xffffff, 1.6));
      const d = new THREE.DirectionalLight(0xffffff, 2.6);
      d.position.set(5, 9, 7); scene.add(d);
      const api = build(scene, camera);
      const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
      card.addEventListener('pointermove', (e) => {
        const r = canvas.getBoundingClientRect();
        ptr.tx = ((e.clientX - r.left) / r.width - 0.5) * 2; ptr.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      });
      card.addEventListener('pointerleave', () => { ptr.tx = 0; ptr.ty = 0; });
      function resize() {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
      }
      new ResizeObserver(resize).observe(canvas); resize();
      const entry = {
        visible: false,
        tick(t, dt) {
          const k = 1 - Math.exp(-dt * 4);
          ptr.x += (ptr.tx - ptr.x) * k; ptr.y += (ptr.ty - ptr.y) * k;
          api.update(t, dt, ptr);
          renderer.render(scene, camera);
        },
      };
      guard('interests', renderer, entry);
      tickers.push(entry);
      new IntersectionObserver((e) => { entry.visible = e[0].isIntersecting; }, { rootMargin: '80px' }).observe(card);
      card.classList.add('live');
    }

    const cards = interests ? interests.querySelectorAll('.tech-card') : [];
    const builders = { cpu: buildCPU, cuda: buildCuda, net: buildNet, ai: buildAI };
    cards.forEach((c) => { const b = builders[c.dataset.scene]; if (b) safe('interests', () => mini(c, b)); });

    /* ---------- Systems: CPU package with LGA pin field ---------- */
    function buildCPU(scene, camera) {
      const g = new THREE.Group(); scene.add(g);
      const board = new THREE.Mesh(new THREE.BoxGeometry(11, 0.4, 7.6), std(0x1b2030, { roughness: 0.7 }));
      board.position.y = -0.3; g.add(board);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.22, 6.6), std(0x1d222d, { roughness: 0.6 }));
      frame.position.y = -0.02; g.add(frame);
      const NX = 46, NZ = 34, S = 0.18;
      const spots = [];
      for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
        const x = (i - (NX - 1) / 2) * S, z = (j - (NZ - 1) / 2) * S;
        if (Math.abs(x) < 1.2 && Math.abs(z) < 0.95) continue; // cut-out for cap cluster
        spots.push([x, z]);
      }
      const pins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.052, 0.052, 0.12, 8), std(0xffffff, { metalness: 0.7, roughness: 0.3, emissive: 0x8a6a2a, emissiveIntensity: 0.55 }), spots.length);
      const m4 = new THREE.Matrix4(), col = new THREE.Color();
      const gold = new THREE.Color(0xd6ad5c), hot = new THREE.Color(0xfff2c2);
      spots.forEach(([x, z], i) => { m4.setPosition(x, 0.15, z); pins.setMatrixAt(i, m4); pins.setColorAt(i, gold); });
      g.add(pins);
      // capacitor cluster
      const capMat = std(0x4b5160, { metalness: 0.6, roughness: 0.4 });
      for (let i = 0; i < 9; i++) for (let j = 0; j < 5; j++) {
        const c = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.12), capMat);
        c.position.set((i - 4) * 0.26, 0.12, (j - 2) * 0.33); g.add(c);
        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.13), std(0xd6ad5c, { metalness: 0.9 }));
        tip.position.set((i - 4) * 0.26 - 0.1, 0.12, (j - 2) * 0.33); g.add(tip);
      }
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0x38e2d8, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.scale.set(6, 4, 1); glow.position.set(0, 0.3, 0); g.add(glow);
      camera.position.set(0, 11.5, 10.5); camera.lookAt(0, 0, 0.2);
      return {
        update(t, dt, ptr) {
          g.rotation.set(0.0 + ptr.y * 0.1, Math.sin(t * 0.25) * 0.4 + ptr.x * 0.35, 0);
          for (let i = 0; i < spots.length; i++) {
            const [x, z] = spots[i];
            const b = Math.pow(0.5 + 0.5 * Math.sin(t * 2.4 - (x + z) * 0.9), 6);
            pins.setColorAt(i, col.copy(gold).lerp(hot, b));
          }
          pins.instanceColor.needsUpdate = true;
          glow.material.opacity = 0.25 + 0.12 * Math.sin(t * 1.6);
        },
      };
    }

    /* ---------- Parallel: CUDA grid launch (image -> tiles -> SMs) ---------- */
    function buildCuda(scene, camera) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 256;
      const x = cv.getContext('2d');
      const bg = x.createRadialGradient(128, 128, 10, 128, 128, 190);
      bg.addColorStop(0, '#3b6b2a'); bg.addColorStop(1, '#10230f');
      x.fillStyle = bg; x.fillRect(0, 0, 256, 256);
      for (let k = 0; k < 18; k++) {
        x.save(); x.translate(128, 128); x.rotate((k / 18) * Math.PI * 2);
        const gr = x.createLinearGradient(0, 20, 0, 100); gr.addColorStop(0, '#f1f5f9'); gr.addColorStop(1, '#ffffff');
        x.fillStyle = gr; x.beginPath(); x.ellipse(0, 62, 15, 46, 0, 0, Math.PI * 2); x.fill(); x.restore();
      }
      const cg = x.createRadialGradient(128, 128, 2, 128, 128, 30); cg.addColorStop(0, '#fde047'); cg.addColorStop(1, '#f59e0b');
      x.fillStyle = cg; x.beginPath(); x.arc(128, 128, 30, 0, Math.PI * 2); x.fill();
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;

      const N = 8, group = new THREE.Group(); scene.add(group);
      const tiles = [];
      const A0 = -4.3, B0 = 0, C0 = 4.0;
      for (let r = 0; r < N; r++) for (let q = 0; q < N; q++) {
        const geo = new THREE.PlaneGeometry(1, 1);
        const uv = geo.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, (q + uv.getX(i)) / N, 1 - (r + 1 - uv.getY(i)) / N);
        const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
        const ts = 2.6 / N;
        const a = new THREE.Vector3(A0 + (q - (N - 1) / 2) * ts, ((N - 1) / 2 - r) * ts, 0);
        const b = new THREE.Vector3(B0 + (q - (N - 1) / 2) * (ts * 1.25), ((N - 1) / 2 - r) * (ts * 1.25), 0.0);
        const c = new THREE.Vector3(C0 + (q - (N - 1) / 2) * 0.4, ((N - 1) / 2 - r) * 0.4, 0.0);
        const cell = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.33, 0.12), emissive(0x76b900, 0.0, { roughness: 0.5 }));
        cell.position.copy(c).add(new THREE.Vector3(0, 0, -0.1)); group.add(cell);
        mesh.scale.setScalar(ts); group.add(mesh);
        tiles.push({ mesh, a, b, c, cell, ts, delay: (q + r) * 0.0045 });
      }
      const arrows = [-2.7, 2.2].map((px) => {
        const m = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.6, 3), emissive(0x76b900, 0.9));
        m.rotation.z = -Math.PI / 2; m.position.set(px === -2.7 ? -2.1 : 1.9, 0, 0); group.add(m); return m;
      });
      camera.position.set(0, 0, 11.2); camera.lookAt(0, 0, 0);
      return {
        update(t, dt, ptr) {
          const u = (t % 9) / 9;
          const s1 = smooth((u - 0.1) / 0.18);
          const R = 1 - smooth((u - 0.82) / 0.16);
          group.rotation.set(ptr.y * 0.12, ptr.x * 0.2, 0);
          tiles.forEach((T, i) => {
            const s2 = smooth((u - 0.36 - T.delay * 6) / 0.2);
            const s = (s1 + s2) * R;
            const pos = s <= 1 ? T.a.clone().lerp(T.b, s) : T.b.clone().lerp(T.c, s - 1);
            pos.z = Math.sin(clamp01(s > 1 ? s - 1 : s) * Math.PI) * 0.6;
            T.mesh.position.copy(pos);
            T.mesh.scale.setScalar(s <= 1 ? lerp(T.ts, T.ts * 1.0, s) : lerp(T.ts, 0.34, s - 1));
            const act = smooth(s - 1) * R;
            T.cell.material.emissiveIntensity = act * (0.45 + 0.45 * Math.sin(t * 5 + i * 0.6));
          });
          arrows.forEach((m, i) => { m.scale.setScalar(1 + 0.12 * Math.sin(t * 4 + i)); });
        },
      };
    }

    /* ---------- Networking: topology graph with flowing packets ---------- */
    function buildNet(scene, camera) {
      const g = new THREE.Group(); scene.add(g);
      const N = 13, nodes = [];
      const roleCols = [0xe14258, 0x38e2d8, 0xfbbf24, 0x8b7cf6, 0x34d399];
      for (let i = 0; i < N; i++) {
        const a = rand() * Math.PI * 2, r = 1.5 + rand() * 3.2;
        const pos = i === 0 ? new THREE.Vector3(0, 0, 0) : new THREE.Vector3(Math.cos(a) * r * 1.35, (rand() - 0.5) * 3.2, Math.sin(a) * r * 0.9);
        const col = i === 0 ? 0xffffff : roleCols[i % roleCols.length];
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), emissive(col, 0.55, { roughness: 0.3 }));
        box.position.copy(pos); g.add(box);
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: col, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }));
        halo.scale.setScalar(i === 0 ? 3 : 2); halo.position.copy(pos); g.add(halo);
        nodes.push({ pos, box, col });
      }
      const edges = [], seen = new Set();
      nodes.forEach((n, i) => {
        nodes.map((m, j) => [j, n.pos.distanceTo(m.pos)]).filter(([j]) => j !== i).sort((a, b) => a[1] - b[1]).slice(0, i === 0 ? 5 : 2).forEach(([j]) => {
          const key = Math.min(i, j) + '-' + Math.max(i, j);
          if (!seen.has(key)) { seen.add(key); edges.push([i, j]); }
        });
      });
      const linkMat = new THREE.LineDashedMaterial({ color: 0xa3e635, dashSize: 0.3, gapSize: 0.2, transparent: true, opacity: 0.8 });
      const linkMat2 = new THREE.LineDashedMaterial({ color: 0x38bdf8, dashSize: 0.3, gapSize: 0.2, transparent: true, opacity: 0.8 });
      edges.forEach(([a, b], i) => {
        const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([nodes[a].pos, nodes[b].pos]), i % 2 ? linkMat : linkMat2);
        l.computeLineDistances(); g.add(l);
      });
      const adj = nodes.map((_, i) => edges.filter((e) => e.includes(i)));
      const packets = Array.from({ length: 22 }, () => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), emissive(0xffffff, 1.4));
        g.add(m); const e = edges[Math.floor(rand() * edges.length)];
        return { m, from: e[0], to: e[1], k: rand(), s: 0.3 + rand() * 0.35 };
      });
      camera.position.set(0, 4.5, 14.5); camera.lookAt(0, 0, 0);
      return {
        update(t, dt, ptr) {
          g.rotation.set(ptr.y * 0.15, t * 0.15 + ptr.x * 0.4, 0);
          linkMat.dashOffset -= dt * 0.7; linkMat2.dashOffset += dt * 0.7;
          nodes.forEach((n, i) => { n.box.rotation.y = t * 0.6 + i; n.box.scale.setScalar(1 + 0.08 * Math.sin(t * 2 + i)); });
          packets.forEach((p) => {
            p.k += dt * p.s;
            if (p.k >= 1) {
              p.k = 0; const prev = p.from; p.from = p.to;
              const opts = adj[p.from]; const pick = opts[Math.floor(rand() * opts.length)];
              p.to = pick[0] === p.from ? pick[1] : pick[0];
              if (p.to === prev && opts.length > 1) p.to = (pick[0] === p.from ? pick[1] : pick[0]);
            }
            p.m.position.lerpVectors(nodes[p.from].pos, nodes[p.to].pos, p.k);
          });
        },
      };
    }

    /* ---------- AI infrastructure: layered network with data flow ---------- */
    function buildAI(scene, camera) {
      const g = new THREE.Group(); scene.add(g);
      const sizes = [4, 8, 8, 8, 4];
      const stops = [0x2f8cff, 0xf5a623, 0xc040e0, 0x2fd08a];
      const layers = sizes.map((n, li) => Array.from({ length: n }, (_, i) =>
        new THREE.Vector3(-5.2 + li * 2.6, (i - (n - 1) / 2) * (n === 4 ? 1.35 : 0.72), Math.sin(i * 1.7 + li) * 0.5)));
      layers.forEach((L, li) => L.forEach((p) => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(li === 0 || li === 4 ? 0.2 : 0.14, 16, 12), std(0xd1d5db, { metalness: 0.7, roughness: 0.25, emissive: 0x334155, emissiveIntensity: 0.4 }));
        m.position.copy(p); g.add(m);
      }));
      const curves = [];
      const pos = [], colr = [];
      for (let li = 0; li < 4; li++) {
        const ca = new THREE.Color(stops[li]), cb = new THREE.Color(stops[Math.min(3, li + 1)]);
        layers[li].forEach((a) => layers[li + 1].forEach((b) => {
          if (rand() > 0.62) return;
          const mid = a.clone().lerp(b, 0.5); mid.z += (rand() - 0.5) * 2.2; mid.y += (rand() - 0.5) * 0.6;
          const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
          const pts = curve.getPoints(20);
          pts.forEach((p, k) => {
            if (k < pts.length - 1) {
              const q = pts[k + 1], c1 = ca.clone().lerp(cb, k / 20), c2 = ca.clone().lerp(cb, (k + 1) / 20);
              pos.push(p.x, p.y, p.z, q.x, q.y, q.z); colr.push(c1.r, c1.g, c1.b, c2.r, c2.g, c2.b);
            }
          });
          curves.push({ pts, ca, cb });
        }));
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      lg.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
      g.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4 })));
      const NP = 260;
      const pg = new THREE.BufferGeometry();
      const pp = new Float32Array(NP * 3), pc = new Float32Array(NP * 3);
      pg.setAttribute('position', new THREE.BufferAttribute(pp, 3));
      pg.setAttribute('color', new THREE.BufferAttribute(pc, 3));
      const parts = Array.from({ length: NP }, () => ({ c: curves[Math.floor(rand() * curves.length)], k: rand(), s: 0.12 + rand() * 0.25 }));
      g.add(new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.2, map: GLOW, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
      const tmp = new THREE.Color();
      camera.position.set(0, 1.2, 14); camera.lookAt(0, 0, 0);
      return {
        update(t, dt, ptr) {
          g.rotation.set(ptr.y * 0.12, Math.sin(t * 0.3) * 0.28 + ptr.x * 0.4, 0);
          parts.forEach((q, i) => {
            q.k += dt * q.s; if (q.k >= 1) { q.k = 0; q.c = curves[Math.floor(rand() * curves.length)]; }
            const f = q.k * 20, i0 = Math.floor(f), i1 = Math.min(20, i0 + 1), a = q.c.pts[i0], b = q.c.pts[i1];
            pp[i * 3] = lerp(a.x, b.x, f - i0); pp[i * 3 + 1] = lerp(a.y, b.y, f - i0); pp[i * 3 + 2] = lerp(a.z, b.z, f - i0);
            tmp.copy(q.c.ca).lerp(q.c.cb, q.k); pc[i * 3] = tmp.r; pc[i * 3 + 1] = tmp.g; pc[i * 3 + 2] = tmp.b;
          });
          pg.attributes.position.needsUpdate = true; pg.attributes.color.needsUpdate = true;
        },
      };
    }

    /* =====================================================================
       3. CONTACT GLOBE: a sphere of tiles; the contacts are the big icon tiles.
          The one facing you "pops". Drag to spin, click a tile to focus it,
          hover a contact in the list to bring it round. Auto-cycles when idle.
       ===================================================================== */
    function initGlobe() {
      const host = document.getElementById('connect-globe');
      if (!host) return;
      const canvas = host.querySelector('canvas');
      const links = Array.from(document.querySelectorAll('#contact-list .contact'));
      const focusEl = document.getElementById('connect-focus');
      const nameEl = document.getElementById('cf-name');
      const handleEl = document.getElementById('cf-handle');
      const N = links.length;
      if (!canvas || !N) return;

      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
      scene.add(new THREE.AmbientLight(0xffffff, 1.5));
      const key = new THREE.DirectionalLight(0xffffff, 2.4);
      key.position.set(4, 6, 9);
      scene.add(key);
      const rim = new THREE.PointLight(0x38e2d8, 60, 30);
      rim.position.set(-7, -3, 4);
      scene.add(rim);

      const R = 2.6;
      const sway = new THREE.Group();
      const globe = new THREE.Group();
      sway.add(globe);
      scene.add(sway);

      // translucent glass shell: tiles on the far side show through it, with a soft fresnel rim
      const coreMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { tint: { value: new THREE.Color(0x1b2640) }, body: { value: 0.3 }, rim: { value: 0.55 } },
        vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform vec3 tint; uniform float body; uniform float rim; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.4); gl_FragColor = vec4(mix(tint, vec3(0.62,0.82,1.0), f * 0.6), body + rim * f); }',
      });
      const core = new THREE.Mesh(new THREE.SphereGeometry(R * 0.97, 48, 32), coreMat);
      core.renderOrder = 2;
      globe.add(core);

      const roundedShape = (w, r) => {
        const s = new THREE.Shape(), x = -w / 2, y = -w / 2;
        s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
        s.lineTo(x + w, y + w - r); s.quadraticCurveTo(x + w, y + w, x + w - r, y + w);
        s.lineTo(x + r, y + w); s.quadraticCurveTo(x, y + w, x, y + w - r);
        s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
        return s;
      };
      const slab = (w, depth) => {
        const g = new THREE.ExtrudeGeometry(roundedShape(w, w * 0.2), { depth, bevelEnabled: false, curveSegments: 6 });
        g.translate(0, 0, -depth);
        return g;
      };
      const lift = (hex) => {
        const c = new THREE.Color(hex), hsl = {};
        c.getHSL(hsl);
        if (hsl.l < 0.24) c.setHSL(hsl.h, hsl.s * 0.5, 0.3);   // near-black brands (GitHub, X) stay readable on a dark sphere
        return c;
      };
      // tile frame on the sphere: z = outward normal, y = towards the north pole, so every tile sits upright
      const frame = (n) => {
        const up = Math.abs(n.y) > 0.98 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
        const x = new THREE.Vector3().crossVectors(up, n).normalize();
        const y = new THREE.Vector3().crossVectors(n, x);
        return new THREE.Matrix4().makeBasis(x, y, n);
      };

      /* --- the seven contact tiles --- */
      const S = 0.92, GOLD = Math.PI * (3 - Math.sqrt(5));
      const slabGeo = slab(S, 0.16);
      const faceGeo = new THREE.PlaneGeometry(S, S);
      const icons = links.map((el, i) => {
        const y = 1 - 2 * (i + 0.5) / N, rr = Math.sqrt(1 - y * y), phi = i * GOLD + 0.6;
        const n = new THREE.Vector3(Math.cos(phi) * rr, y, Math.sin(phi) * rr);
        const brand = lift(el.dataset.color || '#4f46e5');

        const cv = document.createElement('canvas');
        cv.width = cv.height = 256;
        const x = cv.getContext('2d');
        const g = x.createLinearGradient(0, 0, 256, 256);
        g.addColorStop(0, '#' + brand.clone().offsetHSL(0, 0, 0.07).getHexString());
        g.addColorStop(1, '#' + brand.clone().offsetHSL(0, 0, -0.06).getHexString());
        x.fillStyle = g;
        x.beginPath(); x.roundRect(0, 0, 256, 256, 51); x.fill();
        const d = el.querySelector('path') && el.querySelector('path').getAttribute('d');
        if (d) {
          x.save();
          x.translate(128, 128); x.scale(256 * 0.5 / 24, 256 * 0.5 / 24); x.translate(-12, -12);
          x.fillStyle = '#fff'; x.fill(new Path2D(d));
          x.restore();
        }
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;

        const tile = new THREE.Group();
        const body = new THREE.Mesh(slabGeo, std(brand, { roughness: 0.4, metalness: 0.2 }));
        const face = new THREE.Mesh(faceGeo, new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
        face.position.z = 0.002;
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: brand, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
        halo.scale.setScalar(2.5); halo.position.z = -0.1;
        tile.add(body, face, halo);

        const m = frame(n);
        tile.quaternion.setFromRotationMatrix(m);
        tile.position.copy(n).multiplyScalar(R + 0.02);
        globe.add(tile);
        const qTarget = new THREE.Quaternion().setFromRotationMatrix(m).invert();   // brings this tile to the front, upright
        return { el, n, tile, face, halo, pop: 0, qTarget };
      });

      /* --- decorative tiles (fill the sphere, skip the ones under an icon) --- */
      const DN = 190, dm = 0.5;
      const decoGeo = slab(dm, 0.09);
      const deco = new THREE.InstancedMesh(decoGeo, std(0xffffff, { roughness: 0.5, metalness: 0.15 }), DN);
      const palette = icons.map((ic) => lift(ic.el.dataset.color || '#4f46e5').multiplyScalar(0.34));
      palette.push(new THREE.Color(0x1d2638), new THREE.Color(0x232d44), new THREE.Color(0x182033));
      const mtx = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
      const cosCut = Math.cos(0.34);
      let used = 0;
      for (let i = 0; i < DN; i++) {
        const y = 1 - 2 * (i + 0.5) / DN, rr = Math.sqrt(1 - y * y), phi = i * GOLD;
        const n = new THREE.Vector3(Math.cos(phi) * rr, y, Math.sin(phi) * rr);
        if (icons.some((ic) => ic.n.dot(n) > cosCut)) continue;
        tmpQ.setFromRotationMatrix(frame(n));
        mtx.compose(tmpV.copy(n).multiplyScalar(R), tmpQ, one);
        deco.setMatrixAt(used, mtx);
        deco.setColorAt(used, palette[Math.floor(rand() * palette.length)]);
        used++;
      }
      deco.count = used;
      deco.instanceMatrix.needsUpdate = true;
      if (deco.instanceColor) deco.instanceColor.needsUpdate = true;
      globe.add(deco);

      /* --- state --- */
      const front = new THREE.Vector3(0, 0, 1);
      const ray = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      let focus = 0, hoverIdx = -1, autoT = 0, pauseUntil = 0, now = 0;
      let dragging = false, moved = 0, lx = 0, ly = 0, vx = 0, vy = 0, snapAt = 0;
      const target = new THREE.Quaternion().copy(icons[0].qTarget);
      globe.quaternion.copy(target);

      const setFocus = (i, byUser) => {
        if (byUser) pauseUntil = now + 5;
        target.copy(icons[i].qTarget);
        if (i === focus) return;
        focus = i;
        const el = links[i];
        links.forEach((l, k) => l.classList.toggle('on', k === i));
        if (nameEl) nameEl.textContent = el.dataset.name || '';
        if (handleEl) handleEl.textContent = el.dataset.handle || '';
        if (focusEl) {
          focusEl.href = el.href;
          if (el.target) { focusEl.target = el.target; focusEl.rel = el.rel; } else { focusEl.removeAttribute('target'); focusEl.removeAttribute('rel'); }
          focusEl.setAttribute('aria-label', `Open ${el.dataset.name}: ${el.dataset.handle}`);
          focusEl.classList.remove('swap'); void focusEl.offsetWidth; focusEl.classList.add('swap');
        }
      };
      links.forEach((el, i) => {
        el.addEventListener('pointerenter', () => setFocus(i, true));
        el.addEventListener('focus', () => setFocus(i, true));
      });
      links[0].classList.add('on');
      setFocus(0, false);

      const nearestToFront = () => {
        let best = 0, bd = -2;
        icons.forEach((ic, i) => {
          tmpV.copy(ic.n).applyQuaternion(globe.quaternion);
          if (tmpV.z > bd) { bd = tmpV.z; best = i; }
        });
        return best;
      };
      const pick = (e) => {
        const r = canvas.getBoundingClientRect();
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
        ray.setFromCamera(ndc, camera);
        const hit = ray.intersectObjects([core, ...icons.map((ic) => ic.face)], false)[0];
        return hit ? icons.findIndex((ic) => ic.face === hit.object) : -1;
      };

      host.addEventListener('pointerdown', (e) => {
        if (e.target.closest('a')) return;
        dragging = true; moved = 0; lx = e.clientX; ly = e.clientY; vx = vy = 0;
        host.classList.add('dragging');
        try { host.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      });
      host.addEventListener('pointermove', (e) => {
        if (dragging) {
          const dx = e.clientX - lx, dy = e.clientY - ly;
          lx = e.clientX; ly = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
          vx = dx * 0.0085; vy = dy * 0.0085;
          tmpQ.setFromEuler(new THREE.Euler(vy, vx, 0));
          globe.quaternion.premultiply(tmpQ).normalize();
          pauseUntil = now + 6;
        } else if (e.pointerType === 'mouse') {
          const h = pick(e);
          hoverIdx = h;
          host.classList.toggle('hovering', h >= 0);
        }
      });
      const endDrag = (e) => {
        if (!dragging) return;
        dragging = false; host.classList.remove('dragging');
        if (moved < 6) {                                   // a click / tap, not a drag
          const h = pick(e);
          if (h >= 0) { if (h === focus) links[h].click(); else setFocus(h, true); }
        } else {
          snapAt = now + 0.7;                              // let it coast a moment, then settle on the nearest contact
        }
      };
      host.addEventListener('pointerup', endDrag);
      host.addEventListener('pointercancel', () => { dragging = false; host.classList.remove('dragging'); snapAt = now + 0.4; });
      host.addEventListener('pointerleave', () => { hoverIdx = -1; host.classList.remove('hovering'); });

      const fit = () => {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        const host = canvas.parentElement;
        const hw = host.clientWidth || w, hh = host.clientHeight || h;
        const bleed = h / hh; // how much taller the canvas is than the box it sits in
        const d = (12.8 * bleed) / Math.min(1, (hw / hh) * 1.05);
        camera.position.set(0, 0, d);
        sway.position.y = 0.45;
      };
      new ResizeObserver(fit).observe(canvas);
      fit();

      const themeApply = () => { coreMat.uniforms.tint.value.setHex(isLight() ? 0x3a4a72 : 0x1b2640); coreMat.uniforms.body.value = isLight() ? 0.3 : 0.3; };
      themeApply();
      new MutationObserver(themeApply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

      const entry = {
        visible: false,
        tick(t, dt) {
          now += dt;
          const kRot = 1 - Math.exp(-dt * (reduced ? 2.2 : 3.4));

          if (!dragging && now > pauseUntil) {              // idle: walk through the contacts
            autoT += dt;
            if (autoT > 3.6) { autoT = 0; setFocus((focus + 1) % N, false); }
          } else if (dragging) {
            autoT = 0;
          }

          if (!dragging) {
            if (snapAt && now < snapAt) {                   // inertia
              tmpQ.setFromEuler(new THREE.Euler(vy, vx, 0));
              globe.quaternion.premultiply(tmpQ).normalize();
              vx *= 0.93; vy *= 0.93;
            } else {
              if (snapAt) { snapAt = 0; setFocus(nearestToFront(), true); }
              globe.quaternion.slerp(target, kRot);
            }
          } else {
            const nf = nearestToFront();                    // while dragging, highlight whatever is nearest the front
            if (nf !== focus) setFocus(nf, true);
          }

          sway.rotation.set(Math.sin(t * 0.55) * 0.035, Math.sin(t * 0.37) * 0.05, 0);
          const kPop = 1 - Math.exp(-dt * 7);
          icons.forEach((ic, i) => {
            const goal = i === focus ? 1 : (i === hoverIdx ? 0.4 : 0);
            ic.pop += (goal - ic.pop) * kPop;
            ic.tile.position.copy(ic.n).multiplyScalar(R + 0.02 + ic.pop * 0.42);
            ic.tile.scale.setScalar(1 + ic.pop * 0.34);
            ic.face.material.color.setScalar(0.58 + 0.42 * Math.min(1, ic.pop * 1.3));
            ic.halo.material.opacity = ic.pop * 0.65;
          });
          renderer.render(scene, camera);
          if (!host.classList.contains('live')) host.classList.add('live');
        },
      };
      guard('globe', renderer, entry);
      tickers.push(entry);
      new IntersectionObserver((e) => { entry.visible = e[0].isIntersecting; }, { rootMargin: '120px' }).observe(host);
    }

    if (connect) safe('globe', initGlobe);

    /* ---------- single shared render loop ---------- */
    const clock = new THREE.Clock();
    let prev = 0;
    let warm = true, warmFrames = 0;
    (function loop() {
      requestAnimationFrame(loop);
      const now = clock.getElapsedTime();
      const dt = Math.min(now - prev, 0.1); prev = now;
      const t = now * TS;
      for (const e of tickers) {
        if (e.dead) continue;
        if (warm && !e.visible) { try { e.tick(t, dt * TS); } catch { /* an unlaid-out scene may throw while warming: judge it once it is on screen */ } continue; }
        if (!e.visible) continue;
        try {
          e.tick(t, dt * TS);
          if (e.renderer && e.frames < 12 && ++e.frames === 12) {
            const blank = looksBlank(e.renderer);
            if (blank === null) e.frames = 11; // canvas not laid out yet: look again next frame
            else if (blank) { e.dead = true; fail(e.name, 'nothing was drawn'); }
          }
        } catch (err) { e.dead = true; fail(e.name, err && err.message); }
      }
      if (warm && ++warmFrames >= 3) { warm = false; ready(); }
    })();
  }
})();
