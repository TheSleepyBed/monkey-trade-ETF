/**
 * state.js — shared app state + shape normalisation.
 *
 * Key exports:
 *   state            — { universe, portfolios, selected, currentDraw, selectedSymbol }
 *   loadUniverse / loadPortfolios — fetch + normalise + cache in state
 *   setSelected(p)   — set the portfolio the backtest lab works on
 *   normalizeHolding / normalizePortfolio / normalizeDraw / normalizeBacktest
 *     — translate between the v1 server shapes and the v2 API contract:
 *       holding:  ticker|symbol, company|name
 *       portfolio: created|createdAt, holdings[].ticker|symbol
 *       draw:     groups as array-of-arrays OR [{tickers:[...]}], merged likewise
 *       backtest: res.portfolio.{curve,stats} OR top-level {curve,totalReturn,...}
 */
'use strict';

import { getUniverse, getPortfolios } from './api.js';
import { datePart } from './utils.js';

export const state = {
  universe: [],       // [{ symbol, name, marketCap }]
  portfolios: [],     // normalized portfolios (see normalizePortfolio)
  selected: null,     // normalized portfolio for the backtest lab
  currentDraw: null,  // normalized draw { seed, groups, merged, weightNote }
  selectedSymbol: null,
};

export function normalizeHolding(h = {}) {
  const symbol = h.symbol || h.ticker || '';
  return {
    symbol,
    ticker: symbol,
    name: h.name || h.company || symbol,
    company: h.name || h.company || symbol,
    marketCap: h.marketCap ?? null,
    pe: h.pe ?? null,
    rank: h.rank ?? null,
    weight: typeof h.weight === 'number' ? h.weight : 0,
  };
}

export function normalizePortfolio(p = {}) {
  const createdAt = p.createdAt || p.created || null;
  return {
    id: p.id,
    name: p.name || '未命名组合',
    holdings: (p.holdings || []).map(normalizeHolding),
    createdAt,
    created: datePart(createdAt),
    seed: p.seed ?? null,
    groups: p.groups ?? null,
    note: p.note || '',
  };
}

function normalizeGroup(g) {
  if (Array.isArray(g)) return g.map(normalizeHolding);
  if (g && Array.isArray(g.tickers)) return g.tickers.map(normalizeHolding);
  if (g && Array.isArray(g.holdings)) return g.holdings.map(normalizeHolding);
  return [];
}

export function normalizeDraw(data = {}) {
  const groupsRaw = Array.isArray(data.groups) ? data.groups : [];
  const mergedRaw = data.merged
    ? (Array.isArray(data.merged) ? data.merged : (data.merged.tickers || []))
    : [];
  return {
    seed: data.seed ?? null,
    // v1 returns groups as a NUMBER in one duplicate key and as an array in
    // the other; the array wins in JSON, but guard anyway.
    groups: groupsRaw.map(normalizeGroup),
    groupCount: Array.isArray(data.groups) ? data.groups.length
      : (typeof data.groups === 'number' ? data.groups : groupsRaw.length),
    merged: mergedRaw.map(normalizeHolding),
    universeCount: data.universeCount ?? null,
    weightNote: data.weightNote || null,
  };
}

export function normalizeBacktest(res = {}) {
  const pf = res.portfolio || res;
  const curve = pf.curve || res.curve || [];
  const stats = pf.stats || {
    totalReturn: res.totalReturn,
    annualizedReturn: res.annualizedReturn,
    maxDrawdown: res.maxDrawdown,
    volatility: res.volatility,
    sharpe: res.sharpe,
    tradingDays: res.tradingDays,
  };
  const bench = (b) => {
    if (!b) return null;
    return { curve: b.curve || [], stats: b.stats || null, error: b.error || null, symbol: b.symbol || null };
  };
  const benchmarks = res.benchmarks || {};
  return {
    start: res.start || null,
    end: res.end || null,
    buyDate: res.buyDate || pf.buyDate || null,
    curve,
    stats,
    benchmarks: { QQQ: bench(benchmarks.QQQ), DIA: bench(benchmarks.DIA) },
    contributions: (res.contributions || []).map((c) => ({
      symbol: c.symbol || c.ticker,
      ticker: c.symbol || c.ticker,
      weight: c.weight ?? 0,
      stockReturn: c.stockReturn ?? null,
      contribution: c.contribution ?? 0,
    })),
    warnings: res.warnings || [],
  };
}

export async function loadUniverse() {
  try {
    const data = await getUniverse();
    const tickers = data.tickers || data.universe || [];
    state.universe = tickers.map((t) => ({
      symbol: t.symbol || t.ticker,
      ticker: t.symbol || t.ticker,
      name: t.name || t.company || '',
      company: t.name || t.company || '',
      marketCap: t.marketCap ?? null,
    }));
    return { count: state.universe.length, live: !!data.live, asOf: data.as_of || null };
  } catch {
    state.universe = [];
    return { count: 0, live: false, asOf: null };
  }
}

export async function loadPortfolios() {
  try {
    const list = await getPortfolios();
    state.portfolios = (Array.isArray(list) ? list : []).map(normalizePortfolio);
  } catch {
    state.portfolios = [];
  }
  return state.portfolios;
}

export function setSelected(p) {
  state.selected = p ? normalizePortfolio(p) : null;
  return state.selected;
}

/** The pre-seeded merged ETF from the first experiment round, if present. */
export function defaultPortfolio() {
  return state.portfolios.find((p) => p.id === 'seed-20261211-merged')
    || state.portfolios[state.portfolios.length - 1]
    || null;
}
