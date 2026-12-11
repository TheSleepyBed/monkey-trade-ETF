/**
 * src/routes/quote.js — GET /api/quote
 *
 * Two forms (both supported):
 *   - GET /api/quote?symbol=AAPL  (v2 contract, single symbol) ->
 *     flat { symbol, marketCap, pe, name, price, provider }.
 *   - GET /api/quote?symbols=AAPL,MSFT  (v1, batch, max 100) ->
 *     { quotes: { SYM: { marketCap, pe, name, price, provider } } }.
 * `provider` names the Yahoo endpoint that served the quote (v7, quoteSummary
 * or chart, with host — or "cache" for a TTL-cache hit); see src/data/yahoo.js.
 */
'use strict';

const express = require('express');
const { fetchQuotes } = require('../data/yahoo');
const { isValidTicker } = require('../utils');

const router = express.Router();

router.get('/', async (req, res) => {
  const single = String(req.query.symbol || '').trim().toUpperCase();
  if (single && req.query.symbols === undefined) {
    if (!isValidTicker(single)) return res.status(400).json({ error: 'no valid symbols' });
    const quotes = await fetchQuotes([single]);
    return res.json({ symbol: single, ...(quotes[single] || { marketCap: null, pe: null, name: null, price: null, provider: null }) });
  }
  const symbols = String(req.query.symbols || '').split(',').map((s) => s.trim().toUpperCase()).filter(isValidTicker).slice(0, 100);
  if (!symbols.length) return res.status(400).json({ error: 'no valid symbols' });
  const quotes = await fetchQuotes(symbols);
  res.json({ quotes });
});

module.exports = router;
