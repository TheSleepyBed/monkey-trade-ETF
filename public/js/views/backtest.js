/**
 * views/backtest.js — Backtest lab.
 *
 * mount(el, ctx) renders: portfolio picker (saved portfolios or the latest
 * draw), date presets (1M/3M/6M/1Y/YTD/2026-H2) + custom date inputs,
 * equity curves for the portfolio vs QQQ (Nasdaq-100) vs DIA (Dow Jones),
 * stats (total / annualised return, max drawdown, volatility, Sharpe) and
 * a per-stock contribution table (click a row for the K-line modal).
 *
 * Time anchor: when the picked portfolio has a createdAt/created date, the
 * range defaults to anchor → today and "performance since anchor" is shown
 * prominently; custom ranges are still allowed.
 */
'use strict';

import { postBacktest } from '../api.js';
import { state, setSelected, normalizeBacktest, loadPortfolios, defaultPortfolio } from '../state.js';
import { fmtPct, cls, todayStr, presetRange, esc, datePart } from '../utils.js';
import { drawEquityChart, destroyChart } from '../charts.js';
import { openStock } from '../stockModal.js';

const PRESETS = [
  ['1M', '近 1 月'], ['3M', '近 3 月'], ['6M', '近 6 月'],
  ['1Y', '近 1 年'], ['YTD', '今年以来'], ['2026-H2', '2026 下半年'],
];

