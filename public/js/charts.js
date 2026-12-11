/**
 * charts.js — Lightweight Charts wrapper.
 * Source: tradingview/lightweight-charts (CDN standalone build, loaded in
 * index.html). Handles both the v5 API (chart.addSeries(Series, opts))
 * and the v4 API (chart.addCandlestickSeries(opts) etc.).
 *
 * Key functions:
 *   chartsAvailable() — true when the CDN script loaded.
 *   makeChart(el, opts) — create a dark-glass chart with auto-resize.
 *   addSeries(chart, kind, options) — 'Candlestick' | 'Line' | 'Histogram' | 'Area'
 *   drawEquityChart(el, curves) — portfolio vs QQQ vs DIA line chart.
 *   drawSparkline(canvas, points) — tiny canvas sparkline (used on portfolio
 *     cards, where many Lightweight Charts instances would be too heavy).
 */
'use strict';

export function chartsAvailable() {
  return typeof window !== 'undefined' && !!window.LightweightCharts;
}

export function makeChart(el, opts = {}) {
  if (!chartsAvailable()) return null;
  const chart = window.LightweightCharts.createChart(el, {
    layout: {
      background: { type: 'solid', color: 'transparent' },
      textColor: 'rgba(235,238,255,.75)',
      fontFamily: "-apple-system, 'SF Pro Display', 'PingFang SC', sans-serif",
      fontSize: 12,
    },
    grid: { vertLines: { color: 'rgba(255,255,255,.06)' }, horzLines: { color: 'rgba(255,255,255,.06)' } },
    timeScale: { borderColor: 'rgba(255,255,255,.14)', timeVisible: false },
    rightPriceScale: { borderColor: 'rgba(255,255,255,.14)' },
    crosshair: { mode: window.LightweightCharts.CrosshairMode.Normal },
    ...opts,
  });
  const ro = new ResizeObserver(() => {
    try { chart.applyOptions({ width: el.clientWidth, height: el.clientHeight }); } catch { /* ignore */ }
  });
  ro.observe(el);
  chart._resizeObserver = ro;
  return chart;
}

export function addSeries(chart, kind, options) {
  if (typeof chart.addSeries === 'function') {
    const map = {
      Candlestick: window.LightweightCharts.CandlestickSeries,
      Line: window.LightweightCharts.LineSeries,
      Histogram: window.LightweightCharts.HistogramSeries,
      Area: window.LightweightCharts.AreaSeries,
    };
    return chart.addSeries(map[kind], options);
  }
  const legacy = {
    Candlestick: 'addCandlestickSeries', Line: 'addLineSeries',
    Histogram: 'addHistogramSeries', Area: 'addAreaSeries',
  };
  return chart[legacy[kind]](options);
}

export function destroyChart(chart) {
  if (!chart) return;
  try { chart._resizeObserver && chart._resizeObserver.disconnect(); } catch { /* ignore */ }
  try { chart.remove(); } catch { /* ignore */ }
}

/** Equity curves (buy date = 100). curves: { portfolio, QQQ, DIA } each [{date, value}]. */
export function drawEquityChart(el, { portfolio, QQQ, DIA }) {
  if (!chartsAvailable()) {
    el.textContent = '图表库（Lightweight Charts）未能从 CDN 加载，请检查网络后刷新。';
    return null;
  }
  const chart = makeChart(el, { height: el.clientHeight || 380 });
  if (!chart) return null;
  const line = (data, color, title) => {
    if (!data || !data.length) return;
    const s = addSeries(chart, 'Line', {
      color, lineWidth: 2, title,
      priceFormat: { type: 'custom', formatter: (v) => v.toFixed(1) },
    });
    s.setData(data.map((p) => ({ time: p.date, value: +p.value.toFixed(2) })));
  };
  line(portfolio, '#38bdf8', '组合');
  line(QQQ, '#c084fc', 'QQQ');
  line(DIA, '#fbbf24', 'DIA');
  chart.timeScale().fitContent();
  return chart;
}

/** Tiny canvas sparkline: points are numbers (or {value}); up = green, down = red. */
export function drawSparkline(canvas, points) {
  if (!canvas || !points || points.length < 2) return;
  const values = points.map((p) => (typeof p === 'number' ? p : p.value));
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  const min = Math.min(...values), max = Math.max(...values);
  const span = (max - min) || 1;
  const up = values[values.length - 1] >= values[0];
  const color = up ? '#34d399' : '#fb7185';
  ctx.beginPath();
  values.forEach((v, i) => {
    const x = (i / (values.length - 1)) * (w - 4) + 2;
    const y = h - 4 - ((v - min) / span) * (h - 8);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.lineJoin = 'round'; ctx.stroke();
  // last-point dot
  const lx = w - 2, ly = h - 4 - ((values[values.length - 1] - min) / span) * (h - 8);
  ctx.beginPath(); ctx.arc(lx, ly, 3, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
}
