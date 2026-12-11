/**
 * server.js — Thin entry point for the Monkey Dart ETF backend (v2).
 *
 * All behaviour lives in src/: src/app.js assembles the Express app,
 * src/routes/* handle endpoints, src/services/* hold business logic, and
 * src/data/* talk to Yahoo / Nasdaq. This file only cleans up old logs,
 * starts listening on HOST:PORT, and starts the background jobs.
 *
 * Run:  npm install && npm start   ->  http://localhost:3000
 */
'use strict';

const { app, startBackgroundJobs } = require('./src/app');
const { config } = require('./src/config');
const logger = require('./src/logger');

// Delete log files older than LOG_RETENTION_DAYS on startup (daily runs after).
logger.cleanupOldLogs();

const server = app.listen(config.port, config.host, () => {
  const displayHost = config.host === '0.0.0.0' ? 'localhost' : config.host;
  logger.info('server started', { host: config.host, port: config.port, env: config.nodeEnv });
  console.log(`Monkey Dart ETF (v2) running at http://${displayHost}:${config.port}`);
  console.log('Universe: 500 Nasdaq stocks (data/universe.json + live Nasdaq screener)');
  console.log(`Portfolios persisted in data/portfolios.json; logs in logs/`);
});

startBackgroundJobs();

module.exports = server;
