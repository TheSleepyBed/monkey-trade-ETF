/**
 * indicators.js — technical indicators, computed locally in plain JS.
 *
 * Formulas (all over closing prices unless noted):
 *   SMA(n)       — simple moving average: mean of the last n closes.
 *   EMA(n)       — exponential moving average, k = 2/(n+1), seeded with the
 *                  SMA of the first n values.
 *   RSI(n=14)    — Wilder's RSI: 100 - 100/(1 + avgGain/avgLoss), smoothed
 *                  with Wilder's (n-1)/n recursion after the first window.
 *   MACD(12,26,9) — MACD line = EMA(12) - EMA(26); signal = EMA(9) of the
 *                  MACD line; histogram = line - signal.
 *   Bollinger(20,2) — mid = SMA(20); upper/lower = mid ± 2 * stddev(20).
 *   toLine(dates, values) — convert a value array to Lightweight Charts
 *                  line points, dropping nulls.
 */
'use strict';

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) continue;
    if (prev === null) {
      let s = 0;
      for (let j = 0; j < period; j++) s += values[i - j];
      prev = s / period;
    } else prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    const g = Math.max(ch, 0), l = Math.max(-ch, 0);
    if (i <= period) {
      gain += g; loss += l;
      if (i === period) { gain /= period; loss /= period; out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss); }
    } else {
      gain = (gain * (period - 1) + g) / period;
      loss = (loss * (period - 1) + l) / period;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
  }
  return out;
}

export function macd(closes, fast = 12, slow = 26, signal = 9) {
  const ef = ema(closes, fast), es = ema(closes, slow);
  const line = ef.map((v, i) => (v == null || es[i] == null ? null : v - es[i]));
  const sig2 = new Array(closes.length).fill(null);
  const k = 2 / (signal + 1);
  let prev = null, started = false;
  for (let i = 0; i < closes.length; i++) {
    if (line[i] == null) continue;
    if (!started) {
      const win = [];
      for (let j = i; j >= 0 && win.length < signal; j--) if (line[j] != null) win.unshift(line[j]);
      if (win.length === signal) { prev = win.reduce((a, b) => a + b, 0) / signal; sig2[i] = prev; started = true; }
    } else { prev = line[i] * k + prev * (1 - k); sig2[i] = prev; }
  }
  const hist = line.map((v, i) => (v == null || sig2[i] == null ? null : v - sig2[i]));
  return { line, signal: sig2, hist };
}

export function bollinger(closes, period = 20, mult = 2) {
  const mid = sma(closes, period);
  const up = new Array(closes.length).fill(null), lo = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const slice = closes.slice(i - period + 1, i + 1);
    const m = mid[i];
    const sd = Math.sqrt(slice.reduce((a, v) => a + (v - m) ** 2, 0) / period);
    up[i] = m + mult * sd; lo[i] = m - mult * sd;
  }
  return { mid, up, lo };
}

export const toLine = (dates, vals) =>
  dates.map((d, i) => (vals[i] == null ? null : { time: d, value: +vals[i].toFixed(4) })).filter(Boolean);
