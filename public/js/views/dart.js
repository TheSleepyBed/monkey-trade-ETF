/**
 * views/dart.js — Monkey dart page: draw portfolios.
 *
 * mount(el, ctx) renders the draw controls and results.
 * Controls: number of groups (1–5), group size (2–30 stocks, default 10),
 * seed input + random-seed button. When group size ≠ 10 the weight rule
 * shown is max 30% / min 2%; for group size 2 or 3 an equal-weight note is
 * shown (the 30% cap cannot reach 100% with so few stocks) and the
 * backend's weightNote, when returned, is displayed verbatim.
 * A drawn portfolio can be named and saved via POST /api/portfolios.
 */
'use strict';

import { postDraw, savePortfolio } from '../api.js';
import { state, setSelected, normalizeDraw, loadPortfolios } from '../state.js';
import { fmtPct, fmtMoney, esc } from '../utils.js';
import { openStock } from '../stockModal.js';

export function mount(el, ctx) {
  el.innerHTML = `
  <section class="glass card">
    <h2>🎯 掷飞镖</h2>
    <p class="hint">纯随机抽取：组内按<span class="hl">市值 + 市盈率</span>综合排名分配权重。
    标准 10 只组权重约 5.91%–14.09%；多组合并成 ETF 后，单只股票权重会被稀释（最低可至约 1%）。</p>
    <div class="controls">
      <label>组数
        <select id="groups-select">
          <option value="1">1 组</option><option value="2">2 组</option>
          <option value="3">3 组</option><option value="4">4 组</option>
          <option value="5" selected>5 组</option>
        </select>
      </label>
      <label>每组股票数（2–30）
        <span class="size-row">
          <input id="group-size-range" type="range" min="2" max="30" step="1" value="10" aria-label="每组股票数滑块">
          <input id="group-size-input" type="number" min="2" max="30" step="1" value="10" inputmode="numeric" aria-label="每组股票数">
        </span>
      </label>
      <label>随机种子
        <input id="seed-input" type="text" inputmode="numeric" placeholder="留空 = 真随机">
      </label>
      <button id="draw-btn" class="btn primary">🎯 掷飞镖</button>
      <button id="random-seed-btn" class="btn ghost" title="换一个随机种子">🎲 随机种子</button>
    </div>
    <div id="weight-rule" class="rule-box"></div>
    <div id="equal-note" class="rule-box warn hidden"></div>
    <div id="draw-status" class="status"></div>
    <div id="draw-result"></div>
  </section>`;

  const groupsSel = el.querySelector('#groups-select');
  const sizeRange = el.querySelector('#group-size-range');
  const sizeInput = el.querySelector('#group-size-input');
  const seedInput = el.querySelector('#seed-input');
  const ruleBox = el.querySelector('#weight-rule');
  const equalNote = el.querySelector('#equal-note');
  const statusEl = el.querySelector('#draw-status');
  const resultEl = el.querySelector('#draw-result');

  function groupSize() {
    return Math.max(2, Math.min(30, parseInt(sizeInput.value, 10) || 10));
  }
  function renderRules() {
    const n = groupSize();
    sizeRange.value = String(n);
    sizeInput.value = String(n);
    if (n === 10) {
      ruleBox.innerHTML = '权重规则：标准 10 只组，权重 5%–30%（第 1 名约 14.09%，第 10 名约 5.91%，组内权重和 100%）。';
    } else {
      ruleBox.innerHTML = '权重规则：自定义组数（每组 ' + n + ' 只），权重上限 <strong>30%</strong>、下限 <strong>2%</strong>，组内权重和 100%。';
    }
    if (n === 2 || n === 3) {
      equalNote.classList.remove('hidden');
      equalNote.textContent = '注意：每组只有 ' + n + ' 只股票时，30% 的权重上限加起来到不了 100%，因此本组使用等权分配（每只 ' + (100 / n).toFixed(1) + '%）。';
    } else {
      equalNote.classList.add('hidden');
      equalNote.textContent = '';
    }
  }
  sizeRange.addEventListener('input', renderRules);
  sizeInput.addEventListener('change', renderRules);
  renderRules();

  el.querySelector('#random-seed-btn').addEventListener('click', () => {
    seedInput.value = String(Math.floor(Math.random() * 1e9));
  });

  function holdingChips(holdings) {
    return `<div class="chip-row">${holdings.map((h) =>
      `<span class="ticker-chip" data-ticker="${esc(h.symbol)}" title="${esc(h.name)}">${esc(h.symbol)}<span class="w">${fmtPct(h.weight)}</span></span>`).join('')}</div>`;
  }
  function groupCard(g, idx) {
    const rows = g.map((h) => `<tr data-ticker="${esc(h.symbol)}"><td><strong>${esc(h.symbol)}</strong></td><td>${esc(h.name)}</td><td class="num">${fmtMoney(h.marketCap)}</td><td class="num">${h.pe != null ? h.pe.toFixed(2) : '—'}</td><td class="num">${h.rank ?? '—'}</td><td class="num">${fmtPct(h.weight)}</td></tr>`).join('');
    const n = groupSize();
    return `<div class="group-box"><h4>第 ${idx + 1} 组（${g.length} 只）</h4>
      <div class="dim">综合排名按市值 + 市盈率，权重 ${n === 10 ? '5%–30%' : '上限 30% / 下限 2%'}${(n === 2 || n === 3) ? ' · 等权分配' : ''}</div>
      <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>代码</th><th>公司</th><th class="num">市值</th><th class="num">市盈率</th><th class="num">排名</th><th class="num">权重</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }

  el.querySelector('#draw-btn').addEventListener('click', async () => {
    const groups = parseInt(groupsSel.value, 10);
    const size = groupSize();
    let seed = seedInput.value.trim();
    if (!seed) { seed = String(Math.floor(Math.random() * 1e9)); seedInput.value = seed; }
    const btn = el.querySelector('#draw-btn');
    btn.disabled = true;
    statusEl.textContent = '🎲 飞镖飞行中…正在拉取市值与市盈率并排名…';
    statusEl.classList.remove('err');
    try {
      const data = await postDraw({ groups, seed, groupSize: size });
      const draw = normalizeDraw(data);
      state.currentDraw = draw;
      const weights = draw.merged.map((h) => h.weight);
      resultEl.innerHTML = `
        <div class="merged-box"><h4>🎯 合并 ETF · ${draw.merged.length} 只股票（${draw.groupCount} 组等权合并）</h4>
          <div class="dim">种子 ${esc(String(draw.seed))} · 股票池 ${draw.universeCount ?? '—'} 只${weights.length ? ` · 合并后单只权重 ${fmtPct(Math.min(...weights))}–${fmtPct(Math.max(...weights))}` : ''}</div>
          ${draw.weightNote ? `<div class="rule-box warn" style="margin-top:10px">${esc(draw.weightNote)}</div>` : ''}
          ${holdingChips(draw.merged)}
          <div style="margin-top:12px; display:flex; gap:8px; flex-wrap:wrap; align-items:center">
            <label style="display:flex; flex-direction:column; gap:4px; font-size:13px; color:var(--muted)">组合名字
              <input id="save-name-input" type="text" value="猴子飞镖 合并ETF（种子 ${esc(String(draw.seed))}）">
            </label>
            <button class="btn primary" id="save-draw-btn">💾 保存这个组合</button>
            <button class="btn" id="bt-draw-btn">🧪 回测这个组合</button>
          </div></div>
        <div class="group-grid">${draw.groups.map((g, i) => groupCard(g, i)).join('')}</div>`;
      statusEl.textContent = `完成：种子 ${draw.seed}，${draw.groupCount} 组 × ${size} 只，共 ${draw.merged.length} 只不同股票。`;
      resultEl.querySelector('#save-draw-btn').addEventListener('click', async () => {
        const name = resultEl.querySelector('#save-name-input').value.trim();
        if (!name) { statusEl.textContent = '请先给组合起个名字。'; return; }
        try {
          await savePortfolio({ name, holdings: draw.merged, seed: draw.seed, groups: draw.groupCount, note: '网页端掷飞镖生成' });
          await loadPortfolios();
          statusEl.textContent = '已保存：' + name;
        } catch (e) { statusEl.textContent = '保存失败：' + e.message; statusEl.classList.add('err'); }
      });
      resultEl.querySelector('#bt-draw-btn').addEventListener('click', () => {
        setSelected({ name: `合并 ETF（种子 ${draw.seed}）`, holdings: draw.merged });
        location.hash = '#/backtest';
      });
      resultEl.querySelectorAll('[data-ticker]').forEach((n) =>
        n.addEventListener('click', () => openStock(n.dataset.ticker)));
    } catch (e) {
      statusEl.textContent = '掷飞镖失败：' + e.message;
      statusEl.classList.add('err');
    } finally { btn.disabled = false; }
  });

  return () => {};
}
