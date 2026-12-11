'use strict';
/**
 * Monkey Dart ETF — Charting page (module 4).
 *
 * TradingView-style professional charting for a single symbol, rendered
 * into the element the shell hands to mountCharting(el, ctx).
 *
 * Features:
 *  - Candlestick (default) / line chart + volume histogram, via
 *    TradingView Lightweight Charts loaded by the shell
 *    // Source: tradingview/lightweight-charts
 *  - Symbol search with autocomplete over the Nasdaq-500 universe
 *    (GET /api/universe) plus QQQ and DIA; default AAPL (or the first
 *    holding of the selected portfolio when ctx provides one).
 *  - Timeframes Daily / Weekly / Monthly (daily bars aggregated
 *    client-side) and range presets 6M / 1Y / 2Y / 5Y.
 *  - Client-side indicators (see ./charting-indicators.js):
 *    MA / EMA overlays, Bollinger Bands, RSI, MACD, ATR, Stochastic.
 *  - Crosshair legend with OHLC, change % and indicator values.
 *  - Reset-zoom, responsive resize via ResizeObserver, Liquid Glass
 *    styling reusing the app CSS variables (injected <style> so the
 *    shell needs no changes).
 *
 * Integration contract:
 *  - The shell dynamically imports this module and calls
 *    mountCharting(el, ctx). ctx may provide { api, state, charts }.
 *    ctx.api.history(symbol, start, end) is used when present, otherwise
 *    this module fetches /api/history directly. Same for
 *    ctx.api.universe(). Nothing else is assumed beyond
 *    window.LightweightCharts and the /api/* endpoints.
 *  - unmountCharting() removes every chart, listener, observer and the
 *    injected style element.
 *
 * Key functions:
 *  - mountCharting(el, ctx) / unmountCharting()
 *  - loadSymbol(symbol) — fetch daily bars, then renderCurrent()
 *  - renderCurrent() — aggregate to the active timeframe, compute
 *    indicators, push data into all series
 *  - updateLegend(barIndex) — crosshair / last-bar legend
 *  - syncTimeScales(sourceChart) — keep all panes aligned
 */

import {
  sma, ema, rsi, macd, bollinger, atr, stochastic,
  aggregateBars, toLineData,
} from '../charting-indicators.js';

/* ------------------------------------------------------------------ */
/* constants                                                           */
/* ------------------------------------------------------------------ */

const UP = '#26a69a';
const DOWN = '#ef5350';
const COLORS = {
  ma20: '#fbbf24', ma60: '#c084fc',
  ema12: '#38bdf8', ema26: '#f472b6',
  bb: 'rgba(125,211,252,.7)',
  rsi: '#38bdf8',
  macdLine: '#38bdf8', macdSignal: '#fbbf24',
  stochK: '#38bdf8', stochD: '#fbbf24',
  atr: '#a78bfa',
  volumeUp: 'rgba(38,166,154,.55)', volumeDown: 'rgba(239,83,80,.55)',
};

const RANGE_DAYS = { '6M': 183, '1Y': 365, '2Y': 730, '5Y': 1826 };
const WARMUP_DAYS = 120; // extra bars fetched so MA60/BB/RSI are warmed up
const EXTRA_SYMBOLS = [
  { ticker: 'QQQ', company: 'Invesco QQQ Trust · 纳斯达克100 ETF' },
  { ticker: 'DIA', company: 'SPDR Dow Jones Industrial Average ETF · 道琼斯 ETF' },
];

const STYLE_ID = 'mdc-charting-style';
const CSS = `
.mdc { box-sizing: border-box; max-width: 100%; overflow-x: hidden; width: 100%; font-variant-numeric: tabular-nums; }
.mdc *, .mdc *::before, .mdc *::after { box-sizing: border-box; }
.mdc-head { padding: 16px 18px; margin-bottom: 12px; }
.mdc-title-row { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.mdc-title { margin: 0; font-size: 19px; }
.mdc-range { color: var(--muted); font-size: 13px; }
.mdc-controls { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 12px; }
.mdc-search { position: relative; flex: 1 1 220px; min-width: 0; max-width: 340px; }
.mdc-search input { width: 100%; min-width: 0; text-transform: uppercase; }
.mdc-drop { position: absolute; z-index: 20; top: calc(100% + 6px); left: 0; right: 0; margin: 0; padding: 6px;
  list-style: none; max-height: 260px; overflow-y: auto; border-radius: 14px;
  background: rgba(20,22,44,.97); border: 1px solid var(--stroke);
  box-shadow: 0 18px 50px rgba(0,0,0,.55); -webkit-backdrop-filter: blur(22px); backdrop-filter: blur(22px); }
.mdc-drop li { padding: 8px 10px; border-radius: 9px; cursor: pointer; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mdc-drop li b { margin-right: 8px; }
.mdc-drop li span { color: var(--muted); font-size: 12.5px; }
.mdc-drop li.active, .mdc-drop li:hover { background: rgba(125,211,252,.18); }
.mdc-seg { display: flex; gap: 6px; flex-wrap: wrap; }
.mdc-seg button { padding: 8px 13px; border-radius: 999px; border: 1px solid var(--stroke-soft);
  background: rgba(255,255,255,.06); color: var(--text); font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.mdc-seg button.active { background: linear-gradient(135deg, #38bdf8, #818cf8); border: none; color: #fff; }
.mdc-legend { margin-top: 12px; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.045);
  border: 1px solid var(--stroke-soft); font-size: 13px; line-height: 1.7; min-height: 42px; word-break: break-word; }
.mdc-legend b { font-size: 14px; }
.mdc-legend .pos { color: var(--green); font-weight: 700; }
.mdc-legend .neg { color: var(--red); font-weight: 700; }
.mdc-legend .lg { color: var(--muted); margin-right: 10px; white-space: nowrap; }
.mdc-legend .lg i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 4px; }
.mdc-panel { margin-top: 12px; padding: 12px 14px; border-radius: 14px; background: rgba(255,255,255,.045); border: 1px solid var(--stroke-soft);
  display: flex; flex-wrap: wrap; gap: 14px 22px; }
.mdc-panel label { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.mdc-panel input[type="number"] { width: 58px; min-width: 0; padding: 5px 7px; font-size: 13px; border-radius: 8px; }
.mdc-panel input[type="checkbox"] { accent-color: #38bdf8; width: 15px; height: 15px; cursor: pointer; }
.mdc-panel .ind-group { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mdc-status { min-height: 20px; font-size: 14px; color: var(--accent); margin: 2px 2px 10px; }
.mdc-status.err { color: var(--red); }
.mdc-pane { padding: 12px 14px; margin-bottom: 12px; }
.mdc-pane-title { font-size: 13.5px; color: var(--muted); font-weight: 600; margin-bottom: 8px; display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.mdc-pane-title .val { color: var(--text); font-weight: 700; }
.mdc-chart { width: 100%; max-width: 100%; border-radius: 12px; overflow: hidden; border: 1px solid var(--stroke-soft); background: rgba(0,0,0,.25); }
.mdc-main { height: 420px; }
.mdc-sub { height: 130px; }
.mdc-empty { padding: 34px 18px; text-align: center; color: var(--muted); font-size: 14px; line-height: 1.7; }
.mdc-foot { color: var(--dim); font-size: 12.5px; line-height: 1.7; text-align: center; margin: 4px 0 2px; }
@media (max-width: 640px) {
  .mdc-main { height: 340px; }
  .mdc-sub { height: 110px; }
  .mdc-head { padding: 14px; }
  .mdc-search { max-width: none; }
}
`;

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

