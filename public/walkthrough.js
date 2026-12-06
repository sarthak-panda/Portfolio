/* ==========================================================================
   "Systems in Motion": scroll-driven Three.js walkthrough.
   One procedural scene per flagship project, laid out along the x axis.
   Scrolling (or clicking a step dot) dollies the camera between stations.
   Three.js is vendored and only loaded when the section nears the viewport.
   ========================================================================== */
'use strict';

(function () {
  const section = document.getElementById('walkthrough');
  if (!section) return;

  const canvas = document.getElementById('wt-canvas');
  const dots = Array.from(section.querySelectorAll('.wt-dot'));
  const titleEl = document.getElementById('wt-title');
  const metricEl = document.getElementById('wt-metric');
  const hintEl = document.getElementById('wt-hint');

  const STATIONS = [
    { key: 'sched', title: 'Gang Scheduler', metric: 'all cores, same tick' },
    { key: 'blk', title: 'Block Driver', metric: 'async write-back' },
    { key: 'cuda', title: 'Blelloch Scan', metric: 'O(log n) sweeps' },
    { key: 'tcp', title: 'TCP over UDP', metric: 'AIMD sawtooth' },
  ];
  const SPACING = 22;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hasWebGL = (() => {
    try {
      const c = document.createElement('canvas');
      return !!(c.getContext('webgl2') || c.getContext('webgl'));
    } catch { return false; }
  })();

  if (!hasWebGL) {
    section.classList.add('wt-fallback');
    return;
  }

  let started = false;
  const loader = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting) && !started) {
      started = true;
      loader.disconnect();
      import('/vendor/three/three.module.min.js').then(init).catch(() => section.classList.add('wt-fallback'));
    }
  }, { rootMargin: '600px 0px' });
  loader.observe(section);

  function init(THREE) {
    const isLight = () => document.documentElement.getAttribute('data-theme') === 'light';
    const COL = () => (isLight()
      ? { a: 0xc81e3a, b: 0x0d9488, c: 0x059669, dim: 0x94a3b8, warn: 0xd97706 }
      : { a: 0xe14258, b: 0x38e2d8, c: 0x34d399, dim: 0x3a4458, warn: 0xfbbf24 });

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(6, 12, 8);
    scene.add(key);

    const mat = (hex, o = {}) => new THREE.MeshStandardMaterial({
      color: hex, roughness: 0.45, metalness: 0.15, emissive: hex, emissiveIntensity: 0, ...o,
    });
    const lineMat = (hex, opacity = 0.6) => new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity });
    const themed = []; // { apply(c) } callbacks to recolor on theme change

    /* ---------- Station 0: gang scheduler ---------- */
    const sched = new THREE.Group();
    sched.position.x = 0;
    const N = 4, GAP = 2.1;
    const cores = [];
    const coreGeo = new THREE.BoxGeometry(1.7, 0.35, 1.7);
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const m = new THREE.Mesh(coreGeo, mat(0x3a4458));
        m.position.set((c - 1.5) * GAP, 0, (r - 1.5) * GAP);
        m.userData = { gang: r, c, base: 0 };
        sched.add(m);
        cores.push(m);
      }
    }
    const rings = [];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({ color: 0x38e2d8, transparent: true, opacity: 0, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.3;
      sched.add(ring);
      rings.push(ring);
    }
    scene.add(sched);
    themed.push((c) => {
      rings.forEach((r) => r.material.color.setHex(c.b));
    });

    function updateSched(t, w) {
      const slice = 1.6;
      const phase = (t / slice) % 1;
      const active = Math.floor(t / slice) % N;
      cores.forEach((m) => {
        const on = m.userData.gang === active;
        const lift = on ? Math.sin(Math.min(1, phase * 3) * Math.PI / 2) * 0.9 : 0;
        m.position.y += (lift - m.position.y) * 0.18;
        const col = COL();
        m.material.color.setHex(on ? col.a : col.dim);
        m.material.emissive.setHex(on ? col.a : 0x000000);
        m.material.emissiveIntensity += ((on ? 0.55 : 0) - m.material.emissiveIntensity) * 0.2;
      });
      rings.forEach((ring, i) => {
        const p = ((phase * 1.4) - i * 0.18);
        const k = p > 0 && p < 1 ? p : 0;
        ring.scale.setScalar(1 + k * 9);
        ring.material.opacity = k ? (1 - k) * 0.5 * w : 0;
        ring.position.z = ((active) - 1.5) * GAP;
      });
    }

    /* ---------- Station 1: block driver ---------- */
    const blk = new THREE.Group();
    blk.position.x = SPACING;
    const cache = new THREE.Mesh(new THREE.BoxGeometry(7, 0.25, 4), mat(0x38e2d8, { transparent: true, opacity: 0.35 }));
    cache.position.y = 0.2;
    const disk = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 0.7, 48), mat(0x3a4458));
    disk.position.set(0, -3.2, 0);
    const queueRail = new THREE.Mesh(new THREE.BoxGeometry(7, 0.08, 0.5), mat(0xe14258));
    queueRail.position.set(0, 4.2, 0);
    blk.add(cache, disk, queueRail);
    const blocks = [];
    const blkGeo = new THREE.BoxGeometry(0.7, 0.7, 0.7);
    for (let i = 0; i < 10; i++) {
      const m = mat(0xe14258);
      const b = new THREE.Mesh(blkGeo, m);
      b.userData = { offset: i * 0.9, lane: (i % 5) - 2 };
      blk.add(b);
      blocks.push(b);
    }
    scene.add(blk);
    themed.push((c) => {
      cache.material.color.setHex(c.b); cache.material.emissive.setHex(c.b);
      disk.material.color.setHex(c.dim);
      queueRail.material.color.setHex(c.a); queueRail.material.emissive.setHex(c.a);
    });

    function updateBlk(t, w) {
      const col = COL();
      const cycle = 9;
      cache.material.emissiveIntensity = 0.25 + 0.25 * Math.sin(t * 2) * w;
      blocks.forEach((b) => {
        const p = ((t + b.userData.offset) % cycle) / cycle; // 0..1
        const x = b.userData.lane * 1.35;
        let y, z = 0, color = col.a, scale = 1;
        if (p < 0.3) { // app write: fall to cache
          const k = p / 0.3;
          y = 4.2 - k * k * 3.8;
        } else if (p < 0.72) { // sit in cache (write absorbed, app unblocked)
          y = 0.75 + Math.sin(t * 3 + b.userData.offset) * 0.04;
          color = col.b;
        } else { // async flush to disk
          const k = (p - 0.72) / 0.28;
          y = 0.75 - k * 3.6;
          color = col.c;
          scale = 1 - k * 0.35;
        }
        b.position.set(x, y, z);
        b.scale.setScalar(scale);
        b.material.color.setHex(color);
        b.material.emissive.setHex(color);
        b.material.emissiveIntensity = 0.35;
      });
      disk.rotation.y += 0.01;
    }

    /* ---------- Station 2: Blelloch scan ---------- */
    const cuda = new THREE.Group();
    cuda.position.set(SPACING * 2, -1.1, 0);
    const LEAVES = 8, LEVELS = 4;
    const nodes = []; // { level, idx, mesh }
    const nodeGeo = new THREE.SphereGeometry(0.42, 24, 16);
    const nodeAt = (level, idx) => {
      const span = 1 << level; // leaves covered by this node
      const x = ((idx + 0.5) * span - LEAVES / 2) * 1.6;
      return new THREE.Vector3(x, -3 + level * 2.2, 0);
    };
    for (let level = 0; level < LEVELS; level++) {
      const count = LEAVES >> level;
      for (let i = 0; i < count; i++) {
        const mesh = new THREE.Mesh(nodeGeo, mat(0x3a4458));
        mesh.position.copy(nodeAt(level, i));
        cuda.add(mesh);
        nodes.push({ level, idx: i, mesh });
        if (level > 0) {
          for (const child of [i * 2, i * 2 + 1]) {
            const g = new THREE.BufferGeometry().setFromPoints([nodeAt(level, i), nodeAt(level - 1, child)]);
            cuda.add(new THREE.Line(g, lineMat(0x6b7690, 0.45)));
          }
        }
      }
    }
    scene.add(cuda);

    function updateCuda(t, w) {
      const col = COL();
      const cycle = 6.4;
      const p = (t % cycle) / cycle; // 0..1
      const upP = p < 0.5 ? p / 0.5 : 1;       // upsweep progress 0..1
      const downP = p >= 0.5 ? (p - 0.5) / 0.5 : 0; // downsweep progress 0..1
      nodes.forEach(({ level, mesh }) => {
        let state = 0; // 0 idle, 1 up, 2 down
        if (p < 0.5) {
          if (upP * LEVELS > level) state = 1;
        } else {
          const downLevel = LEVELS - 1 - level;
          state = downP * LEVELS > downLevel ? 2 : 1;
        }
        const c = state === 0 ? col.dim : state === 1 ? col.b : col.a;
        mesh.material.color.setHex(c);
        mesh.material.emissive.setHex(state ? c : 0x000000);
        const pulse = state ? 0.5 + 0.2 * Math.sin(t * 6 + level) : 0;
        mesh.material.emissiveIntensity += (pulse - mesh.material.emissiveIntensity) * 0.25;
        const s = state ? 1.08 : 1;
        mesh.scale.setScalar(mesh.scale.x + (s - mesh.scale.x) * 0.2);
      });
    }

    /* ---------- Station 3: TCP AIMD ---------- */
    const tcp = new THREE.Group();
    tcp.position.x = SPACING * 3;
    const hostGeo = new THREE.BoxGeometry(1.4, 1.4, 1.4);
    const hostA = new THREE.Mesh(hostGeo, mat(0x38e2d8));
    const hostB = new THREE.Mesh(hostGeo, mat(0xe14258));
    hostA.position.set(-6.5, -1.6, 0);
    hostB.position.set(6.5, -1.6, 0);
    const link = new THREE.Line(new THREE.BufferGeometry().setFromPoints([hostA.position, hostB.position]), lineMat(0x6b7690, 0.6));
    tcp.add(hostA, hostB, link);
    const PK = 14;
    const packets = [];
    const pkGeo = new THREE.SphereGeometry(0.22, 12, 10);
    for (let i = 0; i < PK; i++) {
      const p = new THREE.Mesh(pkGeo, mat(0x38e2d8));
      p.userData = { i, lost: false, seed: Math.random() };
      tcp.add(p);
      packets.push(p);
    }
    const CW_N = 160;
    const cwPos = new Float32Array(CW_N * 3);
    const cwGeo = new THREE.BufferGeometry();
    cwGeo.setAttribute('position', new THREE.BufferAttribute(cwPos, 3));
    const cwLine = new THREE.Line(cwGeo, new THREE.LineBasicMaterial({ color: 0x34d399 }));
    tcp.add(cwLine);
    const cwHistory = new Array(CW_N).fill(2);
    let cwnd = 2, ssthresh = 14, lastStep = 0, lossFlash = 0;
    scene.add(tcp);
    themed.push((c) => {
      hostA.material.color.setHex(c.b); hostA.material.emissive.setHex(c.b);
      hostB.material.color.setHex(c.a); hostB.material.emissive.setHex(c.a);
      cwLine.material.color.setHex(c.c);
    });

    function updateTcp(t, w) {
      const col = COL();
      // advance a simple Reno model at ~8 RTT/sec
      const step = Math.floor(t * 8);
      while (lastStep < step) {
        lastStep++;
        if (cwnd >= 15.5) { ssthresh = Math.max(4, cwnd / 2); cwnd = ssthresh; lossFlash = 1; }
        else cwnd = cwnd < ssthresh ? Math.min(cwnd * 2, 16) : cwnd + 1;
        cwHistory.push(cwnd); cwHistory.shift();
      }
      lossFlash *= 0.94;
      for (let i = 0; i < CW_N; i++) {
        cwPos[i * 3] = (i / (CW_N - 1) - 0.5) * 13;
        cwPos[i * 3 + 1] = 1.2 + (cwHistory[i] / 16) * 3.4;
        cwPos[i * 3 + 2] = 0;
      }
      cwGeo.attributes.position.needsUpdate = true;
      packets.forEach((p) => {
        const inFlight = p.userData.i < cwnd;
        p.visible = inFlight;
        if (!inFlight) return;
        const k = ((t * 0.55 + p.userData.i / PK) % 1);
        const x = -6.5 + k * 13;
        p.position.set(x, -1.6 + Math.sin(k * Math.PI) * 0.0, 0);
        const doomed = lossFlash > 0.5 && p.userData.i % 5 === 0;
        const c = doomed ? col.warn : col.b;
        p.material.color.setHex(c); p.material.emissive.setHex(c); p.material.emissiveIntensity = 0.6;
        if (doomed) p.position.y -= (1 - lossFlash) * 2;
      });
      hostA.rotation.y = hostB.rotation.y = t * 0.3;
    }

    /* ---------- Camera, scroll, interaction ---------- */
    let target = 0;       // continuous station index from scroll / clicks
    let current = 0;
    let override = null;  // set when a dot is clicked, until the user scrolls
    const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
    const applyTheme = () => { const c = COL(); themed.forEach((fn) => fn(c)); };
    applyTheme();
    new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    function scrollProgress() {
      const rect = section.getBoundingClientRect();
      const total = rect.height - window.innerHeight;
      const p = total > 0 ? Math.min(1, Math.max(0, -rect.top / total)) : 0;
      return p * (STATIONS.length - 1);
    }
    function onScroll() {
      override = null;
      target = scrollProgress();
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', (e) => {
      pointer.x = (e.clientX / window.innerWidth - 0.5) * 2;
      pointer.y = (e.clientY / window.innerHeight - 0.5) * 2;
    }, { passive: true });

    dots.forEach((d, i) => d.addEventListener('click', () => {
      const rect = section.getBoundingClientRect();
      const total = rect.height - window.innerHeight;
      const y = window.scrollY + rect.top + (i / (STATIONS.length - 1)) * total;
      window.scrollTo({ top: y, behavior: reduced ? 'auto' : 'smooth' });
    }));

    function resize() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = w / h < 0.9 ? 60 : 42; // wider FOV on portrait screens
      camera.updateProjectionMatrix();
    }
    new ResizeObserver(resize).observe(canvas);
    resize();

    let lastIdx = -1;
    function setLabel(idx) {
      if (idx === lastIdx) return;
      lastIdx = idx;
      titleEl.textContent = STATIONS[idx].title;
      metricEl.textContent = STATIONS[idx].metric;
      dots.forEach((d, i) => {
        d.classList.toggle('active', i === idx);
        d.setAttribute('aria-current', i === idx ? 'true' : 'false');
      });
      if (idx > 0) hintEl.classList.add('gone');
    }

    let visible = true;
    new IntersectionObserver((e) => { visible = e[0].isIntersecting; }, { threshold: 0 }).observe(canvas);

    const clock = new THREE.Clock();
    const lookAt = new THREE.Vector3();
    let prevT = 0;
    function frame() {
      requestAnimationFrame(frame);
      if (!visible && !reduced) return;
      const now = clock.getElapsedTime();
      const dt = Math.min(now - prevT, 0.1); // frame-rate independent easing
      prevT = now;
      const t = reduced ? 2.4 : now;
      current += (target - current) * (reduced ? 1 : 1 - Math.exp(-dt * 5));
      const pk = 1 - Math.exp(-dt * 3.5);
      pointer.sx += (pointer.x - pointer.sx) * pk;
      pointer.sy += (pointer.y - pointer.sy) * pk;

      const x = current * SPACING;
      const orbit = Math.sin(t * 0.25) * 0.6;
      camera.position.set(x + pointer.sx * 2.2 + orbit, 7.5 - pointer.sy * 1.2, 15);
      lookAt.set(x, 0, 0);
      camera.lookAt(lookAt);

      const idx = Math.round(current);
      setLabel(Math.max(0, Math.min(STATIONS.length - 1, idx)));

      const wt = (i) => Math.max(0, 1 - Math.abs(current - i));
      updateSched(t, wt(0));
      updateBlk(t, wt(1));
      updateCuda(t, wt(2));
      updateTcp(t, wt(3));

      sched.visible = Math.abs(current - 0) < 1.6;
      blk.visible = Math.abs(current - 1) < 1.6;
      cuda.visible = Math.abs(current - 2) < 1.6;
      tcp.visible = Math.abs(current - 3) < 1.6;

      renderer.render(scene, camera);
    }
    target = scrollProgress();
    current = target;
    frame();
    section.classList.add('wt-ready');
  }
})();
