/**
 * src/utils.js — Small shared helpers (no app state, no I/O beyond fetch).
 *
 * Key functions:
 *   - sleep(ms), mapLimit(items, limit, fn)
 *   - fetchJson(url, { timeoutMs, headers }) — JSON fetch with timeout; throws
 *     `HTTP <status> for <url>` on non-2xx so callers can match 429/5xx.
 *   - isValidTicker(s), parseDate(s), fmtDate(d), addDays(d, n)
 *   - hashSeed(seed), mulberry32(a) — deterministic seeded RNG for draws.
 *   - YAHOO_USER_AGENT, YAHOO_HOSTS — shared Yahoo constants.
 */
'use strict';

const { config } = require('./config');

const YAHOO_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const YAHOO_HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/** Run async tasks with a concurrency limit. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

async function fetchJson(url, { timeoutMs = config.yahooTimeoutMs, headers = {} } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': YAHOO_USER_AGENT, Accept: 'application/json, text/plain, */*', ...headers },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally { clearTimeout(t); }
}

function isValidTicker(s) {
  return typeof s === 'string' && /^[A-Z0-9.\-^]{1,12}$/.test(s.trim().toUpperCase());
}

function parseDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}
function fmtDate(d) { return d.toISOString().slice(0, 10); }
function addDays(d, n) { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; }

/** FNV-1a hash: turns an arbitrary seed string into a uint32. */
function hashSeed(seed) {
  const s = String(seed);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Deterministic PRNG (mulberry32). Same seed -> same sequence, every run. */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

module.exports = {
  YAHOO_USER_AGENT, YAHOO_HOSTS,
  sleep, mapLimit, fetchJson,
  isValidTicker, parseDate, fmtDate, addDays,
  hashSeed, mulberry32,
};
