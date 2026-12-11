/**
 * src/data/yahoo.js — Yahoo Finance provider chain (quotes + daily history).
 *
 * Provider chain for quotes (first success wins; every step tries query1,
 * then query2):
 *   1. v7 quote API      GET /v7/finance/quote?symbols=A,B   (batch-capable)
 *      — kept FIRST, as required. NOTE: as of 2026-12-11 this returns
 *      HTTP 401 Unauthorized in this sandbox on both hosts, so in practice
 *      requests fall through to (2). The chain exists precisely so the app
 *      keeps working when Yahoo blocks one endpoint.
 *   2. v10 quoteSummary  GET /v10/finance/quoteSummary/<SYM>?modules=price,summaryDetail
 *      with a crumb + cookie (same approach as yfinance: GET fc.yahoo.com for
 *      cookies, then /v1/test/getcrumb). Single-symbol; fanned out with a
 *      concurrency limit of 3. Carries marketCap + trailing P/E + price.
 *   3. chart API         GET /v8/finance/chart/<SYM>?range=5d&interval=1d
 *      Last resort for a quote: meta carries price + long/short name, but no
 *      marketCap/P/E (those come back null). Still real, usable data.
 *
 * History (daily bars) uses the chart API (v8) with the same host fallback.
 *
 * Reliability: retries with exponential backoff on 429/5xx (and network
 * aborts); 401 on quoteSummary forces a fresh crumb+cookie and retries.
 * Quotes are served from the short-TTL cache in src/data/cache.js when fresh.
 *
 * Observability: every quote fetch logs (info) which provider served it,
 * including cache hits and fallbacks; provider counts are exposed via
 * getYahooStats() and surfaced by GET /api/status.
 *
 * Test knob: YAHOO_DISABLE_V7=1 skips provider (1) entirely, letting you
 * verify the fallback chain end-to-end (see README / docs/API.md).
 *
 * Key functions:
 *   - fetchQuotes(symbols, { forceRefresh }) -> { SYM: { marketCap, pe, name, price, provider } }
 *   - fetchHistory(symbol, start, end) -> [ { date, open, high, low, close, adjClose, volume } ]
 *   - getYahooStats() -> { servedBy: { provider: count }, lastUpdated, lastProvider }
 */
'use strict';

const { config } = require('../config');
const logger = require('../logger');
const { YAHOO_USER_AGENT, YAHOO_HOSTS, sleep, mapLimit, fetchJson, parseDate, fmtDate, addDays } = require('../utils');
const cache = require('./cache');

const servedBy = {}; // provider label -> count of symbols served
let lastUpdated = null; // ISO timestamp of the last successful quote fetch
let lastProvider = null;

function recordServed(provider) {
  servedBy[provider] = (servedBy[provider] || 0) + 1;
  lastProvider = provider;
  lastUpdated = new Date().toISOString();
}

function getYahooStats() {
  return { servedBy: { ...servedBy }, lastUpdated, lastProvider };
}

function isRetryable(e) {
  return /HTTP 429|HTTP 5\d\d/.test(e.message) || /abort|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed/i.test(e.message);
}

/** Retry fn() up to `attempts` times with exponential backoff on 429/5xx. */
async function withBackoff(fn, { attempts = 3, baseMs = 600, label = 'yahoo' } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (!isRetryable(e) || attempt === attempts - 1) throw e;
      const delay = baseMs * 2 ** attempt;
      logger.warn('yahoo retry', { label, attempt: attempt + 1, delayMs: delay, error: e.message });
      await sleep(delay);
    }
  }
  throw lastErr;
}

/* ------------------------------------------------------------------ */
/* provider 1: v7 quote API (batch)                                    */
/* ------------------------------------------------------------------ */

async function fetchQuoteV7(symbols, host) {
  const json = await fetchJson(`${host}/v7/finance/quote?symbols=${symbols.map(encodeURIComponent).join(',')}`);
  const results = (json && json.quoteResponse && json.quoteResponse.result) || [];
  if (!results.length) throw new Error('v7 quote returned no results');
  const out = {};
  for (const r of results) {
    const sym = String(r.symbol || '').toUpperCase();
    if (!sym) continue;
    out[sym] = {
      marketCap: typeof r.marketCap === 'number' ? r.marketCap : null,
      pe: typeof r.trailingPE === 'number' ? r.trailingPE : null,
      name: r.longName || r.shortName || null,
      price: typeof r.regularMarketPrice === 'number' ? r.regularMarketPrice : null,
    };
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* provider 2: v10 quoteSummary (crumb + cookie, yfinance approach)    */
/* ------------------------------------------------------------------ */

let yahooCookie = '';
let yahooCrumb = null;
let yahooCrumbAt = 0;
let yahooAuthPromise = null;

async function yahooAuth() {
  // Step 1: hit fc.yahoo.com to obtain cookies; step 2: get the crumb.
  const res = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': YAHOO_USER_AGENT }, redirect: 'manual' });
  const setCookie = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const cookies = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (cookies) yahooCookie = cookies;
  const crumbRes = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
    headers: { 'User-Agent': YAHOO_USER_AGENT, Cookie: yahooCookie },
  });
  if (!crumbRes.ok) throw new Error(`getcrumb HTTP ${crumbRes.status}`);
  const crumb = (await crumbRes.text()).trim();
  if (!crumb || crumb.length > 64 || /[^A-Za-z0-9_.\-]/.test(crumb)) throw new Error('bad crumb from Yahoo');
  yahooCrumb = crumb;
  yahooCrumbAt = Date.now();
  return crumb;
}

