/**
 * utils.js — formatting, dates, and small math / DOM helpers.
 *
 * Key functions:
 *   fmtPct / fmtNum / fmtMoney / fmtDateStr — display formatting
 *   cls(v)            — 'pos' / 'neg' / '' CSS class for a signed number
 *   todayStr / shiftDays / addDays — YYYY-MM-DD date arithmetic (UTC)
 *   presetRange(preset) — {start, end} for 1M/3M/6M/1Y/YTD/2026-H2
 *   esc(s)            — HTML-escape a string before injecting into innerHTML
 *   el(html)          — create an element from an HTML string
 */
'use strict';

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export const fmtPct = (x, d = 2) =>
  (x == null || Number.isNaN(x) ? '—' : (x * 100).toFixed(d) + '%');
export const fmtNum = (x, d = 2) =>
  (x == null || Number.isNaN(x) ? '—' : Number(x).toLocaleString('en-US', { maximumFractionDigits: d }));
export const fmtMoney = (x) =>
  (x == null ? '—'
    : x >= 1e12 ? '$' + (x / 1e12).toFixed(2) + 'T'
    : x >= 1e9 ? '$' + (x / 1e9).toFixed(2) + 'B'
    : x >= 1e6 ? '$' + (x / 1e6).toFixed(0) + 'M'
    : '$' + fmtNum(x, 0));
export const cls = (v) => (v == null ? '' : v >= 0 ? 'pos' : 'neg');

export const todayStr = () => new Date().toISOString().slice(0, 10);
export function shiftDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** Extract the YYYY-MM-DD date part of an ISO timestamp or date string. */
export const datePart = (s) => (typeof s === 'string' ? s.slice(0, 10) : null);

/**
 * Date presets used by the backtest lab.
 * '2026-H2' is the original experiment window (2026-07-01 → 2026-12-10).
 */
export function presetRange(preset) {
  const end = todayStr();
  switch (preset) {
    case '1M': return { start: shiftDays(end, -30), end };
    case '3M': return { start: shiftDays(end, -92), end };
    case '6M': return { start: shiftDays(end, -183), end };
    case '1Y': return { start: shiftDays(end, -365), end };
    case 'YTD': return { start: end.slice(0, 4) + '-01-01', end };
    case '2026-H2': case 'H2': return { start: '2026-07-01', end: '2026-12-10' };
    default: return { start: shiftDays(end, -183), end };
  }
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
