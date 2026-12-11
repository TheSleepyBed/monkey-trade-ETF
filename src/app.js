/**
 * src/app.js — Express app assembly.
 *
 * Purpose: wires routes, static frontend files, docs files, and error
 * handling together.
 * No listening here — server.js owns that, so tests can import the app
 * without starting a server or background jobs.
 *
 * Key functions:
 *   - app: the configured Express application.
 *   - startBackgroundJobs(): starts the quote/universe refresh interval and
 *     the daily log-cleanup interval (called once by server.js).
 *
 * Routes (all under /api):
 *   GET  /api/universe, /api/history, /api/quote, /api/health, /api/status
 *   POST /api/draw, /api/backtest, /api/refresh
 *   GET/POST/PUT/DELETE /api/portfolios
 */
'use strict';

const express = require('express');
const path = require('path');
const logger = require('./logger');
const { startBackgroundRefresh } = require('./services/refresh');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
// API documentation (docs/API.md, ARCHITECTURE.md, DEPLOY.md) served
// as static files so the in-app Docs view can fetch and render them.
app.use('/docs', express.static(path.join(__dirname, '..', 'docs')));

app.use('/api/universe', require('./routes/universe'));
app.use('/api/history', require('./routes/history'));
app.use('/api/quote', require('./routes/quote'));
app.use('/api/draw', require('./routes/draw'));
app.use('/api/portfolios', require('./routes/portfolios'));
app.use('/api/backtest', require('./routes/backtest'));
app.use('/api/health', require('./routes/health'));
app.use('/api/status', require('./routes/status'));
app.use('/api/refresh', require('./routes/refresh'));

app.use('/api', (req, res) => res.status(404).json({ error: 'unknown api endpoint' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  logger.error('unhandled error', { error: err.message, path: req.path });
  res.status(500).json({ error: 'internal server error' });
});

function startBackgroundJobs() {
  startBackgroundRefresh();
  logger.startDailyCleanup();
}

module.exports = { app, startBackgroundJobs };
