/**
 * src/data/cache.js — TTL caches for quotes and daily bars.
 *
 * Purpose: keep Yahoo calls cheap and repeat backtests bit-identical.
 *   - Quotes: short in-memory TTL cache (CACHE_TTL_SECONDS, default 300s).
 *     Each entry remembers which provider served it.
 *   - Daily bars: in-memory cache + on-disk JSON in data/cache/
 *     (keyed <SYMBOL>_<start>_<end>.json, same format as v1, so old cache
 *     files remain usable). A (symbol, start, end) window never changes once
 *     fetched, so disk entries are kept indefinitely.
 *
 * Key functions:
 *   - getQuote(symbol) / setQuote(symbol, data, provider) / cachedQuoteSymbols()
 *   - getHistory(key) / setHistory(key, bars)
 *   - historyCachePath(symbol, start, end)
 *   - readHistoryDisk(symbol, start, end) / writeHistoryDisk(symbol, start, end, bars)
 *   - cacheStats() — hit/miss counters + entry counts, surfaced by /api/status.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { config, paths } = require('../config');

const CACHE_DIR = paths.cacheDir;
fs.mkdirSync(CACHE_DIR, { recursive: true });

/* ------------------------------------------------------------------ */
/* quotes — short TTL, in-memory                                       */
/* ------------------------------------------------------------------ */

const quoteCache = new Map(); // symbol -> { at, data, provider }
let quoteHits = 0;
let quoteMisses = 0;

function getQuote(symbol) {
  const sym = symbol.toUpperCase();
  const entry = quoteCache.get(sym);
  if (entry && Date.now() - entry.at < config.cacheTtlSeconds * 1000) {
    quoteHits++;
    return { data: entry.data, provider: entry.provider, hit: true };
  }
  quoteMisses++;
  return { data: null, provider: null, hit: false };
}

function setQuote(symbol, data, provider) {
  quoteCache.set(symbol.toUpperCase(), { at: Date.now(), data, provider });
}

function cachedQuoteSymbols() {
  return [...quoteCache.keys()];
}

/* ------------------------------------------------------------------ */
/* daily bars — in-memory + data/cache/ on disk                        */
/* ------------------------------------------------------------------ */

const historyMemory = new Map(); // "<SYM>_<start>_<end>" -> { at, bars }

function historyKey(symbol, start, end) {
  return `${symbol.toUpperCase()}_${start}_${end}`;
}

function historyCachePath(symbol, start, end) {
  return path.join(CACHE_DIR, `${historyKey(symbol, start, end)}.json`);
}

function getHistory(symbol, start, end) {
  const entry = historyMemory.get(historyKey(symbol, start, end));
  return entry ? entry.bars : null;
}

function setHistory(symbol, start, end, bars) {
  historyMemory.set(historyKey(symbol, start, end), { at: Date.now(), bars });
}

function readHistoryDisk(symbol, start, end) {
  try {
    const cached = JSON.parse(fs.readFileSync(historyCachePath(symbol, start, end), 'utf8'));
    if (cached && Array.isArray(cached.bars) && cached.bars.length) return cached.bars;
  } catch { /* cache miss */ }
  return null;
}

function writeHistoryDisk(symbol, start, end, bars) {
  try {
    fs.writeFileSync(
      historyCachePath(symbol, start, end),
      JSON.stringify({ symbol: symbol.toUpperCase(), start, end, fetchedAt: new Date().toISOString(), bars }),
    );
  } catch { /* disk cache is best-effort */ }
}

/* ------------------------------------------------------------------ */

function cacheStats() {
  let diskFiles = 0;
  try { diskFiles = fs.readdirSync(CACHE_DIR).filter((f) => f.endsWith('.json')).length; } catch { /* ignore */ }
  return {
    quotes: { entries: quoteCache.size, hits: quoteHits, misses: quoteMisses, ttlSeconds: config.cacheTtlSeconds },
    history: { memoryEntries: historyMemory.size, diskFiles },
  };
}

module.exports = {
  getQuote, setQuote, cachedQuoteSymbols,
  getHistory, setHistory, historyCachePath, readHistoryDisk, writeHistoryDisk,
  cacheStats,
};
