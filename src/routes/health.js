/**
 * src/routes/health.js — GET /api/health
 * Liveness probe (also the Docker HEALTHCHECK target).
 */
'use strict';

const express = require('express');

const router = express.Router();

router.get('/', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

module.exports = router;
