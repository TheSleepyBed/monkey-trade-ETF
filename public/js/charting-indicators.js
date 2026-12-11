'use strict';
/**
 * Monkey Dart ETF — charting indicator math (module 4 helper).
 *
 * Pure functions only: no DOM, no network, no Lightweight Charts dependency.
 * Every function takes plain arrays and returns arrays of the same length
 * (null where the indicator has not warmed up yet), so callers can zip
 * results against the bar dates by index.
 *
 * Conventions (matching v1 public/app.js where it already existed):
 *  - SMA/EMA seed the first EMA value with the SMA of the first `period`
 *    closes (Wilder-style seeding used by v1).
 *  - RSI uses Wilder smoothing (average gain/loss over `period`, then
 *    smoothed recursively). Returns 100 when average loss is 0.
 *  - MACD signal line is seeded with the SMA of the first `signal` MACD
 *    values, then EMA-smoothed (v1 behaviour).
 *  - ATR uses Wilder smoothing (first value = SMA of first `period` true
 *    ranges, then smoothed).
 *  - Stochastic %K = 100 * (close - lowest low) / (highest high - lowest low)
 *    over `period`; %D = SMA(%K, smoothK); slow %D = SMA(%D, smoothD).
 *    %K is null when highest high == lowest low (flat range).
 *
 * @module charting-indicators
 */

/** Simple moving average. null for i < period - 1. */
export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  if (!Number.isFinite(period) || period < 1) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null || !Number.isFinite(v)) { sum = 0; continue; }
    sum += v;
    if (i >= period) sum -= values[i - period] ?? 0;
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** Exponential moving average, seeded with the SMA of the first `period` values. */
export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (!Number.isFinite(period) || period < 1) return out;
  const k = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null || !Number.isFinite(v)) continue;
    if (i < period - 1) continue;
    if (prev === null) {
      let s = 0;
      for (let j = 0; j < period; j++) s += values[i - j];
      prev = s / period;
    } else {
      prev = v * k + prev * (1 - k);
    }
    out[i] = prev;
  }
  return out;
}

/** RSI (Wilder), default period 14. */
export function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (!Number.isFinite(period) || period < 1) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    const g = Math.max(ch, 0), l = Math.max(-ch, 0);
    if (i <= period) {
      gain += g; loss += l;
      if (i === period) {
        gain /= period; loss /= period;
        out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      }
    } else {
      gain = (gain * (period - 1) + g) / period;
      loss = (loss * (period - 1) + l) / period;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
  }
  return out;
}

/** MACD: { line, signal, hist }. */
export function macd(closes, fast = 12, slow = 26, signal = 9) {
  const ef = ema(closes, fast), es = ema(closes, slow);
  const line = ef.map((v, i) => (v == null || es[i] == null ? null : v - es[i]));
  const sig = new Array(closes.length).fill(null);
  const k = 2 / (signal + 1);
  let prev = null, started = false;
  for (let i = 0; i < closes.length; i++) {
    if (line[i] == null) continue;
    if (!started) {
      const win = [];
      for (let j = i; j >= 0 && win.length < signal; j--) if (line[j] != null) win.unshift(line[j]);
      if (win.length === signal) { prev = win.reduce((a, b) => a + b, 0) / signal; sig[i] = prev; started = true; }
    } else { prev = line[i] * k + prev * (1 - k); sig[i] = prev; }
  }
  const hist = line.map((v, i) => (v == null || sig[i] == null ? null : v - sig[i]));
  return { line, signal: sig, hist };
}

/** Bollinger Bands: { mid, up, lo } (population std-dev, like v1). */
export function bollinger(closes, period = 20, mult = 2) {
  const mid = sma(closes, period);
  const up = new Array(closes.length).fill(null), lo = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const m = mid[i];
    if (m == null) continue;
    const slice = closes.slice(i - period + 1, i + 1);
    const sd = Math.sqrt(slice.reduce((a, v) => a + (v - m) ** 2, 0) / period);
    up[i] = m + mult * sd;
    lo[i] = m - mult * sd;
  }
  return { mid, up, lo };
}

