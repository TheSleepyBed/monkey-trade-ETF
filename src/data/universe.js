/**
 * src/data/universe.js — Nasdaq-500 universe (live screener + bundled fallback).
 *
 * Purpose: the stock pool every draw samples from.
 *   - Live: Nasdaq official stock screener API
 *     (api.nasdaq.com/api/screener/stocks, exchange=nasdaq, download=true).
 *   - Filtering (same as v1): keep common stocks with marketCap > 0, drop
 *     sector "Finance", drop preferreds / units / notes / warrants / rights
 *     by name, drop KSPI (Kaspi.kz — no sector assigned, but a bank/fintech);
 *     sort by market cap desc, keep the top 500.
 *   - Fallback: bundled data/universe.json when the live fetch fails or
 *     returns too few names (< 400 after filtering).
 *   - The live result is cached in memory for 24h; refreshUniverse() forces
 *     a re-fetch (used by the background job and POST /api/refresh).
 *
 * Key functions:
 *   - getUniverse({ force }) -> { as_of, source, count, tickers, live }
 *   - refreshUniverse() — same as getUniverse({ force: true }).
 *   - getUniverseStatus() -> { lastUpdated, source, live, count }
 */
'use strict';

const fs = require('fs');
const { paths } = require('../config');
const logger = require('../logger');
const { fetchJson, fmtDate } = require('../utils');

const NAME_EXCLUDE = /preferred|preference shares|tangible equity unit|notes?\s+due|senior notes|subordinated notes|debenture|limited partner|common units|\bunits?\b|\bwarrants?\b|\brights?\b/i;
const MANUAL_EXCLUDE = new Set(['KSPI']); // Kaspi.kz: no sector assigned, but a bank/fintech
const UNIVERSE_TTL_MS = 24 * 3600 * 1000;

let universeCache = null; // { at, data }
let status = { lastUpdated: null, source: null, live: false, count: 0 };

function parseMarketCap(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const s = v.replace(/[$,]/g, '').trim();
    const m = s.match(/^([\d.]+)\s*([KMBT])?$/i);
    if (!m) return 0;
    const mult = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(m[2] || '').toUpperCase()] || 1;
    return parseFloat(m[1]) * mult;
  }
  return 0;
}

function loadBundledUniverse() {
  const raw = JSON.parse(fs.readFileSync(paths.universeFile, 'utf8'));
  return { as_of: raw.as_of, source: `${raw.source} (bundled snapshot)`, count: raw.tickers.length, tickers: raw.tickers, live: false };
}

async function buildUniverseLive() {
  const url = 'https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=25&offset=0&exchange=nasdaq&download=true';
  const json = await fetchJson(url, { timeoutMs: 20000 });
  const rows = (json && json.data && json.data.rows) || [];
  if (!rows.length) throw new Error('Nasdaq screener returned no rows');
  const kept = [];
  for (const r of rows) {
    const ticker = String(r.symbol || '').trim().toUpperCase();
    const name = String(r.name || '').trim();
    const mc = parseMarketCap(r.marketCap);
    const sector = String(r.sector || '').trim();
    if (!ticker || mc <= 0) continue;
    if (sector === 'Finance') continue;
    if (MANUAL_EXCLUDE.has(ticker)) continue;
    if (NAME_EXCLUDE.test(name)) continue;
    kept.push({ ticker, company: name, marketCap: mc, sector });
  }
  kept.sort((a, b) => b.marketCap - a.marketCap);
  const top = kept.slice(0, 500).map(({ ticker, company, marketCap }) => ({ ticker, company, marketCap }));
  if (top.length < 400) throw new Error(`only ${top.length} universe members after filtering`);
  return {
    as_of: fmtDate(new Date()),
    source: 'Nasdaq official stock screener API (api.nasdaq.com/api/screener/stocks, exchange=nasdaq) — live',
    count: top.length,
    tickers: top,
    live: true,
  };
}

async function getUniverse({ force = false } = {}) {
  if (!force && universeCache && Date.now() - universeCache.at < UNIVERSE_TTL_MS) {
    return universeCache.data;
  }
  try {
    const data = await buildUniverseLive();
    universeCache = { at: Date.now(), data };
    status = { lastUpdated: new Date().toISOString(), source: data.source, live: true, count: data.count };
    logger.info('universe refreshed', { live: true, count: data.count, asOf: data.as_of });
    return data;
  } catch (e) {
    logger.warn('universe live fetch failed, using bundled snapshot', { error: e.message });
    const data = loadBundledUniverse();
    status = { lastUpdated: new Date().toISOString(), source: data.source, live: false, count: data.count };
    return data;
  }
}

function refreshUniverse() {
  return getUniverse({ force: true });
}

function getUniverseStatus() {
  return { ...status };
}

module.exports = { getUniverse, refreshUniverse, getUniverseStatus, loadBundledUniverse, buildUniverseLive };
