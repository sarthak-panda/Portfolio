'use strict';
/**
 * Zero-dependency auth primitives: scrypt password hashing, TOTP (RFC 6238),
 * server-side sessions and a small login rate limiter.
 */
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

/* ---------------- Password hashing ---------------- */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const expected = Buffer.from(hashB64, 'base64');
    const key = await scrypt(String(password), Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(N), r: Number(r), p: Number(p),
    });
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

function safeEqualText(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/* ---------------- TOTP ---------------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totpAt(secretB32, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', base32Decode(secretB32)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1_000_000).padStart(6, '0');
}

function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

let lastTotpCounter = -1;
/** Verifies a 6-digit code (±1 step) and rejects replays of an already used step. */
function verifyTotp(secretB32, code) {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const now = Math.floor(Date.now() / 30000);
  for (const delta of [0, -1, 1]) {
    const counter = now + delta;
    if (safeEqualText(totpAt(secretB32, counter), clean)) {
      if (counter <= lastTotpCounter) return false;
      lastTotpCounter = counter;
      return true;
    }
  }
  return false;
}

/* ---------------- Sessions (server side, revocable) ---------------- */
function createSessionStore({ idleMs, absoluteMs, max = 20 }) {
  const sessions = new Map(); // sha256(sid) -> { createdAt, lastSeen }
  const key = (sid) => crypto.createHash('sha256').update(sid).digest('hex');

  const sweep = () => {
    const now = Date.now();
    for (const [k, s] of sessions) {
      if (now - s.createdAt > absoluteMs || now - s.lastSeen > idleMs) sessions.delete(k);
    }
  };
  setInterval(sweep, 10 * 60 * 1000).unref();

  return {
    create() {
      sweep();
      while (sessions.size >= max) sessions.delete(sessions.keys().next().value);
      const sid = crypto.randomBytes(32).toString('base64url');
      const now = Date.now();
      sessions.set(key(sid), { createdAt: now, lastSeen: now });
      return sid;
    },
    validate(sid) {
      if (!sid) return false;
      const s = sessions.get(key(sid));
      if (!s) return false;
      const now = Date.now();
      if (now - s.createdAt > absoluteMs || now - s.lastSeen > idleMs) {
        sessions.delete(key(sid));
        return false;
      }
      s.lastSeen = now;
      return true;
    },
    destroy(sid) { if (sid) sessions.delete(key(sid)); },
    destroyAll() { sessions.clear(); },
  };
}

/* ---------------- Login rate limiting ---------------- */
function createLoginLimiter({ maxFails = 5, windowMs = 15 * 60 * 1000, lockMs = 15 * 60 * 1000, globalMax = 60 } = {}) {
  const byIp = new Map();
  let globalFails = [];

  const entry = (ip) => {
    const now = Date.now();
    let e = byIp.get(ip);
    if (!e || now - e.first > windowMs) e = { fails: 0, first: now, lockedUntil: 0 };
    byIp.set(ip, e);
    return e;
  };
  setInterval(() => {
    const now = Date.now();
    for (const [ip, e] of byIp) if (now - e.first > windowMs && e.lockedUntil < now) byIp.delete(ip);
  }, 10 * 60 * 1000).unref();

  return {
    /** Returns seconds to wait, or 0 if the attempt may proceed. */
    retryAfter(ip) {
      const now = Date.now();
      globalFails = globalFails.filter((t) => now - t < windowMs);
      if (globalFails.length >= globalMax) return Math.ceil((windowMs - (now - globalFails[0])) / 1000);
      const e = entry(ip);
      return e.lockedUntil > now ? Math.ceil((e.lockedUntil - now) / 1000) : 0;
    },
    fail(ip) {
      const e = entry(ip);
      e.fails += 1;
      globalFails.push(Date.now());
      if (e.fails >= maxFails) e.lockedUntil = Date.now() + lockMs;
    },
    success(ip) { byIp.delete(ip); },
  };
}

module.exports = {
  hashPassword, verifyPassword, safeEqualText,
  generateTotpSecret, verifyTotp, totpAt,
  createSessionStore, createLoginLimiter,
};
