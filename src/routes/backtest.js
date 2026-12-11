/**
 * src/routes/backtest.js — POST /api/backtest { holdings, start, end }
 * Buy-and-hold backtest vs QQQ / DIA (see src/services/backtest.js).
 */
'use strict';

const express = require('express');
const logger = require('../logger');
const { parseDate } = require('../utils');
const { runBacktest } = require('../services/backtest');

const router = express.Router();

router.post('/', async (req, res) => {
  const { holdings, start, end } = req.body || {};
  if (!Array.isArray(holdings) || !holdings.length) return res.status(400).json({ error: 'holdings required' });
  if (!parseDate(start) || !parseDate(end) || start > end) return res.status(400).json({ error: 'invalid start/end (YYYY-MM-DD)' });
  try {
    const result = await runBacktest({ holdings, start, end });
    logger.info('backtest', { start, end, holdings: holdings.length, totalReturn: result.portfolio.stats && result.portfolio.stats.totalReturn });
    res.json(result);
  } catch (e) {
    logger.error('backtest failed', { error: e.message, start, end });
    res.status(e.status || 500).json({ error: e.status === 502 ? e.message : `backtest failed: ${e.message}`, warnings: e.warnings || undefined });
  }
});

module.exports = router;
