/**
 * src/routes/portfolios.js — GET/POST/PUT/DELETE /api/portfolios
 * Portfolios persist in data/portfolios.json (see src/services/portfolioStore.js).
 * New portfolios get a `createdAt` ISO timestamp (time anchor) plus the
 * legacy `created` YYYY-MM-DD date.
 */
'use strict';

const express = require('express');
const store = require('../services/portfolioStore');

const router = express.Router();

router.get('/', (req, res) => res.json(store.list()));

router.post('/', (req, res) => {
  const { name, holdings, seed, groups, note } = req.body || {};
  if (!name || typeof name !== 'string') return res.status(400).json({ error: 'name required' });
  if (!Array.isArray(holdings) || !holdings.length) return res.status(400).json({ error: 'holdings required' });
  try {
    res.status(201).json(store.create({ name, holdings, seed, groups, note }));
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message });
  }
});

router.put('/:id', (req, res) => {
  const item = store.update(req.params.id, { name: req.body.name, note: req.body.note });
  if (!item) return res.status(404).json({ error: 'portfolio not found' });
  res.json(item);
});

router.delete('/:id', (req, res) => {
  const removed = store.remove(req.params.id);
  if (!removed) return res.status(404).json({ error: 'portfolio not found' });
  res.json({ deleted: removed.id });
});

module.exports = router;
