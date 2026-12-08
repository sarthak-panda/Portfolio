'use strict';
/**
 * In-memory sliding-window rate limiter. Keys are opaque strings; callers pass
 * member ids or *hashed* IP addresses (see hashIp), so no raw IP is ever kept,
 * and nothing here is persisted.
 */
const crypto = require('node:crypto');

function createRateLimiter() {
  const hits = new Map(); // key -> timestamps (ms), oldest first
  const salt = crypto.randomBytes(32); // per process: hashes cannot be linked across restarts

  setInterval(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const [k, arr] of hits) {
      while (arr.length && arr[0] < cutoff) arr.shift();
      if (!arr.length) hits.delete(k);
    }
  }, 10 * 60 * 1000).unref();

  return {
    /**
     * Checks every rule; records one hit against all of them only if all pass.
     * rules: [{ key, limit, windowMs }]. Returns seconds to wait, or 0.
     */
    take(rules) {
      const now = Date.now();
      let wait = 0;
      for (const r of rules) {
        const arr = hits.get(r.key) || [];
        const recent = arr.filter((t) => now - t < r.windowMs);
        if (recent.length >= r.limit) wait = Math.max(wait, Math.ceil((recent[0] + r.windowMs - now) / 1000));
      }
      if (wait > 0) return wait;
      for (const r of rules) {
        const arr = hits.get(r.key) || [];
        arr.push(now);
        if (arr.length > 500) arr.splice(0, arr.length - 500);
        hits.set(r.key, arr);
      }
      return 0;
    },
    hashIp(ip) { return crypto.createHmac('sha256', salt).update(String(ip)).digest('base64url').slice(0, 22); },
    reset() { hits.clear(); },
  };
}

module.exports = { createRateLimiter };