export function mount(el, ctx) {
  el.innerHTML = `
  <section class="glass card">
    <h2>🧪 回测实验室</h2>
    <div class="lab-top">
      <div class="lab-current">当前组合：<strong id="lab-portfolio-name">—</strong>
        <span class="dim" id="lab-portfolio-meta"></span></div>
      <div id="anchor-banner" class="rule-box hidden"></div>
      <label class="picker-label">选择组合
        <select id="portfolio-select"></select>
      </label>
      <div class="presets" id="presets">
        ${PRESETS.map(([v, label]) => `<button data-preset="${v}"${v === '6M' ? ' class="active"' : ''}>${label}</button>`).join('')}
      </div>
      <div class="date-row">
        <label>开始 <input type="date" id="start-input"></label>
        <label>结束 <input type="date" id="end-input"></label>
        <button id="run-btn" class="btn primary">▶ 运行回测</button>
      </div>
    </div>
    <div id="backtest-status" class="status"></div>
    <div id="stats-grid" class="stats-grid"></div>
    <div class="chart-wrap">
      <div class="chart-title">累计收益曲线（买入日 = 100）<span class="legend"><i class="dot pf"></i>组合 <i class="dot qqq"></i>纳斯达克100 (QQQ) <i class="dot dia"></i>道琼斯 (DIA)</span></div>
      <div id="equity-chart" class="chart"></div>
    </div>
    <h3>个股贡献明细 <span class="dim small">点击任意股票查看 K 线与技术指标</span></h3>
    <div class="table-wrap">
      <table id="contrib-table">
        <thead><tr><th>代码</th><th>权重</th><th>个股涨跌</th><th>贡献 (百分点)</th></tr></thead>
        <tbody><tr><td colspan="4" class="dim">尚未运行回测</td></tr></tbody>
      </table>
    </div>
  </section>`;

  let equityChart = null;
  const select = el.querySelector('#portfolio-select');
  const startInput = el.querySelector('#start-input');
  const endInput = el.querySelector('#end-input');
  const statusEl = el.querySelector('#backtest-status');
  const banner = el.querySelector('#anchor-banner');

  function fillSelect() {
    const opts = [];
    if (state.currentDraw) {
      opts.push(`<option value="__draw__">🎯 最新掷出的合并 ETF（种子 ${esc(String(state.currentDraw.seed))}）</option>`);
    }
    for (const p of state.portfolios) {
      opts.push(`<option value="${esc(p.id)}">${esc(p.name)}（${p.holdings.length} 只）</option>`);
    }
    select.innerHTML = opts.join('') || '<option value="">（暂无组合）</option>';
    if (state.selected && state.selected.id) select.value = state.selected.id;
    else if (state.currentDraw) select.value = '__draw__';
    else if (state.selected) select.value = '__draw__';
  }

  function currentPortfolio() {
    if (select.value === '__draw__' && state.currentDraw) {
      return { name: `合并 ETF（种子 ${state.currentDraw.seed}）`, holdings: state.currentDraw.merged };
    }
    return state.portfolios.find((p) => p.id === select.value) || null;
  }

  function applySelection(autoRun) {
    const p = currentPortfolio();
    if (!p) return;
    setSelected(p);
    el.querySelector('#lab-portfolio-name').textContent = p.name;
    el.querySelector('#lab-portfolio-meta').textContent = ` · ${p.holdings.length} 只股票`;
    const anchor = datePart(p.createdAt);
    if (anchor) {
      banner.classList.remove('hidden');
      banner.innerHTML = `⏱ <strong>自锚点以来的表现</strong>：该组合创建于 <strong>${esc(anchor)}</strong>，默认回测区间为锚点 → 今天（仍可自由改日期）。`;
      startInput.value = anchor;
      endInput.value = todayStr();
    } else {
      banner.classList.add('hidden');
      const r = presetRange('6M');
      startInput.value = r.start; endInput.value = r.end;
    }
    if (autoRun) runBacktest();
  }

  select.addEventListener('change', () => applySelection(true));

  el.querySelector('#presets').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-preset]');
    if (!b) return;
    el.querySelectorAll('#presets button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    const r = presetRange(b.dataset.preset);
    startInput.value = r.start; endInput.value = r.end;
  });

  async function runBacktest() {
    const p = currentPortfolio();
    if (!p || !p.holdings || !p.holdings.length) {
      statusEl.textContent = '请先掷飞镖或从已保存组合里选一个。';
      return;
    }
    const start = startInput.value, end = endInput.value;
    if (!start || !end || start > end) { statusEl.textContent = '日期区间无效。'; return; }
    const btn = el.querySelector('#run-btn');
    btn.disabled = true;
    statusEl.textContent = '⏳ 回测中…正在拉取行情（首次会缓存，之后秒出）…';
    statusEl.classList.remove('err');
    try {
      const res = await postBacktest({ holdings: p.holdings, start, end });
      renderBacktest(normalizeBacktest(res));
      statusEl.textContent = `完成：买入日 ${res.buyDate || '—'}${res.warnings && res.warnings.length ? ' · 注意：' + res.warnings.join('；') : ''}`;
    } catch (e) {
      statusEl.textContent = '回测失败：' + e.message;
      statusEl.classList.add('err');
    } finally { btn.disabled = false; }
  }

  function renderBacktest(bt) {
    const s = bt.stats || {};
    const bq = bt.benchmarks.QQQ && bt.benchmarks.QQQ.stats;
    const bd = bt.benchmarks.DIA && bt.benchmarks.DIA.stats;
    const card = (label, value, sub, clsName = '') =>
      `<div class="stat"><div class="label">${label}</div><div class="value ${clsName}">${value}</div><div class="sub">${sub || ''}</div></div>`;
    el.querySelector('#stats-grid').innerHTML = [
      card('组合总收益', fmtPct(s.totalReturn), `买入 ${bt.buyDate || ''} → ${bt.end || ''}`, cls(s.totalReturn)),
      card('年化收益', fmtPct(s.annualizedReturn), `${s.tradingDays ?? '—'} 个交易日`, cls(s.annualizedReturn)),
      card('最大回撤', fmtPct(s.maxDrawdown), '区间内峰值到谷底', cls(s.maxDrawdown)),
      card('波动率（年化）', fmtPct(s.volatility), '日收益标准差 × √252'),
      card('夏普比率', s.sharpe != null ? s.sharpe.toFixed(2) : '—', '无风险利率按 0 计算'),
      card('vs 纳斯达克100', fmtPct(bq ? s.totalReturn - bq.totalReturn : null), bq ? `QQQ 总收益 ${fmtPct(bq.totalReturn)}` : 'QQQ 数据缺失', cls(bq ? s.totalReturn - bq.totalReturn : null)),
      card('vs 道琼斯', fmtPct(bd ? s.totalReturn - bd.totalReturn : null), bd ? `DIA 总收益 ${fmtPct(bd.totalReturn)}` : 'DIA 数据缺失', cls(bd ? s.totalReturn - bd.totalReturn : null)),
    ].join('');

    const chartEl = el.querySelector('#equity-chart');
    destroyChart(equityChart);
    equityChart = drawEquityChart(chartEl, {
      portfolio: bt.curve,
      QQQ: bt.benchmarks.QQQ ? bt.benchmarks.QQQ.curve : null,
      DIA: bt.benchmarks.DIA ? bt.benchmarks.DIA.curve : null,
    });

    const tb = el.querySelector('#contrib-table tbody');
    tb.innerHTML = bt.contributions.map((c) => `<tr data-ticker="${esc(c.symbol)}">
      <td><strong>${esc(c.symbol)}</strong></td><td class="num">${fmtPct(c.weight)}</td>
      <td class="num ${cls(c.stockReturn)}">${fmtPct(c.stockReturn)}</td>
      <td class="num ${cls(c.contribution)}">${c.contribution >= 0 ? '+' : ''}${(c.contribution * 100).toFixed(2)}pp</td></tr>`).join('')
      || '<tr><td colspan="4" class="dim">无贡献数据</td></tr>';
    tb.querySelectorAll('tr[data-ticker]').forEach((tr) =>
      tr.addEventListener('click', () => openStock(tr.dataset.ticker)));
  }

  el.querySelector('#run-btn').addEventListener('click', runBacktest);

  fillSelect();
  if (!state.selected) {
    const d = defaultPortfolio();
    if (d) setSelected(d);
  }
  // If we arrived with a selected portfolio (e.g. from dart/portfolios), honour it.
  if (state.selected && state.selected.id) select.value = state.selected.id;
  applySelection(true);

  return () => { destroyChart(equityChart); equityChart = null; };
}
