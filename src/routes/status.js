/**
 * src/routes/status.js — GET /api/status
 * Operational snapshot: server uptime, universe freshness, quote provider
 * stats, cache stats, and last refresh run.
 */
'use strict';

const express = require('express');
const { config } = require('../config');
const { getUniverseStatus } = require('../data/universe');
const { getYahooStats } = require('../data/yahoo');
const { cacheStats } = require('../data/cache');
const { getRefreshStatus } = require('../services/refresh');

const startedAt = new Date().toISOString();
const router = express.Router();

router.get('/', (req, res) => {
  res.json({
    ok: true,
    serverTime: new Date().toISOString(),
    startedAt,
    uptimeSeconds: Math.floor(process.uptime()),
    config: {
      port: config.port,
      host: config.host,
      cacheTtlSeconds: config.cacheTtlSeconds,
      refreshIntervalMinutes: config.refreshIntervalMinutes,
      logRetentionDays: config.logRetentionDays,
      yahooTimeoutMs: config.yahooTimeoutMs,
      yahooDisableV7: config.yahooDisableV7,
    },
    universe: getUniverseStatus(),
    quotes: getYahooStats(),
    cache: cacheStats(),
    refresh: getRefreshStatus(),
  });
});

module.exports = router;
