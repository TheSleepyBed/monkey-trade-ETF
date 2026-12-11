/**
 * views/portfolios.js — Saved portfolios page.
 *
 * mount(el, ctx) renders a responsive grid of portfolio cards.
 * Each card uses the golden ratio (aspect-ratio: 1 / 1.618) and shows:
 * name, createdAt anchor, holdings summary (top holdings + weights),
 * returns since anchor, plus a small canvas sparkline of the portfolio's
 * equity curve since its anchor (fetched via POST /api/backtest with
 * start = anchor date). Card actions: open detail/backtest, rename, delete.
 *
 * Sparklines are fetched lazily, two at a time, so opening the page does
 * not fire one heavy backtest per card all at once; failures show "—"
 * instead of breaking the grid.
 */
'use strict';

import { postBacktest, renamePortfolio, deletePortfolio } from '../api.js';
import { state, setSelected, normalizeBacktest, loadPortfolios } from '../state.js';
import { fmtPct, cls, todayStr, esc, datePart } from '../utils.js';
import { drawSparkline } from '../charts.js';

export function mount(el, ctx) {
  el.innerHTML = `
  <section class="glass card">
    <h2>💾 已保存的组合</h2>
    <p class="hint">保存在服务器，重启也不会丢。第一轮实验的 5 组 + 合并 ETF 已预置。
    每张卡片显示自创建锚点以来的收益与迷你走势；点“详情 / 回测”去回测实验室看完整曲线。</p>
    <div id="pf-status" class="status"></div>
    <div id="pf-grid" class="pf-grid"></div>
    <div id="pf-detail"></div>
  </section>`;

  const grid = el.querySelector('#pf-grid');
  const statusEl = el.querySelector('#pf-status');
  const detailEl = el.querySelector('#pf-detail');
  let cancelled = false;

  function cardHtml(p) {
    const top = [...p.holdings].sort((a, b) => b.weight - a.weight).slice(0, 5);
    return `
    <article class="pf-card glass" data-id="${esc(p.id)}">
      <div class="pf-head">
        <h3 class="pf-name">${esc(p.name)}</h3>
        <div class="dim small">⏱ 锚点 ${esc(p.created || '—')}${p.seed != null ? ' · 种子 ' + esc(String(p.seed)) : ''}</div>
      </div>
      <div class="pf-holdings">${top.map((h) =>
        `<span class="ticker-chip" data-ticker="${esc(h.symbol)}">${esc(h.symbol)}<span class="w">${fmtPct(h.weight)}</span></span>`).join('')}
        ${p.holdings.length > 5 ? `<span class="dim small">+${p.holdings.length - 5} 只</span>` : ''}</div>
      <div class="pf-spark"><canvas class="sparkline" data-id="${esc(p.id)}" aria-label="自锚点以来的走势迷你图"></canvas></div>
      <div class="pf-return"><span class="label">自锚点以来</span><span class="value" data-return-for="${esc(p.id)}">加载中…</span></div>
      <div class="pf-actions">
        <button class="btn small primary" data-act="open">详情 / 回测</button>
        <button class="btn small" data-act="rename">重命名</button>
        <button class="btn small ghost" data-act="delete">删除</button>
      </div>
    </article>`;
  }

  function renderGrid() {
    if (!state.portfolios.length) {
      grid.innerHTML = '<p class="dim">还没有保存的组合，去 <a href="#/dart">掷一把飞镖</a>吧。</p>';
      return;
    }
    grid.innerHTML = state.portfolios.map(cardHtml).join('');
    grid.querySelectorAll('.pf-card').forEach((card) => {
      const id = card.dataset.id;
      const p = state.portfolios.find((x) => x.id === id);
      if (!p) return;
      card.querySelector('[data-act="open"]').addEventListener('click', () => showDetail(p));
      card.querySelector('[data-act="rename"]').addEventListener('click', async () => {
        const name = prompt('新名字：', p.name);
        if (!name || name === p.name) return;
        try { await renamePortfolio(id, name); await loadPortfolios(); renderGrid(); loadSparklines(); }
        catch (e) { statusEl.textContent = '重命名失败：' + e.message; }
      });
      card.querySelector('[data-act="delete"]').addEventListener('click', async () => {
        if (!confirm('确定删除「' + p.name + '」吗？')) return;
        try {
          await deletePortfolio(id);
          await loadPortfolios();
          if (state.selected && state.selected.id === id) setSelected(null);
          renderGrid(); loadSparklines();
        } catch (e) { statusEl.textContent = '删除失败：' + e.message; }
      });
    });
  }

  function showDetail(p) {
    setSelected(p);
    const rows = [...p.holdings].sort((a, b) => b.weight - a.weight).map((h) =>
      `<tr><td><strong>${esc(h.symbol)}</strong></td><td>${esc(h.name)}</td><td class="num">${fmtPct(h.weight)}</td></tr>`).join('');
    detailEl.innerHTML = `
      <div class="group-box" style="margin-top:16px">
        <h4>${esc(p.name)}</h4>
        <div class="dim">⏱ 锚点 ${esc(p.created || '—')} · ${p.holdings.length} 只股票${p.note ? ' · ' + esc(p.note) : ''}</div>
        <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>代码</th><th>公司</th><th class="num">权重</th></tr></thead><tbody>${rows}</tbody></table></div>
        <div style="margin-top:12px"><a class="btn primary" href="#/backtest">🧪 在回测实验室打开（默认锚点 → 今天）</a></div>
      </div>`;
    detailEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /** Fetch anchor→today backtests two at a time; draw sparkline + return per card. */
  async function loadSparklines() {
    const queue = [...state.portfolios];
    const workers = [0, 1].map(async () => {
      while (queue.length && !cancelled) {
        const p = queue.shift();
        const anchor = datePart(p.createdAt);
        const retEl = grid.querySelector(`[data-return-for="${CSS.escape(p.id)}"]`);
        const canvas = grid.querySelector(`canvas[data-id="${CSS.escape(p.id)}"]`);
        if (!anchor || !retEl) continue;
        try {
          const res = await postBacktest({ holdings: p.holdings, start: anchor, end: todayStr() });
          if (cancelled) return;
          const bt = normalizeBacktest(res);
          const tr = bt.stats ? bt.stats.totalReturn : null;
          retEl.textContent = tr == null ? '—' : fmtPct(tr);
          retEl.classList.add(cls(tr));
          if (canvas && bt.curve && bt.curve.length > 1) drawSparkline(canvas, bt.curve.map((c) => c.value));
        } catch {
          if (!cancelled) { retEl.textContent = '—'; }
        }
      }
    });
    await Promise.all(workers);
  }

  renderGrid();
  loadSparklines();

  return () => { cancelled = true; };
}
