'use strict';

(() => {
  const TOUR = [
    {
      id: 'systems',
      label: 'SYSTEMS',
      status: 'CO-SCHEDULING',
      title: 'Coordinating work across cores.',
      description: 'A custom Linux scheduling class keeps cooperating HPC threads progressing together.',
      tags: ['Linux kernel', 'C++', 'Concurrency'],
      link: 'https://github.com/sarthak-panda/OS-Course-IITD',
      linkText: 'View implementation',
      external: true,
      svg: `<svg class="tour-svg" viewBox="0 0 640 280" role="img" aria-label="Tasks pass through a gang scheduler and are coordinated across three CPU cores.">
        <path class="map-wire" d="M145 137 H230 M382 137 H445 M445 137 V63 H490 M445 137 V137 H490 M445 137 V211 H490"/>
        <path class="map-wire map-wire-dim" d="M70 92 V182 H118"/>
        <circle class="map-packet packet-one" r="5" cx="180" cy="137"/><circle class="map-packet packet-two" r="5" cx="420" cy="137"/>
        <g class="map-node"><rect x="28" y="92" width="117" height="90" rx="12"/><text class="map-label" x="86" y="119" text-anchor="middle">TASK GROUP</text><circle class="map-worker" cx="62" cy="145" r="9"/><circle class="map-worker" cx="86" cy="145" r="9"/><circle class="map-worker" cx="110" cy="145" r="9"/><text class="map-sub" x="86" y="167" text-anchor="middle">3 workers</text></g>
        <g class="map-node map-node-main"><rect x="230" y="91" width="152" height="92" rx="13"/><text class="map-label" x="306" y="123" text-anchor="middle">GANG SCHEDULER</text><text class="map-sub" x="306" y="145" text-anchor="middle">barrier-aware dispatch</text><path class="map-accent-line" d="M270 158 H342"/></g>
        <g class="map-node map-node-core"><rect x="490" y="35" width="116" height="56" rx="10"/><text class="map-label" x="548" y="59" text-anchor="middle">CPU 0</text><text class="map-sub" x="548" y="76" text-anchor="middle">worker A</text><rect x="490" y="109" width="116" height="56" rx="10"/><text class="map-label" x="548" y="133" text-anchor="middle">CPU 1</text><text class="map-sub" x="548" y="150" text-anchor="middle">worker B</text><rect x="490" y="183" width="116" height="56" rx="10"/><text class="map-label" x="548" y="207" text-anchor="middle">CPU 2</text><text class="map-sub" x="548" y="224" text-anchor="middle">worker C</text></g>
        <text class="map-note" x="306" y="218" text-anchor="middle">IPI-assisted coordination</text>
      </svg>`
    },
    {
      id: 'gpu',
      label: 'PARALLEL COMPUTING',
      status: 'THREAD BLOCKS',
      title: 'Many threads. One coordinated result.',
      description: 'CUDA threads build a frequency map, then use a shared-memory Blelloch scan.',
      tags: ['CUDA', 'Shared memory', 'Blelloch scan'],
      link: 'https://github.com/sarthak-panda/Sem6',
      linkText: 'View CUDA code',
      external: true,
      svg: `<svg class="tour-svg" viewBox="0 0 640 280" role="img" aria-label="Input values are distributed to CUDA thread blocks, reduced with a parallel scan, and written to output.">
        <path class="map-wire" d="M132 137 H205 M405 137 H468"/><circle class="map-packet packet-one" r="5" cx="160" cy="137"/><circle class="map-packet packet-two" r="5" cx="435" cy="137"/>
        <g class="map-node"><rect x="24" y="91" width="108" height="92" rx="12"/><text class="map-label" x="78" y="116" text-anchor="middle">INPUT</text><g class="map-worker"><rect x="47" y="132" width="12" height="12" rx="3"/><rect x="64" y="132" width="12" height="12" rx="3"/><rect x="81" y="132" width="12" height="12" rx="3"/><rect x="98" y="132" width="12" height="12" rx="3"/></g><text class="map-sub" x="78" y="163" text-anchor="middle">data tiles</text></g>
        <g class="map-node map-node-main"><rect x="205" y="57" width="200" height="160" rx="13"/><text class="map-label" x="305" y="80" text-anchor="middle">THREAD BLOCKS</text>
          <g class="map-worker"><rect x="231" y="98" width="25" height="24" rx="4"/><rect x="263" y="98" width="25" height="24" rx="4"/><rect x="295" y="98" width="25" height="24" rx="4"/><rect x="327" y="98" width="25" height="24" rx="4"/><rect x="359" y="98" width="25" height="24" rx="4"/><rect x="231" y="130" width="25" height="24" rx="4"/><rect x="263" y="130" width="25" height="24" rx="4"/><rect x="295" y="130" width="25" height="24" rx="4"/><rect x="327" y="130" width="25" height="24" rx="4"/><rect x="359" y="130" width="25" height="24" rx="4"/></g>
          <text class="map-sub" x="305" y="184" text-anchor="middle">parallel scan</text><path class="map-accent-line" d="M252 196 H358"/>
        </g>
        <g class="map-node"><rect x="468" y="91" width="148" height="92" rx="12"/><text class="map-label" x="542" y="116" text-anchor="middle">PREFIX SUM</text><path class="map-accent-line" d="M494 147 H590"/><text class="map-sub" x="542" y="164" text-anchor="middle">ordered output</text></g>
      </svg>`
    },
    {
      id: 'network',
      label: 'NETWORKS',
      status: 'RELIABLE DELIVERY',
      title: 'Reliability above an unreliable link.',
      description: 'A UDP transport layer adds acknowledgements, retransmission and congestion control.',
      tags: ['UDP', 'TCP Reno / Cubic', 'Mininet'],
      link: 'https://github.com/sarthak-panda?tab=repositories',
      linkText: 'Browse repositories',
      external: true,
      svg: `<svg class="tour-svg" viewBox="0 0 640 280" role="img" aria-label="A sender transmits packets through a transport layer and SDN switch to a receiver, which returns acknowledgements.">
        <path class="map-wire" d="M133 126 H213 M365 126 H439"/><path class="map-wire map-wire-dim" d="M518 159 V220 H80 V159"/>
        <circle class="map-packet packet-one" r="5" cx="169" cy="126"/><circle class="map-packet packet-two" r="5" cx="405" cy="126"/>
        <g class="map-node"><rect x="25" y="88" width="108" height="78" rx="12"/><text class="map-label" x="79" y="116" text-anchor="middle">SENDER</text><text class="map-sub" x="79" y="139" text-anchor="middle">seq = n</text></g>
        <g class="map-node map-node-main"><rect x="213" y="88" width="152" height="78" rx="12"/><text class="map-label" x="289" y="116" text-anchor="middle">UDP TRANSPORT</text><text class="map-sub" x="289" y="139" text-anchor="middle">ACK / timeout</text></g>
        <g class="map-node"><rect x="439" y="88" width="86" height="78" rx="12"/><text class="map-label" x="482" y="116" text-anchor="middle">SDN</text><text class="map-sub" x="482" y="139" text-anchor="middle">switch</text></g>
        <g class="map-node"><rect x="542" y="88" width="78" height="78" rx="12"/><text class="map-label" x="581" y="116" text-anchor="middle">HOST</text><text class="map-sub" x="581" y="139" text-anchor="middle">receive</text></g>
        <path class="map-wire" d="M525 126 H542"/><text class="map-note" x="300" y="244" text-anchor="middle">ACK path returns to sender</text><text class="map-sub" x="300" y="260" text-anchor="middle">recovery · fairness · congestion window</text>
      </svg>`
    },
    {
      id: 'ai',
      label: 'GENAI',
      status: 'TOOL EVALUATION',
      title: 'From model output to measurable quality.',
      description: 'An evaluation pipeline checks tool choice, arguments and the final response across MCP servers.',
      tags: ['LLM evaluation', 'MCP', 'LLM-as-a-Judge'],
      link: '#experience',
      linkText: 'View related experience',
      external: false,
      svg: `<svg class="tour-svg" viewBox="0 0 640 280" role="img" aria-label="A user request flows to an orchestrator, which calls MCP tools and sends the result to an evaluator.">
        <path class="map-wire" d="M126 137 H202 M355 137 H414 M414 137 V76 H460 M414 137 V198 H460 M535 76 H570 M535 198 H570"/>
        <circle class="map-packet packet-one" r="5" cx="164" cy="137"/><circle class="map-packet packet-two" r="5" cx="390" cy="137"/>
        <g class="map-node"><rect x="24" y="101" width="102" height="72" rx="12"/><text class="map-label" x="75" y="129" text-anchor="middle">REQUEST</text><text class="map-sub" x="75" y="150" text-anchor="middle">user prompt</text></g>
        <g class="map-node map-node-main"><rect x="202" y="83" width="153" height="108" rx="13"/><text class="map-label" x="278" y="119" text-anchor="middle">ORCHESTRATOR</text><text class="map-sub" x="278" y="142" text-anchor="middle">model + routing</text><path class="map-accent-line" d="M242 160 H314"/></g>
        <g class="map-node"><rect x="460" y="48" width="75" height="56" rx="10"/><text class="map-label" x="497" y="72" text-anchor="middle">MCP 01</text><text class="map-sub" x="497" y="88" text-anchor="middle">search</text><rect x="460" y="170" width="75" height="56" rx="10"/><text class="map-label" x="497" y="194" text-anchor="middle">MCP 02</text><text class="map-sub" x="497" y="210" text-anchor="middle">tools</text></g>
        <g class="map-node map-node-core"><rect x="570" y="101" width="62" height="72" rx="10"/><text class="map-label" x="601" y="129" text-anchor="middle">EVAL</text><text class="map-sub" x="601" y="150" text-anchor="middle">judge</text></g>
        <text class="map-note" x="497" y="252" text-anchor="middle">tool · arguments · response</text>
      </svg>`
    }
  ];

  function initTour() {
    const shell = document.querySelector('.tour-shell');
    if (!shell) return;

    const tabs = Array.from(shell.querySelectorAll('[data-tour-tab]'));
    const panel = document.getElementById('tour-panel');
    const title = document.getElementById('tour-title');
    const description = document.getElementById('tour-description');
    const kicker = document.getElementById('tour-kicker');
    const tags = document.getElementById('tour-tags');
    const visual = document.getElementById('tour-visual');
    const status = document.getElementById('tour-status');
    const link = document.getElementById('tour-link');
    const step = document.getElementById('tour-step');
    const progress = document.getElementById('tour-progress-fill');
    const previous = document.getElementById('tour-prev');
    const next = document.getElementById('tour-next');

    if (!panel || !title || !description || !visual || !link) return;
    let activeIndex = 0;

    function select(index, moveFocus = false) {
      activeIndex = (index + TOUR.length) % TOUR.length;
      const item = TOUR[activeIndex];
      shell.dataset.tour = item.id;
      tabs.forEach((tab, i) => {
        const selected = i === activeIndex;
        tab.classList.toggle('is-active', selected);
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
      });
      if (moveFocus) tabs[activeIndex].focus();

      panel.setAttribute('aria-labelledby', tabs[activeIndex].id);
      kicker.textContent = `${String(activeIndex + 1).padStart(2, '0')} / ${item.label}`;
      title.textContent = item.title;
      description.textContent = item.description;
      status.textContent = item.status;
      visual.innerHTML = item.svg;
      tags.replaceChildren(...item.tags.map((label) => {
        const chip = document.createElement('span');
        chip.textContent = label;
        return chip;
      }));
      link.href = item.link;
      link.textContent = item.linkText;
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '↗';
      link.appendChild(arrow);
      if (item.external) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      } else {
        link.removeAttribute('target');
        link.removeAttribute('rel');
      }
      step.innerHTML = `${String(activeIndex + 1).padStart(2, '0')} <span>/</span> 04`;
      progress.style.width = `${((activeIndex + 1) / TOUR.length) * 100}%`;
      previous.disabled = activeIndex === 0;
      next.innerHTML = activeIndex === TOUR.length - 1
        ? 'Restart <span aria-hidden="true">↺</span>'
        : 'Next <span aria-hidden="true">→</span>';
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => select(index));
      tab.addEventListener('keydown', (event) => {
        let target = index;
        if (event.key === 'ArrowRight') target = (index + 1) % TOUR.length;
        else if (event.key === 'ArrowLeft') target = (index - 1 + TOUR.length) % TOUR.length;
        else if (event.key === 'Home') target = 0;
        else if (event.key === 'End') target = TOUR.length - 1;
        else return;
        event.preventDefault();
        select(target, true);
      });
    });

    previous.addEventListener('click', () => select(activeIndex - 1));
    next.addEventListener('click', () => select(activeIndex + 1));
    select(0);
  }

  document.addEventListener('DOMContentLoaded', initTour);
})();
