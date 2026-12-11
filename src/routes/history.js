/**
 * src/routes/history.js — GET /api/history?symbol=AAPL&start=YYYY-MM-DD&end=YYYY-MM-DD
 * Returns daily OHLCV bars (adjusted closes) for one symbol.
 */
'use strict';

const express = require('express');
const { fetchHistory } = require('../data/yahoo');
const { isValidTicker, parseDate } = require('../utils');

const router = express.Router();

router.get('/', async (req, res) => {
  const symbol = String(req.query.symbol || '').toUpperCase();
  const start = String(req.query.start || '');
  const end = String(req.query.end || '');
  if (!isValidTicker(symbol)) return res.status(400).json({ error: 'invalid symbol' });
  if (!parseDate(start) || !parseDate(end) || start > end) return res.status(400).json({ error: 'invalid start/end (YYYY-MM-DD)' });
  try {
    const bars = await fetchHistory(symbol, start, end);
    res.json({ symbol, start, end, count: bars.length, bars });
  } catch (e) {
    res.status(502).json({ error: `failed to fetch history for ${symbol}: ${e.message}` });
  }
});

module.exports = router;
