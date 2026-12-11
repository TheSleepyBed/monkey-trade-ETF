/**
 * src/routes/draw.js — POST /api/draw { groups, seed, groupSize }
 *
 * Draws `groups` groups of `groupSize` tickers from the Nasdaq-500 universe
 * with a seeded RNG (same seed -> same draw), ranks each group by the
 * market-cap + P/E composite, assigns weights (see src/services/draw.js),
 * and merges the groups into one ETF (equal weight per group, duplicates
 * summed). Market cap comes from the universe; trailing P/E from Yahoo.
 *
 * Response (v1-compatible shape; `groups` is the array of ranked groups):
 *   { seed, groupCount, groupSize, groups, merged, universeCount,
 *     weightNote, equalFallback }
 * For groupSize < 4, weightNote explains the equal-weight fallback.
 */
'use strict';

const express = require('express');
const logger = require('../logger');
const { getUniverse } = require('../data/universe');
const { fetchQuotes } = require('../data/yahoo');
const { rankGroup, pickGroups, mergeGroups } = require('../services/draw');

const router = express.Router();

router.post('/', async (req, res) => {
  const groups = Math.max(1, Math.min(5, parseInt(req.body.groups, 10) || 5));
  const groupSize = req.body.groupSize === undefined || req.body.groupSize === '' ? 10 : parseInt(req.body.groupSize, 10);
  if (!Number.isInteger(groupSize) || groupSize < 2 || groupSize > 30) {
    return res.status(400).json({ error: 'groupSize must be an integer between 2 and 30' });
  }
  const seed = req.body.seed === undefined || req.body.seed === '' ? String(Date.now()) : String(req.body.seed);
  try {
    const universe = (await getUniverse()).tickers;
    if (universe.length < 50) return res.status(500).json({ error: 'universe too small' });

    const tickers = universe.map((u) => u.ticker);
    const infoByTicker = new Map(universe.map((u) => [u.ticker, { company: u.company, marketCap: u.marketCap ?? null }]));
    const drawnGroups = pickGroups(tickers, groups, groupSize, seed);
    const allTickers = new Set(drawnGroups.flat());
    const quotes = await fetchQuotes([...allTickers]);

    let weightNote = null;
    let equalFallback = false;
    const resultGroups = drawnGroups.map((picks) => {
      const items = picks.map((t) => ({
        ticker: t,
        company: (quotes[t] && quotes[t].name) || (infoByTicker.get(t) && infoByTicker.get(t).company) || t,
        marketCap: infoByTicker.get(t) ? infoByTicker.get(t).marketCap : (quotes[t] ? quotes[t].marketCap : null),
        pe: quotes[t] ? quotes[t].pe : null,
      }));
      const ranked = rankGroup(items);
      if (ranked.weightNote) { weightNote = ranked.weightNote; equalFallback = ranked.equalFallback; }
      return ranked.holdings;
    });
    const merged = mergeGroups(resultGroups);
    logger.info('draw', { seed, groups, groupSize, universeCount: universe.length, mergedHoldings: merged.length, equalFallback });
    res.json({ seed, groupCount: groups, groupSize, groups: resultGroups, merged, universeCount: universe.length, weightNote, equalFallback });
  } catch (e) {
    logger.error('draw failed', { error: e.message, seed });
    res.status(500).json({ error: `draw failed: ${e.message}` });
  }
});

module.exports = router;
