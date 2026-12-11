/**
 * src/logger.js — Daily rotating file logger + log retention cleanup.
 *
 * Purpose: structured, greppable server logs. One file per day:
 *   logs/app-YYYY-MM-DD.log
 * Each line is a JSON object: {"ts","level","msg",...meta}. Levels: info,
 * warn, error. Every line is also echoed to the console.
 *
 * Logged events (info unless noted): server start, draws, backtests,
 * provider fallbacks/errors (warn), cache refreshes, portfolio CRUD.
 *
 * Key functions:
 *   - log(level, msg, meta?), info(msg, meta?), warn(msg, meta?), error(msg, meta?)
 *   - logFileName(date?) — file name for a given date (default today).
 *   - cleanupOldLogs({ retentionDays, logsDir, dryRun, now }) — deletes
 *     app-YYYY-MM-DD.log files older than retentionDays. Pure enough to unit
 *     test: pass a temp logsDir and dryRun:true to preview without deleting.
 *     Returns { removed: [names], kept: [names], dryRun }.
 *   - startDailyCleanup() — runs cleanup once a day via setInterval.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { config, paths } = require('./config');

const LOGS_DIR = paths.logsDir;
const LOG_FILE_RE = /^app-(\d{4})-(\d{2})-(\d{2})\.log$/;

function logFileName(date = new Date()) {
  return `app-${date.toISOString().slice(0, 10)}.log`;
}

function ensureLogsDir() {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
}

function log(level, msg, meta) {
  const entry = { ts: new Date().toISOString(), level, msg, ...(meta ? { meta } : {}) };
  const line = `${JSON.stringify(entry)}\n`;
  try {
    ensureLogsDir();
    fs.appendFileSync(path.join(LOGS_DIR, logFileName()), line);
  } catch (e) {
    // Logging must never crash the server; fall back to console only.
    console.error('[logger] failed to write log file:', e.message);
  }
  const consoleFn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  consoleFn(`[${level}] ${msg}`, meta ? JSON.stringify(meta) : '');
}

function info(msg, meta) { log('info', msg, meta); }
function warn(msg, meta) { log('warn', msg, meta); }
function error(msg, meta) { log('error', msg, meta); }

/**
 * Delete log files older than `retentionDays` (default from config,
 * LOG_RETENTION_DAYS, 365). A file dated D is removed when D is more than
 * retentionDays before today (date-only comparison, UTC).
 *
 * @param {object} opts
 * @param {number} [opts.retentionDays] — keep files this young or younger.
 * @param {string} [opts.logsDir] — directory to clean (default logs/).
 * @param {boolean} [opts.dryRun] — when true, only report; delete nothing.
 * @param {Date} [opts.now] — reference date (default now; injectable for tests).
 * @returns {{ removed: string[], kept: string[], dryRun: boolean }}
 */
function cleanupOldLogs({ retentionDays = config.logRetentionDays, logsDir = LOGS_DIR, dryRun = false, now = new Date() } = {}) {
  const removed = [];
  const kept = [];
  let files = [];
  try { files = fs.readdirSync(logsDir); } catch { return { removed, kept, dryRun }; }
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const cutoffMs = today.getTime() - retentionDays * 24 * 3600 * 1000;
  for (const file of files) {
    const m = LOG_FILE_RE.exec(file);
    if (!m) continue; // only manage our own rotated logs
    const fileDate = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (fileDate.getTime() < cutoffMs) {
      if (!dryRun) {
        try { fs.unlinkSync(path.join(logsDir, file)); } catch (e) { warn('log cleanup failed', { file, error: e.message }); continue; }
      }
      removed.push(file);
    } else {
      kept.push(file);
    }
  }
  if (removed.length) info('log cleanup', { dryRun, retentionDays, removed });
  return { removed, kept, dryRun };
}

/** Run cleanupOldLogs() once every 24h (startup cleanup is done in server.js). */
function startDailyCleanup() {
  const timer = setInterval(() => {
    try { cleanupOldLogs(); } catch (e) { error('daily log cleanup failed', { error: e.message }); }
  }, 24 * 3600 * 1000);
  timer.unref();
  return timer;
}

module.exports = { log, info, warn, error, logFileName, cleanupOldLogs, startDailyCleanup, LOGS_DIR };