async function ensureYahooAuth() {
  if (yahooCrumb && Date.now() - yahooCrumbAt < 30 * 60 * 1000) return yahooCrumb;
  // Serialize concurrent auth attempts so cookie and crumb always match.
  if (!yahooAuthPromise) yahooAuthPromise = yahooAuth().finally(() => { yahooAuthPromise = null; });
  return yahooAuthPromise;
}

const rawOf = (o) => (o && typeof o.raw === 'number' ? o.raw : null);

async function fetchQuoteSummaryOne(symbol, host) {
  const sym = symbol.toUpperCase();
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const crumb = await ensureYahooAuth();
    try {
      const res = await fetch(
        `${host}/v10/finance/quoteSummary/${encodeURIComponent(sym)}?modules=price,summaryDetail&crumb=${encodeURIComponent(crumb)}`,
        { headers: { 'User-Agent': YAHOO_USER_AGENT, Cookie: yahooCookie } },
      );
      if (res.status === 401) {
        // Crumb/cookie mismatch: force a fresh auth and retry.
        yahooCrumb = null;
        lastErr = new Error(`quoteSummary 401 for ${sym}`);
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`quoteSummary HTTP ${res.status} for ${sym}`);
        await sleep(800 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`quoteSummary HTTP ${res.status} for ${sym}`);
      const json = await res.json();
      const r = json && json.quoteSummary && json.quoteSummary.result && json.quoteSummary.result[0];
      if (!r) return { marketCap: null, pe: null, name: null, price: null };
      return {
        marketCap: rawOf(r.price && r.price.marketCap),
        // trailingPE lives in summaryDetail, not defaultKeyStatistics.
        pe: rawOf(r.summaryDetail && r.summaryDetail.trailingPE),
        name: (r.price && (r.price.longName || r.price.shortName)) || null,
        price: rawOf(r.price && r.price.regularMarketPrice),
      };
    } catch (e) {
      lastErr = e;
      await sleep(500 * (attempt + 1));
    }
  }
  throw lastErr || new Error(`quoteSummary failed for ${sym}`);
}

/* ------------------------------------------------------------------ */
/* provider 3: chart API (price + name only — no marketCap / P/E)      */
/* ------------------------------------------------------------------ */

async function fetchQuoteChartOne(symbol, host) {
  const sym = symbol.toUpperCase();
  const json = await fetchJson(`${host}/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`);
  const result = json && json.chart && json.chart.result && json.chart.result[0];
  const meta = result && result.meta;
  if (!meta) throw new Error(`chart quote: no meta for ${sym}`);
  return {
    marketCap: null,
    pe: null,
    name: meta.longName || meta.shortName || null,
    price: typeof meta.regularMarketPrice === 'number' ? meta.regularMarketPrice
      : typeof meta.chartPreviousClose === 'number' ? meta.chartPreviousClose : null,
  };
}

/* ------------------------------------------------------------------ */
/* orchestrator: fetchQuotes                                           */
/* ------------------------------------------------------------------ */

/**
 * Fetch quotes for a list of symbols through the provider chain.
 * Returns { SYM: { marketCap, pe, name, price, provider } }.
 * Symbols served from the short-TTL cache get provider "cache".
 * With forceRefresh:true the cache is bypassed (used by background refresh).
 */
