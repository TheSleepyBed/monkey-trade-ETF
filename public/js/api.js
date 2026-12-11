/**
 * api.js — fetch wrapper for the Monkey Dart ETF REST API.
 *
 * Key functions:
 *   api(path, opts)      — JSON fetch; throws Error(data.error || HTTP n) on failure.
 *   fetchText(path)      — plain-text fetch (used for /docs/*.md); returns null on 404.
 *   getUniverse / getHistory / getQuote / postDraw / getPortfolios /
 *   savePortfolio / renamePortfolio / deletePortfolio / postBacktest /
 *   getStatus / postRefresh / getHealth
 *
 * Defensive by design: the backend is being refactored in parallel, so
 * callers must tolerate both the v1 shapes (e.g. holdings use `ticker`,
 * portfolios use `created`, /api/quote takes `?symbols=`) and the v2
 * contract shapes (e.g. `symbol`, `createdAt`, /api/status, /api/refresh).
 * Normalisation of those shapes lives in state.js, not here.
 */
'use strict';

export async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

/** Plain-text fetch; returns null instead of throwing on 404/other errors. */
export async function fetchText(path) {
  try {
    const res = await fetch(path);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export const getUniverse = () => api('/api/universe');

export const getHistory = (symbol, start, end) =>
  api(`/api/history?symbol=${encodeURIComponent(symbol)}&start=${start}&end=${end}`);

/**
 * v1: GET /api/quote?symbols=AAPL,MSFT -> { quotes: { AAPL: {...} } }
 * v2 contract: GET /api/quote?symbol=AAPL -> { symbol, price, ... }
 * Accept either; callers read whichever shape comes back.
 */
export async function getQuote(symbol) {
  try {
    const data = await api(`/api/quote?symbol=${encodeURIComponent(symbol)}`);
    if (data && (data.price != null || data.symbol)) return data;
    if (data && data.quotes && data.quotes[symbol]) return { symbol, ...data.quotes[symbol] };
    return data;
  } catch {
    const data = await api(`/api/quote?symbols=${encodeURIComponent(symbol)}`);
    if (data && data.quotes && data.quotes[symbol]) return { symbol, ...data.quotes[symbol] };
    return data;
  }
}

export const postDraw = ({ groups, seed, groupSize }) =>
  api('/api/draw', {
    method: 'POST',
    body: JSON.stringify({ groups, seed, ...(groupSize != null ? { groupSize } : {}) }),
  });

export const getPortfolios = () => api('/api/portfolios');

export const savePortfolio = (payload) =>
  api('/api/portfolios', { method: 'POST', body: JSON.stringify(payload) });

export const renamePortfolio = (id, name) =>
  api(`/api/portfolios/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({ name }),
  });

export const deletePortfolio = (id) =>
  api(`/api/portfolios/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const postBacktest = ({ holdings, start, end }) =>
  api('/api/backtest', {
    method: 'POST',
    body: JSON.stringify({ holdings, start, end }),
  });

/** May 404 on the v1 server (added by the backend refactor); callers handle null. */
export async function getStatus() {
  try { return await api('/api/status'); } catch { return null; }
}

export async function postRefresh() {
  try { return await api('/api/refresh', { method: 'POST', body: JSON.stringify({}) }); }
  catch (e) { throw e; }
}

export const getHealth = () => api('/api/health');
