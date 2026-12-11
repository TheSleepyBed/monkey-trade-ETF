/**
 * src/config.js — Environment configuration for the Monkey Dart ETF backend.
 *
 * Purpose: single source of truth for every tunable setting. All values come
 * from environment variables with safe defaults, so the same code runs on a
 * laptop, a VPS, or inside Docker without edits.
 *
 * Key exports:
 *   - config: { port, host, cacheTtlSeconds, refreshIntervalMinutes,
 *               logRetentionDays, yahooTimeoutMs, yahooDisableV7, ... }
 *   - paths:  { root, dataDir, cacheDir, portfoliosFile, universeFile, logsDir }
 *             (derived from __dirname — never hardcoded absolute paths)
 *
 * No hardcoded localhost URLs or absolute paths live here.
 */
'use strict';

const path = require('path');

function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function envBool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === '1' || raw.toLowerCase() === 'true';
}

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');

const config = {
  /** Port the HTTP server listens on. Default 3000. */
  port: envInt('PORT', 3000),
  /** Interface to bind. Default 0.0.0.0 (reachable from other machines). */
  host: process.env.HOST || '0.0.0.0',
  /** Quote cache TTL, seconds. Default 300 (5 min — quotes are "short TTL"). */
  cacheTtlSeconds: envInt('CACHE_TTL_SECONDS', 300),
  /** Background refresh interval, minutes. Default 15. */
  refreshIntervalMinutes: envInt('REFRESH_INTERVAL_MINUTES', 15),
  /** Log retention, days. Log files older than this are deleted. Default 365. */
  logRetentionDays: envInt('LOG_RETENTION_DAYS', 365),
  /** Per-request timeout for Yahoo/Nasdaq fetches, ms. Default 15000. */
  yahooTimeoutMs: envInt('YAHOO_TIMEOUT_MS', 15000),
  /**
   * Test knob: set YAHOO_DISABLE_V7=1 to skip the v7 quote API entirely and
   * force the fallback chain (quoteSummary -> chart). Used to verify the
   * fallbacks work when v7 is unavailable (it currently returns 401).
   */
  yahooDisableV7: envBool('YAHOO_DISABLE_V7', false),
  nodeEnv: process.env.NODE_ENV || 'development',
};

const paths = {
  root: ROOT,
  dataDir: DATA_DIR,
  cacheDir: path.join(DATA_DIR, 'cache'),
  portfoliosFile: path.join(DATA_DIR, 'portfolios.json'),
  universeFile: path.join(DATA_DIR, 'universe.json'),
  logsDir: path.join(ROOT, 'logs'),
};

module.exports = { config, paths };
