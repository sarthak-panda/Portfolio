#!/usr/bin/env node
'use strict';
// Preloader benchmark: node scripts/bench-preload.js [baseUrl] [runs]
// Cold = fresh browser context (empty cache); warm = second visit in the same context. Network is throttled over CDP.
// Uses ?3d=on so software-GL machines (CI, sandboxes) still exercise the full 3D path; real GPUs are faster.
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:3111';
const RUNS = Number(process.argv[3] || 5);
const PROFILES = {
  'no throttle': null,
  'fast 4G (9 Mbps, 60 ms)': { latency: 60, downloadThroughput: 9e6 / 8, uploadThroughput: 4e6 / 8 },
  'slow 4G (1.6 Mbps, 150 ms)': { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8 },
};
const avg = (a) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);

async function visit(ctx, prof) {
  const page = await ctx.newPage();
  if (prof) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, ...prof });
  }
  const t = Date.now();
  await page.goto(`${BASE}/?3d=on`, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__sp && window.__sp.ms !== null, null, { timeout: 20000 });
  const wall = Date.now() - t;
  const sp = await page.evaluate(() => window.__sp);
  // scroll-to-bottom smoothness right after release: how many scene canvases already drew?
  const live = await page.evaluate(() => document.querySelectorAll('.live').length);
  await page.close();
  return { ms: sp.ms, reason: sp.reason, wall, live };
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const [name, prof] of Object.entries(PROFILES)) {
    const cold = [], warm = [], reasons = [];
    for (let i = 0; i < RUNS; i++) {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 } });
      const c = await visit(ctx, prof); cold.push(c.ms); reasons.push(c.reason);
      const w = await visit(ctx, prof); warm.push(w.ms); reasons.push(w.reason);
      await ctx.close();
    }
    console.log(`${name.padEnd(28)} cold avg ${avg(cold)} ms [${cold.join(', ')}]   warm avg ${avg(warm)} ms [${warm.join(', ')}]   timeouts ${reasons.filter((r) => r === 'timeout').length}`);
  }
  await browser.close();
})();
