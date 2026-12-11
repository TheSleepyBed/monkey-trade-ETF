/**
 * src/routes/refresh.js — POST /api/refresh
 * Manual refresh: re-fetch the universe and re-fetch quotes for every
 * symbol currently in the quote cache (bypassing the TTL). Same work the
 * background job does on its schedule (see src/services/refresh.js).
 */
'use strict';

const express = require('express');
const { refreshAll } = require('../services/refresh');

const router = express.Router();

router.post('/', async (req, res) => {
  const summary = await refreshAll({ manual: true });
  res.json(summary);
});

module.exports = router;