/** True range of one bar given the previous close. */
export function trueRange(bar, prevClose) {
  if (prevClose == null) return bar.high - bar.low;
  return Math.max(bar.high - bar.low, Math.abs(bar.high - prevClose), Math.abs(bar.low - prevClose));
}

/** ATR (Wilder smoothing), default period 14. Bars: [{high, low, close}]. */
export function atr(bars, period = 14) {
  const out = new Array(bars.length).fill(null);
  if (!Number.isFinite(period) || period < 1 || !bars.length) return out;
  const trs = bars.map((b, i) => trueRange(b, i > 0 ? bars[i - 1].close : null));
  let prev = null;
  for (let i = 0; i < trs.length; i++) {
    if (i < period - 1) continue;
    if (prev === null) {
      prev = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
    } else {
      prev = (prev * (period - 1) + trs[i]) / period;
    }
    out[i] = prev;
  }
  return out;
}

/**
 * Stochastic oscillator (14, 3, 3 defaults).
 * Returns { k, d, slowD } where k is the fast %K, d = SMA(k, smoothK),
 * slowD = SMA(d, smoothD).
 */
export function stochastic(bars, period = 14, smoothK = 3, smoothD = 3) {
  const n = bars.length;
  const k = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    const slice = bars.slice(i - period + 1, i + 1);
    const hi = Math.max(...slice.map(b => b.high));
    const lo = Math.min(...slice.map(b => b.low));
    k[i] = hi === lo ? null : 100 * (bars[i].close - lo) / (hi - lo);
  }
  // SMA over %K that tolerates the leading nulls: only average non-null values
  // once a full smoothK window of non-null %K exists.
  const smaSkipNull = (vals, p) => {
    const out = new Array(vals.length).fill(null);
    for (let i = 0; i < vals.length; i++) {
      if (i < p - 1) continue;
      const win = vals.slice(i - p + 1, i + 1);
      if (win.some(v => v == null)) continue;
      out[i] = win.reduce((a, b) => a + b, 0) / p;
    }
    return out;
  };
  const d = smaSkipNull(k, smoothK);
  const slowD = smaSkipNull(d, smoothD);
  return { k, d, slowD };
}

/**
 * Aggregate daily bars into weekly (Monday-start) or monthly bars.
 * Weekly bar date = the Monday of that week (YYYY-MM-DD); monthly bar
 * date = the 1st of the month. open = first day's open, close = last day's
 * close, high = max high, low = min low, volume = summed volume.
 * Input bars must be sorted ascending by date. Returns new array (daily
 * input is returned as a shallow copy when timeframe === 'daily').
 */
export function aggregateBars(bars, timeframe) {
  if (timeframe === 'daily' || !Array.isArray(bars)) return bars.slice();
  const keyFor = (dateStr) => {
    if (timeframe === 'monthly') return dateStr.slice(0, 7) + '-01';
    // weekly: Monday of the ISO week containing dateStr (UTC)
    const d = new Date(dateStr + 'T00:00:00Z');
    const dow = d.getUTCDay(); // 0 Sun … 6 Sat
    const shift = (dow + 6) % 7; // days since Monday
    d.setUTCDate(d.getUTCDate() - shift);
    return d.toISOString().slice(0, 10);
  };
  const groups = new Map();
  for (const b of bars) {
    const key = keyFor(b.date);
    const g = groups.get(key);
    if (!g) {
      groups.set(key, {
        date: key, open: b.open, high: b.high, low: b.low,
        close: b.close, volume: b.volume || 0,
        adjClose: b.adjClose != null ? b.adjClose : b.close,
      });
    } else {
      g.high = Math.max(g.high, b.high);
      g.low = Math.min(g.low, b.low);
      g.close = b.close;
      g.volume = (g.volume || 0) + (b.volume || 0);
      g.adjClose = b.adjClose != null ? b.adjClose : b.close;
    }
  }
  return [...groups.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Convert parallel date/value arrays to Lightweight Charts line data, skipping nulls. */
export function toLineData(dates, vals, decimals = 4) {
  const out = [];
  for (let i = 0; i < dates.length; i++) {
    if (vals[i] == null || !Number.isFinite(vals[i])) continue;
    out.push({ time: dates[i], value: +vals[i].toFixed(decimals) });
  }
  return out;
}
