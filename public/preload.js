/* Preloader: holds the first paint just long enough for everything the 3D page needs to be ready, then fades away.
   Waits for: window load (CSS, fonts, images), web fonts, three.js + every scene built and drawn (immersive.js -> "sp:3d"),
   and the /api/github + /api/leetcode responses (started here, consumed by app.js).
   Never blocks for long: repeat visits that load instantly never show it (150 ms grace), and a hard cap releases the page after 8 s. */
(function () {
  'use strict';
  var root = document.documentElement;
  var skip = false;
  try {
    skip = /[?&]3d=off\b/.test(location.search);
  } catch (e) { /* ignore */ }
  /* First-ever visit (nothing cached): show the loader at once so there is never a blank screen. Return visits get a 150 ms grace
     period, so a fully cached load never flashes it. Reduced-motion users get the same loader, just without animation (CSS). */
  var seen = false;
  try { seen = localStorage.getItem('sp-seen') === '1'; } catch (e) { /* private mode */ }
  if (seen) root.classList.add('pl-grace');

  var t0 = performance.now();
  var sp = window.__sp = { ms: null, reason: null };

  /* Start the API calls now so the responses are waiting when app.js asks for them. */
  var pre = window.__pre = {};
  function warm(key, url) {
    try { pre[key] = fetch(url).catch(function () { return null; }); } catch (e) { pre[key] = null; }
    return pre[key] ? pre[key].then(function () {}) : Promise.resolve();
  }
  var dataDone = Promise.all([warm('github', '/api/github'), warm('leetcode', '/api/leetcode')]);

  if (skip) { sp.ms = 0; sp.reason = 'skipped'; return; }
  root.classList.add('preloading');

  var steps = { page: false, fonts: false, scenes: false, data: false };
  var finished = false;
  function paint() {
    var n = 0; for (var k in steps) if (steps[k]) n++;
    var fill = document.getElementById('pl-fill');
    if (fill) fill.style.transform = 'scaleX(' + Math.max(0.06, n / 4) + ')';
    var label = document.getElementById('pl-label');
    if (label) label.textContent = !steps.page ? 'loading assets' : !steps.fonts ? 'setting type' : !steps.scenes ? 'warming up scenes' : 'syncing live data';
  }
  function finish(reason) {
    if (finished) return;
    finished = true;
    sp.ms = Math.round(performance.now() - t0);
    sp.reason = reason;
    try { performance.mark('preloader-done'); localStorage.setItem('sp-seen', '1'); } catch (e) { /* ignore */ }
    var el = document.getElementById('preloader');
    var fill = document.getElementById('pl-fill');
    if (fill) fill.style.transform = 'scaleX(1)';
    root.classList.add('pl-out');
    var remove = function () { root.classList.remove('preloading', 'pl-out', 'pl-grace'); if (el && el.parentNode) el.parentNode.removeChild(el); };
    /* A preloader that was never shown (fast load) is removed at once; a visible one fades first. */
    if (el && getComputedStyle(el).opacity > 0.05 && (sp.ms > 150 || !seen)) setTimeout(remove, 380); else remove();
  }
  function check() {
    paint();
    if (steps.page && steps.fonts && steps.scenes && steps.data) finish('ready');
  }

  function mark(k) { return function () { steps[k] = true; check(); }; }
  if (document.readyState === 'complete') steps.page = true; else window.addEventListener('load', mark('page'));
  try { (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(mark('fonts'), mark('fonts')); } catch (e) { steps.fonts = true; }
  dataDone.then(mark('data'));
  if (window.__sp3d) steps.scenes = true; else document.addEventListener('sp:3d', mark('scenes'));

  setTimeout(function () { finish('timeout'); }, 8000);
  document.addEventListener('DOMContentLoaded', paint);
})();
