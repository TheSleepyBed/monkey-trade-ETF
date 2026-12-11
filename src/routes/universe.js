/**
 * src/routes/universe.js — GET /api/universe
 * Returns the Nasdaq-500 universe (live screener, bundled snapshot on failure).
 */
'use strict';

const express = require('express');
const { getUniverse } = require('../data/universe');

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    res.json(await getUniverse());
  } catch (e) {
    res.status(502).json({ error: `failed to load universe: ${e.message}` });
  }
});

module.exports = router;
