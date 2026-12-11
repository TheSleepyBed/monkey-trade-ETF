/**
 * src/services/refresh.js — Background refresh job + manual refresh.
 *
 * Purpose: keep cached data fresh without a user request in flight.
 *   - Every REFRESH_INTERVAL_MINUTES (default 15) the job re-fetches quotes
 *     for every symbol currently in the quote cache (bypassing the TTL) and
 *     re-fetches the universe if its 24h cache has expired.
 *   - POST /api/refresh triggers the same work on demand (manual refresh).
 *   - Last-run timestamps/results are recorded and surfaced by /api/status.
 *
 * Key functions:
 *   - refreshAll({ manual }) -> summary { universe, quotesRefreshed, providers, durationMs }
 *   - getRefreshStatus() -> { lastRunAt, lastResult, intervalMinutes }
 *   - startBackgroundRefresh() -> timer (setInterval; unref'd so it never
 *     blocks process exit on its own).
 */
'use strict';

const { config } = require('../config');
const logger = require('../logger');
const cache = require('../data/cache');
const { fetchQuotes } = require('../data/yahoo');
const { refreshUniverse, getUniverseStatus } = require('../data/universe');

const refreshStatus = {
  lastRunAt: null,
  lastResult: null,
  intervalMinutes: config.refreshIntervalMinutes,
};

async function refreshAll({ manual = false } = {}) {
  const started = Date.now();
  const summary = { manual, startedAt: new Date(started).toISOString() };
  try {
    const universe = await refreshUniverse();
    summary.universe = { live: universe.live, count: universe.count, asOf: universe.as_of };

    const symbols = cache.cachedQuoteSymbols();
    summary.quotesCached = symbols.length;
    if (symbols.length) {
      const quotes = await fetchQuotes(symbols, { forceRefresh: true });
      const served = Object.values(quotes).map((q) => q.provider).filter(Boolean);
      summary.quotesRefreshed = served.length;
      summary.providers = [...new Set(served)];
    } else {
      summary.quotesRefreshed = 0;
      summary.providers = [];
    }
    summary.durationMs = Date.now() - started;
    summary.ok = true;
  } catch (e) {
    summary.ok = false;
    summary.error = e.message;
    summary.durationMs = Date.now() - started;
    logger.error('refresh failed', { manual, error: e.message });
  }
  refreshStatus.lastRunAt = new Date().toISOString();
  refreshStatus.lastResult = summary;
  logger.info('cache refresh', { manual, ...summary });
  return summary;
}

function getRefreshStatus() {
  return { ...refreshStatus, universe: getUniverseStatus() };
}

function startBackgroundRefresh() {
  const intervalMs = Math.max(1, config.refreshIntervalMinutes) * 60 * 1000;
  logger.info('background refresh scheduled', { intervalMinutes: config.refreshIntervalMinutes });
  const timer = setInterval(() => {
    refreshAll({ manual: false }).catch((e) => logger.error('background refresh error', { error: e.message }));
  }, intervalMs);
  timer.unref();
  return timer;
}

module.exports = { refreshAll, getRefreshStatus, startBackgroundRefresh };
