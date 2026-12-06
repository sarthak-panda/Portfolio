'use strict';

/*
 * Interactive systems workbench
 * Three.js is loaded from a pinned CDN release. All geometry is procedural:
 * no stock models, diagram screenshots, image assets, or external trackers.
 */
(async function bootSystemsWorkbench() {
  const stage = document.getElementById('lab-stage');
  const canvas = document.getElementById('lab-canvas');
  if (!stage || !canvas) return;

  const STATIONS = [
    {
      id: 'systems', number: '01', label: 'SYSTEMS', short: 'Co-scheduling across CPU cores',
      domain: 'OPERATING SYSTEMS',
      title: 'Keeping cooperating threads together.',
      description: 'A custom Linux scheduling class co-schedules interdependent HPC threads across cores, with IPI-assisted coordination and per-CPU state.',
      facts: ['Custom scheduler class', 'IPI synchronisation', 'Per-CPU runqueues'],
      link: 'https://github.com/sarthak-panda/OS-Course-IITD',
      linkText: 'Explore the implementation'
    },
    {
      id: 'gpu', number: '02', label: 'GPU COMPUTE', short: 'Parallel work, shared memory, prefix scans',
      domain: 'PARALLEL COMPUTING',
      title: 'Turning many threads into one result.',
      description: 'CUDA threads build a frequency map, then use shared-memory Blelloch scan phases to compute parallel prefix sums.',
      facts: ['CUDA thread blocks', 'Atomic histogram', 'Blelloch scan'],
      link: 'https://github.com/sarthak-panda/Sem6',
      linkText: 'Explore the CUDA code'
    },
    {
      id: 'network', number: '03', label: 'NETWORKING', short: 'Reliable transport over an unreliable link',
      domain: 'COMPUTER NETWORKS',
      title: 'Making an unreliable link reliable.',
      description: 'A transport layer over UDP adds cumulative acknowledgements, retransmission and congestion control, then evaluates throughput and fairness in Mininet.',
      facts: ['Cumulative ACKs', 'Reno / Cubic', 'Mininet topologies'],
      link: 'https://github.com/sarthak-panda?tab=repositories',
      linkText: 'Browse related repositories'
    },
    {
      id: 'ai', number: '04', label: 'GENAI', short: 'Models, tools, and evaluation',
      domain: 'AI INFRASTRUCTURE',
      title: 'From model output to measurable quality.',
      description: 'An MCP evaluation framework checks tool selection, argument correctness and the final response across configurations and servers.',
      facts: ['MCP orchestration', 'LLM-as-a-Judge', 'Tool correctness'],
      link: '#experience',
      linkText: 'See related experience'
    }
  ];

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const stationButtons = Array.from(document.querySelectorAll('[data-lab-select]'));
  const detail = {
    number: document.getElementById('lab-scene-number'),
    name: document.getElementById('lab-scene-name'),
    short: document.getElementById('lab-scene-short'),
    kicker: document.getElementById('lab-detail-kicker'),
    title: document.getElementById('lab-detail-title'),
    description: document.getElementById('lab-detail-description'),
    link: document.getElementById('lab-project-link'),
    facts: document.getElementById('lab-facts')
  };

  function updateDetails(id) {
    const item = STATIONS.find((entry) => entry.id === id) || STATIONS[0];
    detail.number.textContent = `${item.number} / 04`;
    detail.name.textContent = item.label;
    detail.short.textContent = item.short;
    detail.kicker.textContent = `${item.number} / ${item.domain}`;
    detail.title.textContent = item.title;
    detail.description.textContent = item.description;
    detail.link.href = item.link;
    detail.link.replaceChildren(document.createTextNode(item.linkText));
    const arrow = document.createElement('span');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '↗';
    detail.link.appendChild(arrow);
    if (item.link.startsWith('http')) {
      detail.link.target = '_blank';
      detail.link.rel = 'noopener noreferrer';
    } else {
      detail.link.removeAttribute('target');
      detail.link.removeAttribute('rel');
    }
    detail.facts.replaceChildren(...item.facts.map((text) => {
      const chip = document.createElement('span');
      chip.textContent = text;
      return chip;
    }));
    stationButtons.forEach((button) => {
      const active = button.dataset.labSelect === item.id;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    stage.dataset.active = item.id;
  }

  let THREE;
  try {
    THREE = await import('https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js');
  } catch (error) {
    stage.classList.add('lab-no-webgl');
    document.getElementById('lab-fallback')?.removeAttribute('hidden');
    updateDetails('systems');
    stationButtons.forEach((button) => button.addEventListener('click', () => updateDetails(button.dataset.labSelect)));
    document.getElementById('lab-overview')?.addEventListener('click', () => updateDetails('systems'));
    return;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: window.devicePixelRatio <= 1.5,
      powerPreference: 'high-performance'
    });
  } catch (error) {
    stage.classList.add('lab-no-webgl');
    document.getElementById('lab-fallback')?.removeAttribute('hidden');
    updateDetails('systems');
    stationButtons.forEach((button) => button.addEventListener('click', () => updateDetails(button.dataset.labSelect)));
    document.getElementById('lab-overview')?.addEventListener('click', () => updateDetails('systems'));
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth < 700 ? 1.25 : 1.55));
  renderer.setClearColor(0x070a11, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x0a111b, 0.018);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  const ambient = new THREE.HemisphereLight(0xbedce7, 0x111925, 2.0);
  scene.add(ambient);
  const keyLight = new THREE.DirectionalLight(0xe6f7ff, 2.8);
  keyLight.position.set(-4, 10, 7);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x51dcd4, 1.45);
  rimLight.position.set(7, 6, -6);
  scene.add(rimLight);

  const world = new THREE.Group();
  scene.add(world);

  const colors = {
    systems: 0x38e2d8,
    gpu: 0xa78bfa,
    network: 0x60a5fa,
    ai: 0xf0abfc
  };
  const material = (color, roughness = 0.42, metalness = 0.45, emissive = 0x000000, intensity = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity: intensity });
  const darkMetal = material(0x142431, 0.35, 0.78);
  const boardMat = material(0x0d1a24, 0.54, 0.5);
  const edgeMat = material(0x1d3543, 0.42, 0.72);
  const whiteMat = material(0xb7cbd3, 0.26, 0.82);
  const pickables = [];
  const stationRefs = {};
  const clock = new THREE.Clock();

  function box(parent, size, mat, position, rotation) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), mat);
    mesh.position.set(position[0], position[1], position[2]);
    if (rotation) mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
    parent.add(mesh);
    return mesh;
  }

  function sphere(parent, radius, mat, position, detailLevel = 16) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, detailLevel, Math.max(8, detailLevel >> 1)), mat);
    mesh.position.set(position[0], position[1], position[2]);
    parent.add(mesh);
    return mesh;
  }

  function makeLine(parent, points, color, opacity = 0.58) {
    const geometry = new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
    parent.add(line);
    return line;
  }

  function makeLabel(parent, title, number, accent) {
    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 512;
    labelCanvas.height = 128;
    const ctx = labelCanvas.getContext('2d');
    ctx.clearRect(0, 0, 512, 128);
    ctx.fillStyle = 'rgba(5,12,19,.86)';
    ctx.strokeStyle = `#${accent.toString(16).padStart(6, '0')}`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(18, 12); ctx.lineTo(494, 12); ctx.lineTo(494, 116); ctx.lineTo(18, 116); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = `#${accent.toString(16).padStart(6, '0')}`;
    ctx.font = '700 18px monospace';
    ctx.fillText(number + ' / FIELD MODULE', 35, 43);
    ctx.fillStyle = '#eff8fb';
    ctx.font = '700 35px Arial, sans-serif';
    ctx.fillText(title, 35, 88);
    const texture = new THREE.CanvasTexture(labelCanvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
    sprite.position.set(0, 2.0, 0);
    sprite.scale.set(1.78, 0.445, 1);
    parent.add(sprite);
    return sprite;
  }

  // A continuous, floating lab bench: all four disciplines share one physical world.
  const floor = new THREE.GridHelper(28, 56, 0x28505c, 0x17303c);
  floor.position.y = -0.48;
  floor.material.transparent = true;
  floor.material.opacity = 0.26;
  world.add(floor);
  box(world, [15.2, 0.34, 4.35], darkMetal, [0, -0.28, 0]);
  box(world, [14.98, 0.07, 4.12], boardMat, [0, -0.075, 0]);
  box(world, [14.3, 0.035, 0.045], edgeMat, [0, -0.026, 2.0]);
  box(world, [14.3, 0.035, 0.045], edgeMat, [0, -0.026, -2.0]);
  for (let x = -6.7; x <= 6.71; x += 0.42) {
    box(world, [0.015, 0.012, 0.1], material(0x28434f, 0.6, 0.4), [x, -0.025, 1.83]);
  }

  // Fine traces connect the four stations to the shared backplane.
  const accentHex = Object.values(colors);
  const stationX = { systems: -5.25, gpu: -1.75, network: 1.75, ai: 5.25 };
  for (const [index, entry] of STATIONS.entries()) {
    const x = stationX[entry.id];
    const accent = colors[entry.id];
    makeLine(world, [[x, -0.015, -1.78], [x, 0.0, -2.23], [0, 0.0, -2.23]], accent, 0.23);
    const via = sphere(world, 0.055, material(accent, 0.3, 0.3, accent, 1.7), [x, 0.035, -1.78], 12);
    via.scale.set(1, 0.3, 1);
  }

  function stationBase(group, accent, index) {
    box(group, [2.84, 0.2, 3.38], darkMetal, [0, -0.005, 0]);
    box(group, [2.71, 0.07, 3.25], boardMat, [0, 0.112, 0]);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.26, 0.018, 8, 72),
      new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.78 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.17;
    group.add(ring);
    const light = new THREE.PointLight(accent, 2.2, 4.5, 2);
    light.position.set(0, 1.5, 0);
    group.add(light);
    for (let x = -1.19; x <= 1.2; x += 0.34) {
      for (const z of [-1.48, 1.48]) {
        const pin = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.045), material(accent, 0.35, 0.55, accent, 0.3));
        pin.position.set(x, 0.16, z);
        group.add(pin);
      }
    }
    makeLabel(group, STATIONS[index].label, STATIONS[index].number, accent);
    return ring;
  }

  function buildSystems(group, refs) {
    const model = new THREE.Group();
    model.position.y = 0.14;
    group.add(model);
    box(model, [2.22, 0.095, 2.42], material(0x10352f, 0.5, 0.45), [0, 0.12, 0]);
    const trace = material(colors.systems, 0.25, 0.3, colors.systems, 0.6);
    const coreMat = material(0x243b46, 0.28, 0.78, colors.systems, 0.22);
    box(model, [0.98, 0.34, 0.98], darkMetal, [0, 0.61, 0]);
    box(model, [0.76, 0.13, 0.76], whiteMat, [0, 0.84, 0]);
    box(model, [0.55, 0.045, 0.55], material(0x2c5259, 0.28, 0.6, colors.systems, 0.55), [0, 0.93, 0]);
    const cores = [];
    let index = 0;
    for (const x of [-0.76, 0.76]) for (const z of [-0.76, 0.76]) {
      const core = box(model, [0.42, 0.34, 0.42], coreMat, [x, 0.42, z]);
      box(model, [0.25, 0.035, 0.25], trace, [x, 0.61, z]);
      makeLine(model, [[x * 0.78, 0.34, z * 0.78], [x * 0.5, 0.52, z * 0.5], [0, 0.62, 0]], colors.systems, 0.6);
      cores.push({ mesh: core, phase: index++ * 1.2 });
    }
    // Gold contact pins frame the CPU package.
    for (let i = -4; i <= 4; i++) {
      for (const side of [-1, 1]) {
        box(model, [0.045, 0.035, 0.07], material(0x9eb5aa, 0.24, 0.88), [i * 0.105, 0.51, side * 0.58]);
        box(model, [0.07, 0.035, 0.045], material(0x9eb5aa, 0.24, 0.88), [side * 0.58, 0.51, i * 0.105]);
      }
    }
    refs.systems = { model, cores };
  }

  function buildGpu(group, refs) {
    const model = new THREE.Group();
    model.position.y = 0.14;
    group.add(model);
    box(model, [2.2, 0.14, 2.45], material(0x251b3b, 0.45, 0.6), [0, 0.16, 0]);
    box(model, [0.8, 0.18, 0.8], darkMetal, [0, 0.37, 0]);
    const tileGeometry = new THREE.BoxGeometry(0.17, 0.075, 0.17);
    const tileMaterial = new THREE.MeshStandardMaterial({ color: 0x6d5a9d, roughness: 0.36, metalness: 0.45, emissive: 0x281e45, emissiveIntensity: 0.8 });
    const columns = 9, rows = 9, tiles = new THREE.InstancedMesh(tileGeometry, tileMaterial, columns * rows);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const tileData = [];
    let k = 0;
    for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
      const x = (col - (columns - 1) / 2) * 0.205;
      const z = (row - (rows - 1) / 2) * 0.205;
      dummy.position.set(x, 0.61, z);
      dummy.updateMatrix();
      tiles.setMatrixAt(k, dummy.matrix);
      tileData.push({ row, col, index: k++ });
    }
    tiles.instanceMatrix.needsUpdate = true;
    model.add(tiles);
    const fanRing = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.035, 8, 44), material(0xc7b8ff, 0.3, 0.7, 0x6b4bd3, 0.45));
    fanRing.position.set(0, 0.44, 0);
    model.add(fanRing);
    refs.gpu = { model, tiles, tileData, color, fanRing, rows, columns };
  }

  function buildNetwork(group, refs) {
    const model = new THREE.Group();
    model.position.y = 0.13;
    group.add(model);
    box(model, [2.2, 0.13, 2.45], material(0x12253a, 0.48, 0.58), [0, 0.15, 0]);
    const routerMat = material(0x1c3850, 0.26, 0.72, colors.network, 0.5);
    const router = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.43, 0.62), routerMat);
    router.position.y = 0.57;
    model.add(router);
    const antenna = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.018, 8, 56), new THREE.MeshBasicMaterial({ color: colors.network, transparent: true, opacity: 0.8 }));
    antenna.position.y = 0.94;
    antenna.rotation.x = Math.PI / 2;
    model.add(antenna);
    const nodes = [], paths = [];
    const nodeMat = material(0x315674, 0.28, 0.62, colors.network, 0.7);
    for (let i = 0; i < 7; i++) {
      const angle = (i / 7) * Math.PI * 2 - Math.PI / 2;
      const x = Math.cos(angle) * 0.99, z = Math.sin(angle) * 0.99;
      const node = sphere(model, 0.16, nodeMat, [x, 0.56 + (i % 2) * 0.08, z], 18);
      const cap = sphere(model, 0.065, material(0xb8e6ff, 0.2, 0.25, colors.network, 1.3), [x, 0.73 + (i % 2) * 0.08, z], 12);
      makeLine(model, [[0, 0.57, 0], [x, 0.58 + (i % 2) * 0.08, z]], colors.network, 0.48);
      nodes.push({ node, cap, phase: i / 7 });
      paths.push({ from: new THREE.Vector3(0, 0.62, 0), to: new THREE.Vector3(x, 0.64 + (i % 2) * 0.08, z), phase: i / 7 });
    }
    const packets = paths.map((path) => sphere(model, 0.052, material(0xd9f2ff, 0.2, 0.25, colors.network, 1.8), [0, 0.6, 0], 10));
    refs.network = { model, router, antenna, nodes, paths, packets };
  }

  function buildAi(group, refs) {
    const model = new THREE.Group();
    model.position.y = 0.14;
    group.add(model);
    box(model, [2.2, 0.12, 2.45], material(0x311d37, 0.45, 0.58), [0, 0.15, 0]);
    const coreMat = material(0x713e75, 0.22, 0.6, colors.ai, 0.95);
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.52, 2), coreMat);
    core.position.y = 0.86;
    model.add(core);
    const wire = new THREE.Mesh(new THREE.IcosahedronGeometry(0.67, 1), new THREE.MeshBasicMaterial({ color: colors.ai, wireframe: true, transparent: true, opacity: 0.45 }));
    wire.position.copy(core.position);
    model.add(wire);
    const rings = [];
    for (let i = 0; i < 3; i++) {
      const orbit = new THREE.Mesh(new THREE.TorusGeometry(0.9 + i * 0.13, 0.012, 6, 80), new THREE.MeshBasicMaterial({ color: colors.ai, transparent: true, opacity: 0.42 - i * 0.07 }));
      orbit.position.y = 0.85;
      orbit.rotation.set(Math.PI / (2.1 + i * 0.22), i * 0.6, i * 0.25);
      model.add(orbit);
      rings.push(orbit);
    }
    const satellites = [];
    for (let i = 0; i < 5; i++) {
      const angle = i / 5 * Math.PI * 2;
      const satellite = sphere(model, 0.12, material(0x53375c, 0.26, 0.5, colors.ai, 1.05), [Math.cos(angle) * 1.02, 0.84 + Math.sin(angle * 2) * 0.12, Math.sin(angle) * 1.02], 16);
      makeLine(model, [[0, 0.86, 0], [Math.cos(angle) * 1.02, 0.84 + Math.sin(angle * 2) * 0.12, Math.sin(angle) * 1.02]], colors.ai, 0.42);
      satellites.push(satellite);
    }
    const evalBars = [];
    for (let i = 0; i < 3; i++) {
      const bar = box(model, [0.1, 0.1, 0.08], material(colors.ai, 0.3, 0.35, colors.ai, 0.65), [-0.76 + i * 0.19, 0.33, 1.02]);
      evalBars.push(bar);
    }
    refs.ai = { model, core, wire, rings, satellites, evalBars };
  }

  const builders = { systems: buildSystems, gpu: buildGpu, network: buildNetwork, ai: buildAi };
  for (let i = 0; i < STATIONS.length; i++) {
    const entry = STATIONS[i];
    const group = new THREE.Group();
    group.position.set(stationX[entry.id], 0, 0);
    group.userData.stationId = entry.id;
    world.add(group);
    const stationRing = stationBase(group, colors[entry.id], i);
    builders[entry.id](group, stationRefs);
    stationRefs[entry.id].ring = stationRing;
    group.traverse((object) => {
      if (object.isMesh || object.isSprite) {
        object.userData.stationId = entry.id;
        pickables.push(object);
      }
    });
    stationRefs[entry.id].group = group;
  }

  // A restrained field of floating signal dust adds depth without competing with the models.
  const dustCount = 260;
  const dustPositions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * 24;
    dustPositions[i * 3 + 1] = Math.random() * 5.8 - 0.2;
    dustPositions[i * 3 + 2] = (Math.random() - 0.5) * 14;
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({ color: 0x9dc5d2, size: 0.025, transparent: true, opacity: 0.47, sizeAttenuation: true }));
  world.add(dust);

  let selectedId = 'systems';
  let cameraTarget = new THREE.Vector3(0, 0.5, 0);
  let goalTarget = cameraTarget.clone();
  let radius = 17.8, goalRadius = 17.8;
  let yaw = 0.06, pitch = 0.37;
  let dragging = false, pointerDown = false, dragged = false;
  let startX = 0, startY = 0, lastX = 0, lastY = 0;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let visible = true;
  let raf = 0;

  function renderSize() {
    const width = Math.max(1, stage.clientWidth);
    const height = Math.max(1, stage.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    draw();
  }

  function choose(id, focus = true) {
    const entry = STATIONS.find((item) => item.id === id);
    if (!entry) return;
    selectedId = id;
    updateDetails(id);
    if (focus) {
      goalTarget.set(stationX[id], 0.63, 0);
      goalRadius = window.innerWidth < 680 ? 7.3 : 6.5;
    }
    stationButtons.forEach((button) => button.classList.toggle('is-active', button.dataset.labSelect === id));
    Object.entries(stationRefs).forEach(([stationId, refs]) => {
      const active = stationId === id;
      refs.ring.material.opacity = active ? 0.98 : 0.24;
      refs.ring.scale.setScalar(active ? 1.055 : 1);
      refs.group.scale.setScalar(active ? 1.025 : 1);
    });
    draw();
  }

  function overview() {
    goalTarget.set(0, 0.45, 0);
    goalRadius = window.innerWidth < 680 ? 20.8 : 17.8;
    draw();
  }

  function pointerPosition(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  function pick(event) {
    pointerPosition(event);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    const hit = hits.find((candidate) => candidate.object.userData.stationId);
    if (hit) choose(hit.object.userData.stationId, true);
  }

  canvas.addEventListener('pointerdown', (event) => {
    pointerDown = true;
    dragged = false;
    startX = lastX = event.clientX;
    startY = lastY = event.clientY;
    canvas.setPointerCapture?.(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!pointerDown) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    if (Math.abs(event.clientX - startX) + Math.abs(event.clientY - startY) > 5) dragged = true;
    if (dragged) {
      yaw -= dx * 0.006;
      pitch = THREE.MathUtils.clamp(pitch + dy * 0.004, 0.16, 1.05);
      draw();
    }
    lastX = event.clientX;
    lastY = event.clientY;
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!pointerDown) return;
    pointerDown = false;
    if (!dragged) pick(event);
  });
  canvas.addEventListener('pointercancel', () => { pointerDown = false; });
  canvas.addEventListener('pointerleave', () => { if (!pointerDown) canvas.style.cursor = 'grab'; });
  stationButtons.forEach((button) => button.addEventListener('click', () => choose(button.dataset.labSelect, true)));
  document.getElementById('lab-overview')?.addEventListener('click', overview);

  function updateCamera(delta) {
    const ease = 1 - Math.pow(0.001, delta);
    cameraTarget.lerp(goalTarget, ease);
    radius += (goalRadius - radius) * ease;
    const horizontal = radius * Math.cos(pitch);
    const desired = new THREE.Vector3(
      cameraTarget.x + Math.sin(yaw) * horizontal,
      cameraTarget.y + Math.sin(pitch) * radius,
      cameraTarget.z + Math.cos(yaw) * horizontal
    );
    camera.position.lerp(desired, ease);
    camera.lookAt(cameraTarget);
  }

  function updateModels(time) {
    const sys = stationRefs.systems;
    sys.cores.forEach(({ mesh, phase }) => {
      mesh.position.y = 0.42 + 0.055 * Math.sin(time * 2.2 + phase);
    });
    sys.ring.rotation.z = time * 0.22;

    const gpu = stationRefs.gpu;
    const tempColor = new THREE.Color();
    const gpuBaseColor = new THREE.Color(0x55427d);
    const gpuHighlightColor = new THREE.Color(0xc2a7ff);
    gpu.tileData.forEach(({ row, col, index }) => {
      const wave = (Math.sin((col * 0.7 + row * 0.36) - time * 3.0) + 1) * 0.5;
      const edge = Math.max(0, 1 - Math.abs(col - ((time * 2.2) % 9)) / 2.1);
      tempColor.copy(gpuBaseColor).lerp(gpuHighlightColor, Math.max(wave * 0.38, edge));
      gpu.tiles.setColorAt(index, tempColor);
    });
    if (gpu.tiles.instanceColor) gpu.tiles.instanceColor.needsUpdate = true;
    gpu.fanRing.rotation.y = time * 0.7;

    const network = stationRefs.network;
    network.router.rotation.y = time * 0.23;
    network.antenna.rotation.z = time * 0.25;
    network.packets.forEach((packet, i) => {
      const path = network.paths[i];
      const t = (time * 0.32 + path.phase) % 1;
      packet.position.lerpVectors(path.from, path.to, t);
    });

    const ai = stationRefs.ai;
    ai.model.rotation.y = Math.sin(time * 0.28) * 0.15;
    ai.core.rotation.y = time * 0.25;
    ai.core.rotation.x = Math.sin(time * 0.36) * 0.13;
    ai.wire.rotation.y = -time * 0.16;
    ai.rings[0].rotation.z = time * 0.18;
    ai.rings[1].rotation.x = Math.PI / 2 + Math.sin(time * 0.21) * 0.18;
    ai.rings[2].rotation.y = time * 0.17;
    ai.satellites.forEach((satellite, i) => {
      satellite.scale.setScalar(0.88 + 0.14 * (0.5 + 0.5 * Math.sin(time * 2 + i)));
    });
    ai.evalBars.forEach((bar, i) => {
      bar.scale.y = 0.45 + 1.6 * (0.5 + 0.5 * Math.sin(time * 2.1 + i * 0.85));
      bar.position.y = 0.33 + bar.scale.y * 0.035;
    });
    dust.rotation.y = time * 0.012;
  }

  let lastTime = 0;
  function draw() {
    updateCamera(1);
    renderer.render(scene, camera);
  }

  function animate() {
    if (!visible || document.hidden) return;
    raf = requestAnimationFrame(animate);
    const delta = Math.min(clock.getDelta(), 0.05);
    const time = clock.elapsedTime;
    updateCamera(delta);
    updateModels(time);
    renderer.render(scene, camera);
  }

  function start() {
    if (reducedMotion || raf || !visible || document.hidden) return;
    raf = requestAnimationFrame(animate);
  }
  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  const observer = new IntersectionObserver((entries) => {
    visible = entries[0]?.isIntersecting ?? true;
    if (visible) {
      if (reducedMotion) draw();
      else start();
    } else stop();
  }, { threshold: 0.02 });
  observer.observe(stage);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else if (reducedMotion) draw();
    else start();
  });
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(renderSize).observe(stage);
  } else {
    window.addEventListener('resize', renderSize, { passive: true });
  }

  renderSize();
  choose('systems', false);
  if (!reducedMotion) start();
})();
