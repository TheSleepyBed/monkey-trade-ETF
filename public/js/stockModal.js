/**
 * stockModal.js — per-stock detail modal (shared by dart / backtest /
 * portfolios views). Shows daily K-line with MA20/MA60 + Bollinger,
 * volume, RSI(14) and MACD(12,26,9), computed locally via indicators.js
 * and rendered with Lightweight Charts via charts.js.
 * Source for the chart library: tradingview/lightweight-charts.
 *
 * Key functions:
 *   initStockModal() — build the modal DOM once, wire close / range buttons.
 *   openStock(symbol, company) — open the modal for a ticker.
 *   closeStockModal() — close and destroy the modal charts.
 */
'use strict';

import { getHistory } from './api.js';
import { makeChart, addSeries, destroyChart, chartsAvailable } from './charts.js';
import { sma, ema, rsi, macd, bollinger, toLine } from './indicators.js';
import { fmtPct, todayStr, shiftDays, esc } from './utils.js';

let modalTicker = null;
let modalCompany = '';
let stockCharts = [];
let built = false;

function destroyStockCharts() {
  stockCharts.forEach(destroyChart);
  stockCharts = [];
}

export function initStockModal() {
  if (built) return;
  built = true;
  const wrap = document.createElement('div');
  wrap.id = 'stock-modal';
  wrap.className = 'modal hidden';
  wrap.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop"></div>
    <div class="glass modal-body">
      <div class="modal-head">
        <div>
          <h2 id="modal-title">—</h2>
          <div class="dim small" id="modal-sub"></div>
        </div>
        <div class="modal-actions">
          <div class="range-btns" id="modal-ranges">
            <button data-range="6M" class="active">6月</button>
            <button data-range="1Y">1年</button>
            <button data-range="2Y">2年</button>
            <button data-range="5Y">5年</button>
          </div>
          <button id="modal-close" class="btn ghost">✕ 关闭</button>
        </div>
      </div>
      <div id="modal-indicators" class="indicator-chips"></div>
      <div class="chart-wrap"><div class="chart-title">日 K 线 · MA20 / MA60 · 布林带</div><div id="stock-chart" class="chart tall"></div></div>
      <div class="chart-wrap"><div class="chart-title">成交量</div><div id="volume-chart" class="chart short"></div></div>
      <div class="chart-wrap"><div class="chart-title">RSI (14)</div><div id="rsi-chart" class="chart short"></div></div>
      <div class="chart-wrap"><div class="chart-title">MACD (12, 26, 9)</div><div id="macd-chart" class="chart short"></div></div>
    </div>`;
  document.body.appendChild(wrap);
  wrap.querySelector('#modal-close').addEventListener('click', closeStockModal);
  wrap.querySelector('#modal-backdrop').addEventListener('click', closeStockModal);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeStockModal(); });
  wrap.querySelector('#modal-ranges').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-range]');
    if (!b) return;
    wrap.querySelectorAll('#modal-ranges button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    loadStockRange(b.dataset.range);
  });
}

export async function openStock(ticker, company) {
  initStockModal();
  modalTicker = String(ticker || '').toUpperCase();
  modalCompany = company || modalTicker;
  document.querySelector('#modal-title').textContent = modalTicker + ' · ' + modalCompany;
  document.querySelector('#stock-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  const active = document.querySelector('#modal-ranges button.active');
  await loadStockRange(active ? active.dataset.range : '6M');
}

export function closeStockModal() {
  const m = document.querySelector('#stock-modal');
  if (!m) return;
  m.classList.add('hidden');
  document.body.style.overflow = '';
  destroyStockCharts();
}

async function loadStockRange(range) {
  if (!modalTicker) return;
  const sub = document.querySelector('#modal-sub');
  const end = todayStr();
  const days = { '6M': 183, '1Y': 365, '2Y': 730, '5Y': 1826 }[range] || 183;
  const start = shiftDays(end, -days - 60); // extra bars so MA/RSI warm up
  sub.textContent = '加载中…';
  try {
    if (!chartsAvailable()) throw new Error('图表库（Lightweight Charts）未能加载');
    const data = await getHistory(modalTicker, start, end);
    const bars = data.bars || [];
    if (bars.length < 30) throw new Error('数据不足（仅 ' + bars.length + ' 根）');
    const dates = bars.map((b) => b.date);
    const closes = bars.map((b) => b.adjClose ?? b.close);
    const ma20 = sma(closes, 20), ma60 = sma(closes, 60);
    const bb = bollinger(closes, 20, 2);
    const rsiArr = rsi(closes, 14);
    const m = macd(closes, 12, 26, 9);
    const last = bars[bars.length - 1];
    const chg = last.adjClose / bars[0].adjClose - 1;
    const lastOf = (arr) => arr.filter((v) => v != null).pop();
    sub.textContent = `${bars.length} 根日线 · ${bars[0].date} → ${bars[bars.length - 1].date} · 区间涨跌 ${fmtPct(chg)}`;
    document.querySelector('#modal-indicators').innerHTML = [
      `<span class="chip">RSI(14) ${lastOf(rsiArr) != null ? lastOf(rsiArr).toFixed(1) : '—'}</span>`,
      `<span class="chip dim">MA20 ${lastOf(ma20) != null ? lastOf(ma20).toFixed(2) : '—'}</span>`,
      `<span class="chip dim">MA60 ${lastOf(ma60) != null ? lastOf(ma60).toFixed(2) : '—'}</span>`,
      `<span class="chip dim">MACD ${lastOf(m.line) != null ? lastOf(m.line).toFixed(2) : '—'}</span>`,
    ].join('');
    destroyStockCharts();
    const c1 = makeChart(document.querySelector('#stock-chart'));
    stockCharts.push(c1);
    const candles = addSeries(c1, 'Candlestick', { upColor: '#26a69a', downColor: '#ef5350', wickUpColor: '#26a69a', wickDownColor: '#ef5350', borderVisible: false });
    candles.setData(bars.map((b) => ({ time: b.date, open: b.open, high: b.high, low: b.low, close: b.close })));
    const line = (vals, color) => {
      const s = addSeries(c1, 'Line', { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      s.setData(toLine(dates, vals));
    };
    line(ma20, '#fbbf24'); line(ma60, '#c084fc');
    line(bb.up, 'rgba(125,211,252,.7)'); line(bb.lo, 'rgba(125,211,252,.7)');
    c1.timeScale().fitContent();

    const c2 = makeChart(document.querySelector('#volume-chart'));
    stockCharts.push(c2);
    const vol = addSeries(c2, 'Histogram', { priceFormat: { type: 'volume' } });
    vol.setData(bars.map((b) => ({ time: b.date, value: b.volume, color: b.close >= b.open ? 'rgba(38,166,154,.6)' : 'rgba(239,83,80,.6)' })));
    c2.timeScale().fitContent();

    const c3 = makeChart(document.querySelector('#rsi-chart'));
    stockCharts.push(c3);
    const r = addSeries(c3, 'Line', { color: '#38bdf8', lineWidth: 2 });
    r.setData(toLine(dates, rsiArr));
    for (const [level, color] of [[70, 'rgba(251,113,133,.6)'], [30, 'rgba(52,211,153,.6)']]) {
      const s = addSeries(c3, 'Line', { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
      s.setData([{ time: dates[0], value: level }, { time: dates[dates.length - 1], value: level }]);
    }
    c3.timeScale().fitContent();

    const c4 = makeChart(document.querySelector('#macd-chart'));
    stockCharts.push(c4);
    const hist = addSeries(c4, 'Histogram', { priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
    hist.setData(dates.map((d, i) => (m.hist[i] == null ? null : { time: d, value: +m.hist[i].toFixed(3), color: m.hist[i] >= 0 ? 'rgba(52,211,153,.65)' : 'rgba(251,113,133,.65)' })).filter(Boolean));
    const ml = addSeries(c4, 'Line', { color: '#38bdf8', lineWidth: 1 });
    ml.setData(toLine(dates, m.line));
    const sl = addSeries(c4, 'Line', { color: '#fbbf24', lineWidth: 1 });
    sl.setData(toLine(dates, m.signal));
    c4.timeScale().fitContent();
  } catch (e) {
    sub.textContent = '加载失败：' + esc(e.message);
  }
}