const todayStr = () => new Date().toISOString().slice(0, 10);
const shiftDays = (dateStr, days) => {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const clampNum = (v, fallback, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};
const fmt2 = (x) => (x == null || !Number.isFinite(x) ? '—' : Number(x).toFixed(2));
const fmtPct = (x) => (x == null || !Number.isFinite(x) ? '—' : (x * 100 >= 0 ? '+' : '') + (x * 100).toFixed(2) + '%');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Lightweight Charts compat (v5 addSeries / v4 addXxxSeries), as in v1 app.js */
function makeChart(el, opts = {}) {
  const LWC = window.LightweightCharts;
  const chart = LWC.createChart(el, {
    layout: {
      background: { type: 'solid', color: 'transparent' },
      textColor: 'rgba(235,238,255,.75)',
      fontFamily: "-apple-system, 'SF Pro Display', 'PingFang SC', sans-serif",
      fontSize: 12,
    },
    grid: { vertLines: { color: 'rgba(255,255,255,.06)' }, horzLines: { color: 'rgba(255,255,255,.06)' } },
    timeScale: { borderColor: 'rgba(255,255,255,.14)', timeVisible: false },
    rightPriceScale: { borderColor: 'rgba(255,255,255,.14)' },
    crosshair: { mode: LWC.CrosshairMode.Normal },
    width: el.clientWidth || 600,
    height: el.clientHeight || 300,
    ...opts,
  });
  return chart;
}
function addSeries(chart, kind, options) {
  const LWC = window.LightweightCharts;
  if (typeof chart.addSeries === 'function') {
    const map = {
      Candlestick: LWC.CandlestickSeries, Line: LWC.LineSeries,
      Histogram: LWC.HistogramSeries, Area: LWC.AreaSeries,
    };
    return chart.addSeries(map[kind], options);
  }
  const legacy = {
    Candlestick: 'addCandlestickSeries', Line: 'addLineSeries',
    Histogram: 'addHistogramSeries', Area: 'addAreaSeries',
  };
  return chart[legacy[kind]](options);
}

async function fetchJson(path) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

function defaultSymbol(ctx) {
  const cands = [
    ctx && ctx.symbol, ctx && ctx.selectedSymbol,
    ctx && ctx.state && ctx.state.selectedSymbol,
    ctx && ctx.state && ctx.state.selected && ctx.state.selected.holdings && ctx.state.selected.holdings[0] && ctx.state.selected.holdings[0].ticker,
    ctx && ctx.state && ctx.state.selectedPortfolio && ctx.state.selectedPortfolio.holdings && ctx.state.selectedPortfolio.holdings[0] && ctx.state.selectedPortfolio.holdings[0].ticker,
    ctx && ctx.state && ctx.state.portfolio && ctx.state.portfolio.holdings && ctx.state.portfolio.holdings[0] && ctx.state.portfolio.holdings[0].ticker,
    ctx && ctx.selectedPortfolio && ctx.selectedPortfolio.holdings && ctx.selectedPortfolio.holdings[0] && ctx.selectedPortfolio.holdings[0].ticker,
    ctx && ctx.portfolio && ctx.portfolio.holdings && ctx.portfolio.holdings[0] && ctx.portfolio.holdings[0].ticker,
  ];
  for (const c of cands) {
    if (typeof c === 'string' && /^[A-Z0-9.\-^]{1,12}$/i.test(c.trim())) return c.trim().toUpperCase();
  }
  return 'AAPL';
}

/* ------------------------------------------------------------------ */
/* module state (one mounted instance at a time)                       */
/* ------------------------------------------------------------------ */

let S = null; // set by mountCharting, cleared by unmountCharting

function defaultIndicators() {
  return {
    ma20: { on: true, period: 20 },
    ma60: { on: true, period: 60 },
    ema12: { on: false, period: 12 },
    ema26: { on: false, period: 26 },
    bb: { on: true, period: 20, mult: 2 },
    rsi: { on: true, period: 14 },
    macd: { on: true, fast: 12, slow: 26, signal: 9 },
    atr: { on: true, period: 14 },
    stoch: { on: true, period: 14, smoothK: 3, smoothD: 3 },
  };
}

/* ------------------------------------------------------------------ */
/* mount / unmount                                                     */
/* ------------------------------------------------------------------ */

export function mountCharting(el, ctx = {}) {
  if (!el) throw new Error('mountCharting: no container element');
  if (S) unmountCharting();
  if (!window.LightweightCharts) {
    el.innerHTML = '<div class="mdc"><div class="mdc-empty">图表库（TradingView Lightweight Charts）未能加载，请检查网络后刷新页面。</div></div>';
    return;
  }

  // Injected <style> so the shell needs no changes (choice documented in
  // the header comment: self-contained module, no index.html edits).
  if (!document.getElementById(STYLE_ID)) {
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  // AbortController from the container's own realm, so the signal is
  // accepted by that document's addEventListener (matters in embedded /
  // jsdom-like DOMs; in a normal browser this is just window.AbortController).
  const AC = (el.ownerDocument && el.ownerDocument.defaultView && el.ownerDocument.defaultView.AbortController) || AbortController;
  S = {
    el, ctx,
    symbol: defaultSymbol(ctx),
    timeframe: 'daily',
    rangeKey: '1Y',
    chartType: 'candle',
    ind: defaultIndicators(),
    universe: [...EXTRA_SYMBOLS],
    dailyBars: [],
    bars: [],       // timeframe-aggregated bars currently displayed
    computed: null, // indicator arrays aligned with `bars`
    charts: {}, series: {},
    ro: null, abort: new AC(),
    loading: false, loadSeq: 0,
    syncing: false,
    refs: {},
  };

  el.innerHTML = `
  <div class="mdc">
    <div class="glass mdc-head">
      <div class="mdc-title-row">
        <h2 class="mdc-title">📈 专业图表</h2>
        <span class="mdc-range" data-ref="range"></span>
      </div>
      <div class="mdc-controls">
        <div class="mdc-search">
          <input data-ref="search" type="text" placeholder="搜索代码 / 公司，如 AAPL…" autocomplete="off" spellcheck="false" aria-label="搜索股票代码">
          <ul class="mdc-drop" data-ref="drop" hidden></ul>
        </div>
        <div class="mdc-seg" data-ref="tf">
          <button type="button" data-tf="daily" class="active">日线</button>
          <button type="button" data-tf="weekly">周线</button>
          <button type="button" data-tf="monthly">月线</button>
        </div>
        <div class="mdc-seg" data-ref="rangeSeg">
          <button type="button" data-range="6M">6月</button>
          <button type="button" data-range="1Y" class="active">1年</button>
          <button type="button" data-range="2Y">2年</button>
          <button type="button" data-range="5Y">5年</button>
        </div>
        <div class="mdc-seg" data-ref="ctype">
          <button type="button" data-ct="candle" class="active">K线</button>
          <button type="button" data-ct="line">折线</button>
        </div>
        <button type="button" class="btn small" data-ref="reset">⟲ 重置缩放</button>
        <button type="button" class="btn small" data-ref="indToggle" aria-expanded="false">指标 ▾</button>
      </div>
      <div class="mdc-legend" data-ref="legend">加载中…</div>
      <div class="mdc-panel" data-ref="panel" hidden>
        <span class="ind-group"><label><input type="checkbox" data-ind="ma20" checked> MA</label><input type="number" data-period="ma20" value="20" min="2" max="250" aria-label="MA 周期"></span>
        <span class="ind-group"><label><input type="checkbox" data-ind="ma60" checked> MA</label><input type="number" data-period="ma60" value="60" min="2" max="250" aria-label="MA 周期"></span>
        <span class="ind-group"><label><input type="checkbox" data-ind="ema12"> EMA</label><input type="number" data-period="ema12" value="12" min="2" max="250" aria-label="EMA 周期"></span>
        <span class="ind-group"><label><input type="checkbox" data-ind="ema26"> EMA</label><input type="number" data-period="ema26" value="26" min="2" max="250" aria-label="EMA 周期"></span>
        <span class="ind-group"><label><input type="checkbox" data-ind="bb" checked> 布林带</label><input type="number" data-period="bb" value="20" min="2" max="250" aria-label="布林带周期"><span class="dim small">σ</span><input type="number" data-mult="bb" value="2" min="0.5" max="4" step="0.5" aria-label="布林带倍数"></span>
        <span class="ind-group"><label><input type="checkbox" data-ind="rsi" checked> RSI</label><input type="number" data-period="rsi" value="14" min="2" max="100" aria-label="RSI 周期"></span>
        <span class="ind-group"><label><input type="checkbox" data-ind="macd" checked> MACD</label><input type="number" data-period="macdFast" value="12" min="2" max="100" aria-label="MACD 快线"><input type="number" data-period="macdSlow" value="26" min="2" max="100" aria-label="MACD 慢线"><input type="number" data-period="macdSignal" value="9" min="2" max="100" aria-label="MACD 信号线"></span>
        <span class="ind-group"><label><input type="checkbox" data-ind="atr" checked> ATR</label><input type="number" data-period="atr" value="14" min="2" max="100" aria-label="ATR 周期"></span>
        <span class="ind-group"><label><input type="checkbox" data-ind="stoch" checked> Stochastic</label><input type="number" data-period="stoch" value="14" min="2" max="100" aria-label="Stochastic 周期"><input type="number" data-period="stochK" value="3" min="1" max="10" aria-label="Stochastic %K 平滑"><input type="number" data-period="stochD" value="3" min="1" max="10" aria-label="Stochastic %D 平滑"></span>
      </div>
    </div>
    <div class="mdc-status" data-ref="status" role="status"></div>
    <div class="glass mdc-pane">
      <div class="mdc-pane-title"><span data-ref="mainTitle">日 K 线 · 成交量</span><span data-ref="mainVal"></span></div>
      <div class="mdc-chart mdc-main" data-ref="mainChart"></div>
    </div>
    <div class="glass mdc-pane" data-ref="rsiPane">
      <div class="mdc-pane-title"><span>RSI (14)</span><span class="val" data-ref="rsiVal"></span></div>
      <div class="mdc-chart mdc-sub" data-ref="rsiChart"></div>
    </div>
    <div class="glass mdc-pane" data-ref="macdPane">
      <div class="mdc-pane-title"><span>MACD (12, 26, 9)</span><span class="val" data-ref="macdVal"></span></div>
      <div class="mdc-chart mdc-sub" data-ref="macdChart"></div>
    </div>
    <div class="glass mdc-pane" data-ref="stochPane">
      <div class="mdc-pane-title"><span>Stochastic (14, 3, 3)</span><span class="val" data-ref="stochVal"></span></div>
      <div class="mdc-chart mdc-sub" data-ref="stochChart"></div>
    </div>
    <div class="glass mdc-pane" data-ref="atrPane">
      <div class="mdc-pane-title"><span>ATR (14)</span><span class="val" data-ref="atrVal"></span></div>
      <div class="mdc-chart mdc-sub" data-ref="atrChart"></div>
    </div>
    <div class="mdc-empty" data-ref="empty" hidden></div>
    <p class="mdc-foot">数据：Yahoo Finance 日线（分红调整价）· 图表：TradingView Lightweight Charts · 指标均在浏览器本地计算，仅供学习研究，不构成投资建议。</p>
  </div>`;

  el.querySelectorAll('[data-ref]').forEach((n) => { S.refs[n.dataset.ref] = n; });
  S.refs.search.value = S.symbol;

  initCharts();
  wireEvents();
  loadUniverse();
  loadSymbol(S.symbol);
}

export function unmountCharting() {
  if (!S) return;
  const s = S;
  S = null;
  try { s.abort.abort(); } catch { /* already aborted */ }
  try { if (s.ro) s.ro.disconnect(); } catch { /* noop */ }
  for (const c of Object.values(s.charts)) { try { c.remove(); } catch { /* noop */ } }
  const st = document.getElementById(STYLE_ID);
  if (st) st.remove();
  if (s.el) s.el.innerHTML = '';
}

/* ------------------------------------------------------------------ */
/* charts                                                              */
/* ------------------------------------------------------------------ */

function initCharts() {
  const r = S.refs;
  const main = makeChart(r.mainChart, { height: r.mainChart.clientHeight || 420 });
  const sub = (refEl, showTime) => makeChart(refEl, {
    height: refEl.clientHeight || 130,
    timeScale: { visible: showTime, borderColor: 'rgba(255,255,255,.14)', timeVisible: false },
    rightPriceScale: { borderColor: 'rgba(255,255,255,.14)' },
  });
  S.charts = {
    main,
    rsi: sub(r.rsiChart, false),
    macd: sub(r.macdChart, false),
    stoch: sub(r.stochChart, false),
    atr: sub(r.atrChart, true),
  };

  const sr = S.series;
  sr.candle = addSeries(main, 'Candlestick', {
    upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
    borderVisible: false, title: S.symbol,
  });
  sr.line = addSeries(main, 'Line', {
    color: '#38bdf8', lineWidth: 2, title: S.symbol, visible: false,
    priceLineVisible: false, lastValueVisible: true,
  });
  sr.volume = addSeries(main, 'Histogram', {
    priceFormat: { type: 'volume' }, priceScaleId: '',
    lastValueVisible: false, priceLineVisible: false,
  });
  main.priceScale('').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  sr.ma20 = addSeries(main, 'Line', { color: COLORS.ma20, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'MA20' });
  sr.ma60 = addSeries(main, 'Line', { color: COLORS.ma60, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'MA60' });
  sr.ema12 = addSeries(main, 'Line', { color: COLORS.ema12, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'EMA12' });
  sr.ema26 = addSeries(main, 'Line', { color: COLORS.ema26, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'EMA26' });
  sr.bbUp = addSeries(main, 'Line', { color: COLORS.bb, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'BB上轨' });
  sr.bbLo = addSeries(main, 'Line', { color: COLORS.bb, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'BB下轨' });
  sr.bbMid = addSeries(main, 'Line', { color: COLORS.bb, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'BB中轨', lineStyle: 2 });

  sr.rsi = addSeries(S.charts.rsi, 'Line', { color: COLORS.rsi, lineWidth: 2, title: 'RSI' });
  sr.rsi70 = addSeries(S.charts.rsi, 'Line', { color: 'rgba(251,113,133,.6)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
  sr.rsi30 = addSeries(S.charts.rsi, 'Line', { color: 'rgba(52,211,153,.6)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });

  sr.macdHist = addSeries(S.charts.macd, 'Histogram', { priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, lastValueVisible: false, priceLineVisible: false });
  sr.macdLine = addSeries(S.charts.macd, 'Line', { color: COLORS.macdLine, lineWidth: 1, title: 'MACD' });
  sr.macdSignal = addSeries(S.charts.macd, 'Line', { color: COLORS.macdSignal, lineWidth: 1, title: 'Signal' });

  sr.stochK = addSeries(S.charts.stoch, 'Line', { color: COLORS.stochK, lineWidth: 2, title: '%K' });
  sr.stochD = addSeries(S.charts.stoch, 'Line', { color: COLORS.stochD, lineWidth: 1, title: '%D' });
  sr.stoch80 = addSeries(S.charts.stoch, 'Line', { color: 'rgba(251,113,133,.6)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
  sr.stoch20 = addSeries(S.charts.stoch, 'Line', { color: 'rgba(52,211,153,.6)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });

  sr.atr = addSeries(S.charts.atr, 'Line', { color: COLORS.atr, lineWidth: 2, title: 'ATR' });

  // Crosshair: legend follows the main chart and every sub-pane.
  const onCross = (param) => {
    if (!S) return;
    if (!param || !param.time) { updateLegend(S.bars.length - 1); return; }
    const idx = S.bars.findIndex((b) => b.date === param.time);
    updateLegend(idx >= 0 ? idx : S.bars.length - 1);
  };
  for (const c of Object.values(S.charts)) c.subscribeCrosshairMove(onCross);

  // Keep all panes on the same visible time range.
  for (const [name, c] of Object.entries(S.charts)) {
    c.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!S || S.syncing || !range) return;
      syncTimeScales(name, range);
    });
  }

  // Responsive resize (observer from the container's realm, like the
  // AbortController above).
  const RO = (S.el.ownerDocument && S.el.ownerDocument.defaultView && S.el.ownerDocument.defaultView.ResizeObserver) || ResizeObserver;
  S.ro = new RO(() => { if (S) resizeCharts(); });
  for (const key of ['mainChart', 'rsiChart', 'macdChart', 'stochChart', 'atrChart']) {
    if (S.refs[key]) S.ro.observe(S.refs[key]);
  }
  applyIndicatorVisibility();
}

function resizeCharts() {
  for (const [name, chart] of Object.entries(S.charts)) {
    const elMap = { main: 'mainChart', rsi: 'rsiChart', macd: 'macdChart', stoch: 'stochChart', atr: 'atrChart' };
    const el = S.refs[elMap[name]];
    if (!el || el.clientWidth === 0) continue;
    try { chart.applyOptions({ width: el.clientWidth, height: el.clientHeight }); } catch { /* not ready */ }
  }
}

function syncTimeScales(sourceName, range) {
  S.syncing = true;
  try {
    for (const [name, chart] of Object.entries(S.charts)) {
      if (name === sourceName) continue;
      try { chart.timeScale().setVisibleLogicalRange(range); } catch { /* pane hidden / not ready */ }
    }
  } finally {
    S.syncing = false;
  }
}

function resetZoom() {
  for (const c of Object.values(S.charts)) { try { c.timeScale().fitContent(); } catch { /* noop */ } }
}

/* ------------------------------------------------------------------ */
/* data loading                                                        */
/* ------------------------------------------------------------------ */

async function fetchHistory(symbol, start, end) {
  const api = S.ctx && S.ctx.api;
  if (api && typeof api.history === 'function') {
    const data = await api.history(symbol, start, end);
    const bars = Array.isArray(data) ? data : (data && data.bars);
    if (Array.isArray(bars)) return bars;
    throw new Error('history API returned no bars');
  }
  const data = await fetchJson(`/api/history?symbol=${encodeURIComponent(symbol)}&start=${start}&end=${end}`);
  if (!Array.isArray(data.bars)) throw new Error('history API returned no bars');
  return data.bars;
}

async function loadUniverse() {
  try {
    const api = S.ctx && S.ctx.api;
    let tickers = null;
    if (api && typeof api.universe === 'function') {
      const data = await api.universe();
      tickers = Array.isArray(data) ? data : data && data.tickers;
    } else {
      const data = await fetchJson('/api/universe');
      tickers = data.tickers;
    }
    if (Array.isArray(tickers) && tickers.length) {
      const seen = new Set(EXTRA_SYMBOLS.map((x) => x.ticker));
      S.universe = [...EXTRA_SYMBOLS];
      for (const t of tickers) {
        if (t && t.ticker && !seen.has(t.ticker)) {
          seen.add(t.ticker);
          S.universe.push({ ticker: t.ticker, company: t.company || t.ticker });
        }
      }
    }
  } catch (e) {
    // Keep the fallback list (QQQ/DIA + typed symbol still works).
    console.warn('[charting] universe load failed, using fallback list:', e.message);
  }
}

async function loadSymbol(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (!sym || !/^[A-Z0-9.\-^]{1,12}$/.test(sym)) {
    setStatus('请输入有效的股票代码，例如 AAPL。', true);
    return;
  }
  const seq = ++S.loadSeq;
  S.symbol = sym;
  S.refs.search.value = sym;
  S.loading = true;
  setStatus(`⏳ 正在加载 ${sym} 的行情…`);
  S.refs.empty.hidden = true;
  try {
    const end = todayStr();
    const start = shiftDays(end, -(RANGE_DAYS[S.rangeKey] + WARMUP_DAYS));
    const bars = await fetchHistory(sym, start, end);
    if (!S || seq !== S.loadSeq) return; // superseded / unmounted
    const clean = (Array.isArray(bars) ? bars : [])
      .filter((b) => b && b.date && Number.isFinite(b.close))
      .map((b) => ({
        date: b.date,
        open: Number(b.open ?? b.close), high: Number(b.high ?? b.close),
        low: Number(b.low ?? b.close), close: Number(b.close),
        adjClose: b.adjClose != null ? Number(b.adjClose) : Number(b.close),
        volume: Number(b.volume || 0),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (!clean.length) {
      S.dailyBars = [];
      S.bars = [];
      S.computed = null;
      clearAllSeries();
      setStatus('', false);
      showEmpty(`没有找到 ${sym} 的行情数据。请检查代码是否正确（例如 AAPL、MSFT、QQQ），或稍后再试。`);
      updateLegend(-1);
      return;
    }
    S.dailyBars = clean;
    setStatus('');
    renderCurrent();
  } catch (e) {
    if (!S || seq !== S.loadSeq) return;
    S.dailyBars = [];
    clearAllSeries();
    setStatus(`加载失败：${e.message}。请检查网络或稍后再试。`, true);
    showEmpty(`无法加载 ${sym} 的行情（${esc(e.message)}）。`);
    updateLegend(-1);
  } finally {
    if (S && seq === S.loadSeq) S.loading = false;
  }
}

function setStatus(msg, isErr = false) {
  if (!S) return;
  S.refs.status.textContent = msg || '';
  S.refs.status.classList.toggle('err', !!isErr);
}

function showEmpty(msg) {
  if (!S) return;
  S.refs.empty.innerHTML = esc(msg);
  S.refs.empty.hidden = false;
}

/* ------------------------------------------------------------------ */
/* render                                                              */
/* ------------------------------------------------------------------ */

function computeIndicators(bars) {
  const closes = bars.map((b) => b.close);
  const m = S.ind.macd;
  const st = S.ind.stoch;
  return {
    ma20: sma(closes, S.ind.ma20.period),
    ma60: sma(closes, S.ind.ma60.period),
    ema12: ema(closes, S.ind.ema12.period),
    ema26: ema(closes, S.ind.ema26.period),
    bb: bollinger(closes, S.ind.bb.period, S.ind.bb.mult),
    rsi: rsi(closes, S.ind.rsi.period),
    macd: macd(closes, m.fast, m.slow, m.signal),
    atr: atr(bars, S.ind.atr.period),
    stoch: stochastic(bars, st.period, st.smoothK, st.smoothD),
  };
}

function renderCurrent() {
  if (!S.dailyBars.length) return;
  S.bars = aggregateBars(S.dailyBars, S.timeframe);
  S.computed = computeIndicators(S.bars);
  const bars = S.bars;
  const c = S.computed;
  const dates = bars.map((b) => b.date);
  const sr = S.series;

  sr.candle.setData(bars.map((b) => ({ time: b.date, open: b.open, high: b.high, low: b.low, close: b.close })));
  sr.line.setData(bars.map((b) => ({ time: b.date, value: b.close })));
  sr.volume.setData(bars.map((b) => ({
    time: b.date, value: b.volume,
    color: b.close >= b.open ? COLORS.volumeUp : COLORS.volumeDown,
  })));
  sr.ma20.setData(toLineData(dates, c.ma20));
  sr.ma60.setData(toLineData(dates, c.ma60));
  sr.ema12.setData(toLineData(dates, c.ema12));
  sr.ema26.setData(toLineData(dates, c.ema26));
  sr.bbUp.setData(toLineData(dates, c.bb.up));
  sr.bbLo.setData(toLineData(dates, c.bb.lo));
  sr.bbMid.setData(toLineData(dates, c.bb.mid));

  sr.rsi.setData(toLineData(dates, c.rsi, 2));
  sr.rsi70.setData([{ time: dates[0], value: 70 }, { time: dates[dates.length - 1], value: 70 }]);
  sr.rsi30.setData([{ time: dates[0], value: 30 }, { time: dates[dates.length - 1], value: 30 }]);

  sr.macdHist.setData(dates.map((d, i) => (c.macd.hist[i] == null ? null : {
    time: d, value: +c.macd.hist[i].toFixed(3),
    color: c.macd.hist[i] >= 0 ? 'rgba(52,211,153,.65)' : 'rgba(251,113,133,.65)',
  })).filter(Boolean));
  sr.macdLine.setData(toLineData(dates, c.macd.line));
  sr.macdSignal.setData(toLineData(dates, c.macd.signal));

  sr.stochK.setData(toLineData(dates, c.stoch.k, 2));
  sr.stochD.setData(toLineData(dates, c.stoch.d, 2));
  sr.stoch80.setData([{ time: dates[0], value: 80 }, { time: dates[dates.length - 1], value: 80 }]);
  sr.stoch20.setData([{ time: dates[0], value: 20 }, { time: dates[dates.length - 1], value: 20 }]);

  sr.atr.setData(toLineData(dates, c.atr, 2));

  applyIndicatorVisibility();
  updatePaneTitles();
  S.refs.range.textContent = `${bars[0].date} → ${bars[bars.length - 1].date} · ${bars.length} 根${S.timeframe === 'daily' ? '日' : S.timeframe === 'weekly' ? '周' : '月'}线`;
  S.refs.mainTitle.textContent = `${S.timeframe === 'daily' ? '日' : S.timeframe === 'weekly' ? '周' : '月'}${S.chartType === 'candle' ? ' K 线' : '线图'} · 成交量`;
  resetZoom();
  resizeCharts();
  updateLegend(bars.length - 1);
}

function clearAllSeries() {
  for (const s of Object.values(S.series)) { try { s.setData([]); } catch { /* noop */ } }
  S.refs.range.textContent = '';
}

function applyIndicatorVisibility() {
  const ind = S.ind;
  const vis = (series, on) => { try { series.applyOptions({ visible: !!on }); } catch { /* older builds ignore */ } };
  vis(S.series.candle, S.chartType === 'candle');
  vis(S.series.line, S.chartType === 'line');
  vis(S.series.ma20, ind.ma20.on);
  vis(S.series.ma60, ind.ma60.on);
  vis(S.series.ema12, ind.ema12.on);
  vis(S.series.ema26, ind.ema26.on);
  vis(S.series.bbUp, ind.bb.on);
  vis(S.series.bbLo, ind.bb.on);
  vis(S.series.bbMid, ind.bb.on);
  vis(S.series.rsi, ind.rsi.on);
  vis(S.series.macdLine, ind.macd.on);
  vis(S.series.macdSignal, ind.macd.on);
  vis(S.series.macdHist, ind.macd.on);
  vis(S.series.stochK, ind.stoch.on);
  vis(S.series.stochD, ind.stoch.on);
  vis(S.series.atr, ind.atr.on);
  S.refs.rsiPane.style.display = ind.rsi.on ? '' : 'none';
  S.refs.macdPane.style.display = ind.macd.on ? '' : 'none';
  S.refs.stochPane.style.display = ind.stoch.on ? '' : 'none';
  // ATR pane stays visible as the bottom pane (it carries the time axis);
  // only its line is toggled, and its title notes when it is off.
  S.refs.atrPane.style.display = '';
}

function updatePaneTitles() {
  const ind = S.ind;
  const setTitle = (pane, label) => {
    const t = pane.querySelector('.mdc-pane-title span');
    if (t) t.textContent = label;
  };
  setTitle(S.refs.rsiPane, `RSI (${ind.rsi.period})`);
  setTitle(S.refs.macdPane, `MACD (${ind.macd.fast}, ${ind.macd.slow}, ${ind.macd.signal})`);
  setTitle(S.refs.stochPane, `Stochastic (${ind.stoch.period}, ${ind.stoch.smoothK}, ${ind.stoch.smoothD})`);
  setTitle(S.refs.atrPane, ind.atr.on ? `ATR (${ind.atr.period})` : `ATR (${ind.atr.period}) · 已关闭`);
}

/* ------------------------------------------------------------------ */
/* legend                                                              */
/* ------------------------------------------------------------------ */

function updateLegend(idx) {
  if (!S) return;
  const lg = S.refs.legend;
  const bars = S.bars;
  if (!bars.length || idx < 0 || idx >= bars.length) {
    lg.innerHTML = `<b>${esc(S.symbol)}</b> <span class="lg">暂无数据</span>`;
    S.refs.rsiVal.textContent = '';
    S.refs.macdVal.textContent = '';
    S.refs.stochVal.textContent = '';
    S.refs.atrVal.textContent = '';
    return;
  }
  const b = bars[idx];
  const c = S.computed;
  const prev = idx > 0 ? bars[idx - 1] : null;
  const chg = prev ? b.close / prev.close - 1 : (b.open ? b.close / b.open - 1 : null);
  const chgCls = chg == null ? '' : chg >= 0 ? 'pos' : 'neg';
  const dot = (color) => `<i style="background:${color}"></i>`;
  const item = (color, label, value) => `<span class="lg">${dot(color)}${label} ${value}</span>`;
  const ind = S.ind;
  let html = `<b>${esc(S.symbol)}</b> <span class="lg">${b.date}</span>`
    + `<span class="lg">开 ${fmt2(b.open)}</span><span class="lg">高 ${fmt2(b.high)}</span>`
    + `<span class="lg">低 ${fmt2(b.low)}</span><span class="lg">收 ${fmt2(b.close)}</span>`
    + `<span class="lg ${chgCls}">${fmtPct(chg)}</span>`
    + `<span class="lg">量 ${b.volume ? Math.round(b.volume).toLocaleString('en-US') : '—'}</span>`;
  if (ind.ma20.on) html += item(COLORS.ma20, `MA${ind.ma20.period}`, fmt2(c.ma20[idx]));
  if (ind.ma60.on) html += item(COLORS.ma60, `MA${ind.ma60.period}`, fmt2(c.ma60[idx]));
  if (ind.ema12.on) html += item(COLORS.ema12, `EMA${ind.ema12.period}`, fmt2(c.ema12[idx]));
  if (ind.ema26.on) html += item(COLORS.ema26, `EMA${ind.ema26.period}`, fmt2(c.ema26[idx]));
  if (ind.bb.on) html += item(COLORS.bb, `BB ${fmt2(c.bb.lo[idx])}–${fmt2(c.bb.up[idx])}`, '');
  if (ind.atr.on) html += item(COLORS.atr, `ATR${ind.atr.period}`, fmt2(c.atr[idx]));
  lg.innerHTML = html;
  S.refs.rsiVal.textContent = ind.rsi.on ? `RSI ${fmt2(c.rsi[idx])}` : '';
  S.refs.macdVal.textContent = ind.macd.on
    ? `MACD ${fmt2(c.macd.line[idx])} · Signal ${fmt2(c.macd.signal[idx])} · Hist ${fmt2(c.macd.hist[idx])}` : '';
  S.refs.stochVal.textContent = ind.stoch.on ? `%K ${fmt2(c.stoch.k[idx])} · %D ${fmt2(c.stoch.d[idx])}` : '';
  S.refs.atrVal.textContent = ind.atr.on ? `ATR ${fmt2(c.atr[idx])}` : '已关闭';
}

/* ------------------------------------------------------------------ */
/* events                                                              */
/* ------------------------------------------------------------------ */

function wireEvents() {
  const r = S.refs;
  const sig = { signal: S.abort.signal };
  const on = (target, evt, fn, opts) => target.addEventListener(evt, fn, { ...sig, ...(opts || {}) });

  /* ---- symbol search + autocomplete ---- */
  let dropIdx = -1;
  const closeDrop = () => { r.drop.hidden = true; dropIdx = -1; };
  const matchesFor = (q) => {
    const query = q.trim().toUpperCase();
    if (!query) return [];
    return S.universe
      .filter((u) => u.ticker.includes(query) || (u.company || '').toUpperCase().includes(query))
      .slice(0, 8);
  };
  const renderDrop = () => {
    const list = matchesFor(r.search.value);
    if (!list.length) { closeDrop(); return; }
    r.drop.innerHTML = list.map((u, i) =>
      `<li data-ticker="${esc(u.ticker)}" class="${i === dropIdx ? 'active' : ''}"><b>${esc(u.ticker)}</b><span>${esc(u.company || '')}</span></li>`).join('');
    r.drop.hidden = false;
  };
  on(r.search, 'input', () => { dropIdx = -1; renderDrop(); });
  on(r.search, 'focus', renderDrop);
  on(r.search, 'keydown', (e) => {
    const items = [...r.drop.querySelectorAll('li')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      dropIdx = e.key === 'ArrowDown'
        ? (dropIdx + 1) % items.length
        : (dropIdx - 1 + items.length) % items.length;
      items.forEach((li, i) => li.classList.toggle('active', i === dropIdx));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = items[dropIdx] || items[0];
      if (pick) { closeDrop(); loadSymbol(pick.dataset.ticker); }
      else loadSymbol(r.search.value);
    } else if (e.key === 'Escape') {
      closeDrop();
      r.search.value = S.symbol;
    }
  });
  on(r.search, 'blur', () => setTimeout(() => { if (S) closeDrop(); }, 150));
  // mousedown fires before blur, so a click still lands.
  on(r.drop, 'mousedown', (e) => {
    const li = e.target.closest('li[data-ticker]');
    if (!li) return;
    e.preventDefault();
    closeDrop();
    loadSymbol(li.dataset.ticker);
  });

  /* ---- timeframe ---- */
  on(r.tf, 'click', (e) => {
    const btn = e.target.closest('button[data-tf]');
    if (!btn || btn.dataset.tf === S.timeframe) return;
    S.timeframe = btn.dataset.tf;
    r.tf.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    renderCurrent();
  });

  /* ---- range ---- */
  on(r.rangeSeg, 'click', (e) => {
    const btn = e.target.closest('button[data-range]');
    if (!btn || btn.dataset.range === S.rangeKey) return;
    S.rangeKey = btn.dataset.range;
    r.rangeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    loadSymbol(S.symbol);
  });

  /* ---- chart type ---- */
  on(r.ctype, 'click', (e) => {
    const btn = e.target.closest('button[data-ct]');
    if (!btn || btn.dataset.ct === S.chartType) return;
    S.chartType = btn.dataset.ct;
    r.ctype.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    applyIndicatorVisibility();
    S.refs.mainTitle.textContent = `${S.timeframe === 'daily' ? '日' : S.timeframe === 'weekly' ? '周' : '月'}${S.chartType === 'candle' ? ' K 线' : '线图'} · 成交量`;
  });

  /* ---- reset zoom / indicator panel toggle ---- */
  on(r.reset, 'click', resetZoom);
  on(r.indToggle, 'click', () => {
    const hidden = r.panel.hidden;
    r.panel.hidden = !hidden;
    r.indToggle.setAttribute('aria-expanded', String(hidden));
    r.indToggle.textContent = hidden ? '指标 ▴' : '指标 ▾';
  });

  /* ---- indicator toggles + period inputs ---- */
  const periodMap = {
    ma20: ['ma20', 'period'], ma60: ['ma60', 'period'],
    ema12: ['ema12', 'period'], ema26: ['ema26', 'period'],
    bb: ['bb', 'period'], rsi: ['rsi', 'period'], atr: ['atr', 'period'],
    stoch: ['stoch', 'period'],
    macdFast: ['macd', 'fast'], macdSlow: ['macd', 'slow'], macdSignal: ['macd', 'signal'],
    stochK: ['stoch', 'smoothK'], stochD: ['stoch', 'smoothD'],
  };
  on(r.panel, 'change', (e) => {
    const cb = e.target.closest('input[data-ind]');
    if (cb) {
      S.ind[cb.dataset.ind].on = cb.checked;
      applyIndicatorVisibility();
      updatePaneTitles();
      updateLegend(S.bars.length - 1);
      resizeCharts();
      return;
    }
    const num = e.target.closest('input[data-period], input[data-mult]');
    if (num) {
      const key = num.dataset.period || 'bb';
      const [group, field] = periodMap[key] || [key, 'period'];
      const fallback = defaultIndicators()[group][field];
      const min = group === 'bb' && field === 'mult' ? 0.5 : 2;
      const max = group === 'bb' && field === 'mult' ? 4 : field === 'smoothK' || field === 'smoothD' ? 10 : 250;
      S.ind[group][field] = clampNum(num.value, fallback, min, max);
      num.value = S.ind[group][field];
      if (S.dailyBars.length) renderCurrent();
    }
  });
}