async function fetchQuotes(symbols, { forceRefresh = false } = {}) {
  const out = {};
  const pending = [];
  for (const rawSym of symbols) {
    const sym = String(rawSym).toUpperCase();
    if (!forceRefresh) {
      const cached = cache.getQuote(sym);
      if (cached.hit) {
        out[sym] = { ...cached.data, provider: 'cache' };
        recordServed('cache');
        logger.info('quote served', { symbol: sym, provider: 'cache' });
        continue;
      }
    }
    pending.push(sym);
  }
  if (!pending.length) return out;

  // --- Provider 1: v7 batch (unless disabled for testing) ---
  let remaining = [...pending];
  if (!config.yahooDisableV7) {
    for (const host of YAHOO_HOSTS) {
      try {
        const batch = await withBackoff(() => fetchQuoteV7(remaining, host), { label: `v7:${host}` });
        const served = [];
        for (const sym of remaining) {
          if (batch[sym]) {
            out[sym] = { ...batch[sym], provider: `v7:${host}` };
            cache.setQuote(sym, batch[sym], `v7:${host}`);
            recordServed(`v7:${host}`);
            logger.info('quote served', { symbol: sym, provider: `v7:${host}` });
            served.push(sym);
          }
        }
        remaining = remaining.filter((s) => !served.includes(s));
        if (!remaining.length) return out;
        // v7 answered but missed some symbols: fall through for those.
        break;
      } catch (e) {
        logger.warn('quote provider fallback', { from: `v7:${host}`, error: e.message });
      }
    }
  } else {
    logger.info('quote provider v7 disabled (YAHOO_DISABLE_V7=1), using fallbacks');
  }

  // --- Provider 2: quoteSummary, per symbol, concurrency 3 ---
  const qsResults = await mapLimit(remaining, 3, async (sym) => {
    for (const host of YAHOO_HOSTS) {
      try {
        const data = await withBackoff(() => fetchQuoteSummaryOne(sym, host), { label: `quoteSummary:${host}` });
        return { sym, data, provider: `quoteSummary:${host}` };
      } catch (e) {
        logger.warn('quote provider fallback', { symbol: sym, from: `quoteSummary:${host}`, error: e.message });
      }
    }
    return { sym, data: null, provider: null };
  });
  const stillMissing = [];
  for (const r of qsResults) {
    if (r.data) {
      out[r.sym] = { ...r.data, provider: r.provider };
      cache.setQuote(r.sym, r.data, r.provider);
      recordServed(r.provider);
      logger.info('quote served', { symbol: r.sym, provider: r.provider });
    } else {
      stillMissing.push(r.sym);
    }
  }
  if (!stillMissing.length) return out;

  // --- Provider 3: chart API, per symbol, concurrency 3 ---
  const chartResults = await mapLimit(stillMissing, 3, async (sym) => {
    for (const host of YAHOO_HOSTS) {
      try {
        const data = await withBackoff(() => fetchQuoteChartOne(sym, host), { label: `chart:${host}` });
        return { sym, data, provider: `chart:${host}` };
      } catch (e) {
        logger.warn('quote provider fallback', { symbol: sym, from: `chart:${host}`, error: e.message });
      }
    }
    return { sym, data: null, provider: null };
  });
  for (const r of chartResults) {
    if (r.data) {
      out[r.sym] = { ...r.data, provider: r.provider };
      cache.setQuote(r.sym, r.data, r.provider);
      recordServed(r.provider);
      logger.info('quote served', { symbol: r.sym, provider: r.provider });
    } else {
      logger.error('quote failed on all providers', { symbol: r.sym });
      out[r.sym] = { marketCap: null, pe: null, name: null, price: null, provider: null, error: 'all Yahoo providers failed' };
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* history: daily bars via chart API (v8), host fallback + disk cache  */
/* ------------------------------------------------------------------ */

async function fetchHistory(symbol, start, end) {
  const sym = symbol.toUpperCase();
  const mem = cache.getHistory(sym, start, end);
  if (mem) return mem;
  const disk = cache.readHistoryDisk(sym, start, end);
  if (disk) { cache.setHistory(sym, start, end, disk); return disk; }

  const period1 = Math.floor(parseDate(start).getTime() / 1000);
  const period2 = Math.floor(addDays(parseDate(end), 1).getTime() / 1000);
  const q = `?period1=${period1}&period2=${period2}&interval=1d&events=div,split`;
  let lastErr = null;
  for (const host of YAHOO_HOSTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const json = await withBackoff(
          () => fetchJson(`${host}/v8/finance/chart/${encodeURIComponent(sym)}${q}`),
          { attempts: 1, label: `chart-history:${host}` },
        );
        const result = json && json.chart && json.chart.result && json.chart.result[0];
        if (!result || !result.timestamp) throw new Error(`no chart result for ${sym}`);
        const quote = (result.indicators && result.indicators.quote && result.indicators.quote[0]) || {};
        const adj = (result.indicators && result.indicators.adjclose && result.indicators.adjclose[0] && result.indicators.adjclose[0].adjclose) || quote.close;
        const bars = [];
        result.timestamp.forEach((ts, i) => {
          const close = quote.close && quote.close[i];
          if (close == null) return;
          bars.push({
            date: fmtDate(new Date(ts * 1000)),
            open: quote.open ? quote.open[i] : close,
            high: quote.high ? quote.high[i] : close,
            low: quote.low ? quote.low[i] : close,
            close,
            adjClose: adj && adj[i] != null ? adj[i] : close,
            volume: quote.volume ? quote.volume[i] || 0 : 0,
          });
        });
        bars.sort((a, b) => a.date.localeCompare(b.date));
        if (!bars.length) throw new Error(`empty bars for ${sym}`);
        cache.setHistory(sym, start, end, bars);
        cache.writeHistoryDisk(sym, start, end, bars);
        return bars;
      } catch (e) {
        lastErr = e;
        if (/HTTP 429|HTTP 5\d\d/.test(e.message)) await sleep(1200);
      }
    }
  }
  throw lastErr || new Error(`history fetch failed for ${sym}`);
}

module.exports = { fetchQuotes, fetchHistory, getYahooStats };
