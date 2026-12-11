/**
 * src/services/backtest.js — Buy-and-hold backtest (logic unchanged from v1).
 *
 * Buys at the adjusted close on the last trading day BEFORE the window start
 * (so the window return is measured from that close), holds without
 * rebalancing, and compares against QQQ (Nasdaq-100) and DIA (Dow Jones)
 * over the same window. Adjusted closes include dividends. Sharpe uses a
 * risk-free rate of 0. No fees, slippage, or tax.
 *
 * Key functions:
 *   - statsFromValues(values) -> { totalReturn, annualizedReturn, maxDrawdown,
 *     volatility, sharpe, tradingDays } (values normalized to 100 at buy)
 *   - buildSeries(symbol, start, end) -> { buyDate, buyPrice, bars } | { error }
 *   - runBacktest({ holdings, start, end }) -> full backtest result object
 *     (same response shape as v1's POST /api/backtest).
 */
'use strict';

const { mapLimit, isValidTicker, parseDate, fmtDate, addDays } = require('../utils');
const { fetchHistory } = require('../data/yahoo');

function statsFromValues(values) {
  // values: [{date, value}] normalized to 100 at buy date
  if (values.length < 2) return null;
  const first = values[0].value;
  const last = values[values.length - 1].value;
  const totalReturn = last / first - 1;
  const rets = [];
  for (let i = 1; i < values.length; i++) rets.push(values[i].value / values[i - 1].value - 1);
  const tradingDays = rets.length;
  const annualizedReturn = Math.pow(1 + totalReturn, 252 / Math.max(tradingDays, 1)) - 1;
  let peak = -Infinity;
  let maxDD = 0;
  for (const v of values) {
    if (v.value > peak) peak = v.value;
    const dd = v.value / peak - 1;
    if (dd < maxDD) maxDD = dd;
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(rets.length - 1, 1);
  const volatility = Math.sqrt(variance) * Math.sqrt(252);
  const sharpe = volatility > 0 ? annualizedReturn / volatility : 0; // risk-free rate = 0
  return { totalReturn, annualizedReturn, maxDrawdown: maxDD, volatility, sharpe, tradingDays };
}

async function buildSeries(symbol, start, end) {
  const fetchStart = fmtDate(addDays(parseDate(start), -14));
  const bars = await fetchHistory(symbol, fetchStart, end);
  const buyIdx = (() => {
    let idx = -1;
    for (let i = 0; i < bars.length; i++) {
      if (bars[i].date < start) idx = i;
      else break;
    }
    return idx;
  })();
  if (buyIdx < 0) return { error: `no price data before ${start}` };
  const buyPrice = bars[buyIdx].adjClose;
  const windowBars = bars.filter((b) => b.date >= start && b.date <= end);
  if (!windowBars.length) return { error: 'no price data in window' };
  return { buyDate: bars[buyIdx].date, buyPrice, bars: windowBars };
}

async function runBacktest({ holdings, start, end }) {
  const clean = holdings.filter((h) => isValidTicker(h.ticker) && typeof h.weight === 'number' && h.weight > 0)
    .map((h) => ({ ticker: h.ticker.toUpperCase(), weight: h.weight }));
  const wSum = clean.reduce((a, h) => a + h.weight, 0);
  clean.forEach((h) => { h.weight /= wSum; });

  const symbols = [...new Set(clean.map((h) => h.ticker))];
  const series = await mapLimit(symbols, 5, async (sym) => {
    try { return { sym, ...(await buildSeries(sym, start, end)) }; }
    catch (e) { return { sym, error: e.message }; }
  });
  const bySym = new Map(series.map((s) => [s.sym, s]));
  const warnings = [];
  const usable = [];
  for (const h of clean) {
    const s = bySym.get(h.ticker);
    if (!s || s.error) { warnings.push(`${h.ticker}: ${s && s.error ? s.error : 'no data'} — excluded`); continue; }
    usable.push({ ...h, buyDate: s.buyDate, buyPrice: s.buyPrice, bars: s.bars });
  }
  if (!usable.length) {
    const err = new Error('no usable holdings with price data');
    err.warnings = warnings;
    err.status = 502;
    throw err;
  }
  const uwSum = usable.reduce((a, h) => a + h.weight, 0);
  usable.forEach((h) => { h.weight /= uwSum; });

  // Union of window dates; align on trading days, carrying the last known
  // price forward for any holding missing a given date.
  const allDates = new Set();
  usable.forEach((h) => h.bars.forEach((b) => allDates.add(b.date)));
  const dates = [...allDates].sort();
  const priceAt = (h, date) => {
    let p = null;
    for (const b of h.bars) { if (b.date <= date) p = b.adjClose; else break; }
    return p;
  };
  const buyPrices = new Map(usable.map((h) => [h.ticker, h.buyPrice]));
  const curve = dates.map((date) => {
    let v = 0;
    for (const h of usable) {
      const p = priceAt(h, date);
      if (p == null) return null;
      v += (h.weight / buyPrices.get(h.ticker)) * p;
    }
    return { date, value: v * 100 };
  }).filter(Boolean);
  const buyDateOut = [...new Set(usable.map((h) => h.buyDate))].sort()[0];
  // Prepend buy point (value 100 at buy date).
  const fullCurve = [{ date: buyDateOut, value: 100 }, ...curve.filter((c) => c.date !== buyDateOut)];
  const stats = statsFromValues(fullCurve);

  // Contributions (buy-and-hold: weight * (p_end / p_buy - 1)).
  const contributions = usable.map((h) => {
    const lastBar = h.bars[h.bars.length - 1];
    const stockReturn = lastBar.adjClose / h.buyPrice - 1;
    return { ticker: h.ticker, weight: h.weight, stockReturn, contribution: h.weight * stockReturn };
  }).sort((a, b) => b.contribution - a.contribution);

  // Benchmarks QQQ (Nasdaq-100) and DIA (Dow Jones).
  const benchmarks = {};
  for (const [key, sym] of [['QQQ', 'QQQ'], ['DIA', 'DIA']]) {
    try {
      const s = await buildSeries(sym, start, end);
      if (s.error) { benchmarks[key] = { error: s.error }; continue; }
      const bCurve = [{ date: s.buyDate, value: 100 },
        ...s.bars.map((b) => ({ date: b.date, value: (b.adjClose / s.buyPrice) * 100 }))];
      benchmarks[key] = { symbol: sym, buyDate: s.buyDate, curve: bCurve, stats: statsFromValues(bCurve) };
    } catch (e) {
      benchmarks[key] = { error: e.message };
    }
  }

  return {
    start,
    end,
    buyDate: buyDateOut,
    portfolio: { curve: fullCurve, stats, holdings: usable.length },
    benchmarks,
    contributions,
    warnings,
    note: 'Buy-and-hold from the close before the start date; adjusted closes (dividends included); Sharpe uses risk-free rate 0.',
  };
}

module.exports = { statsFromValues, buildSeries, runBacktest };
