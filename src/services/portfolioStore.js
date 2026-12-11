/**
 * src/services/portfolioStore.js — Portfolio CRUD, persisted to data/portfolios.json.
 *
 * Purpose: the only module that reads/writes the portfolios file. Every
 * portfolio created through create() gets a `createdAt` ISO timestamp — the
 * time anchor for the portfolio — alongside the legacy `created` YYYY-MM-DD
 * date string (kept for backward compatibility with v1 data and the
 * frontend). Pre-seeded v1 portfolios were backfilled with a createdAt
 * derived from their `created` date.
 *
 * Key functions:
 *   - list() -> portfolio[]
 *   - get(id) -> portfolio | undefined
 *   - create({ name, holdings, seed, groups, note }) -> portfolio (201-style object)
 *   - update(id, { name, note }) -> portfolio | null
 *   - remove(id) -> removed portfolio | null
 */
'use strict';

const fs = require('fs');
const { paths } = require('../config');
const logger = require('../logger');
const { isValidTicker } = require('../utils');

function readPortfolios() {
  try {
    const list = JSON.parse(fs.readFileSync(paths.portfoliosFile, 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function writePortfolios(list) {
  fs.writeFileSync(paths.portfoliosFile, JSON.stringify(list, null, 1));
}

function newId() { return `p-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`; }

function list() {
  return readPortfolios();
}

function get(id) {
  return readPortfolios().find((p) => p.id === id);
}

function cleanHoldings(holdings) {
  if (!Array.isArray(holdings)) return [];
  return holdings
    .filter((h) => h && isValidTicker(h.ticker) && typeof h.weight === 'number' && h.weight > 0)
    .map((h) => ({
      ticker: h.ticker.toUpperCase(),
      company: h.company || h.ticker,
      marketCap: h.marketCap ?? null,
      pe: h.pe ?? null,
      rank: h.rank ?? null,
      weight: h.weight,
    }));
}

function create({ name, holdings, seed, groups, note }) {
  const clean = cleanHoldings(holdings);
  if (!clean.length) {
    const err = new Error('no valid holdings');
    err.status = 400;
    throw err;
  }
  const now = new Date();
  const item = {
    id: newId(),
    name: String(name).slice(0, 80),
    seed: seed ?? null,
    groups: groups ?? null,
    note: note || '',
    created: now.toISOString().slice(0, 10),
    createdAt: now.toISOString(),
    holdings: clean,
  };
  const list = readPortfolios();
  list.push(item);
  writePortfolios(list);
  logger.info('portfolio created', { id: item.id, name: item.name, holdings: clean.length, createdAt: item.createdAt });
  return item;
}

function update(id, { name, note }) {
  const list = readPortfolios();
  const item = list.find((p) => p.id === id);
  if (!item) return null;
  if (typeof name === 'string' && name.trim()) item.name = name.slice(0, 80);
  if (typeof note === 'string') item.note = note;
  writePortfolios(list);
  logger.info('portfolio updated', { id });
  return item;
}

function remove(id) {
  const list = readPortfolios();
  const idx = list.findIndex((p) => p.id === id);
  if (idx < 0) return null;
  const [removed] = list.splice(idx, 1);
  writePortfolios(list);
  logger.info('portfolio deleted', { id });
  return removed;
}

module.exports = { list, get, create, update, remove, cleanHoldings };
