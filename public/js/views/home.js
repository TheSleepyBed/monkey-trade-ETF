/**
 * views/home.js — Home / intro page.
 *
 * mount(el, ctx) renders the monkey-dart experiment intro: what it is,
 * how the random draw + market-cap/P/E rank weighting works, and how the
 * backtest compares against QQQ (Nasdaq-100) and DIA (Dow Jones).
 * Deliberately contains no file link or button of any kind.
 */
'use strict';

import { state } from '../state.js';
import { esc } from '../utils.js';

export function mount(el, ctx) {
  const count = state.universe.length || 500;
  el.innerHTML = `
  <section class="glass card">
    <h2>🐒 猴子飞镖 ETF</h2>
    <p class="hint">一只猴子向报纸上的股票列表掷飞镖，选出的组合能打败专业基金经理吗？
    这个经典的思想实验在这里变成了一个可以亲手运行的工具：从纳斯达克 500 只股票中
    纯随机抽签，按市值 + 市盈率综合排名分配权重，组成一只“猴子 ETF”，再用真实历史
    行情回测它，看看它和纳斯达克 100（QQQ）、道琼斯（DIA）比起来怎么样。</p>
    <div class="stats-grid">
      <div class="stat"><div class="label">股票池</div><div class="value">${esc(String(count))} 只</div><div class="sub">纳斯达克 500 · 非金融普通股</div></div>
      <div class="stat"><div class="label">已保存组合</div><div class="value">${esc(String(state.portfolios.length))} 个</div><div class="sub">第一轮实验的 5 组 + 合并 ETF 已预置</div></div>
      <div class="stat"><div class="label">对照基准</div><div class="value">QQQ / DIA</div><div class="sub">纳斯达克 100 / 道琼斯工业平均</div></div>
    </div>
    <div class="steps">
      <div class="step"><strong>1 · 掷飞镖</strong><p>选 1–5 组、每组 2–30 只股票和一个随机种子，纯随机抽取。种子相同，抽签结果完全相同，可以复现。</p></div>
      <div class="step"><strong>2 · 排名配权</strong><p>组内按市值 + 市盈率综合排名分配权重：排名越高权重越大。标准 10 只组权重约 5.91%–14.09%；自定义组数时权重上限 30%、下限 2%。</p></div>
      <div class="step"><strong>3 · 回测对比</strong><p>买入持有、不调仓，买在区间开始前一交易日收盘。看组合的累计收益曲线、总收益、年化收益、最大回撤、波动率、夏普比率和每只股票的贡献。</p></div>
      <div class="step"><strong>4 · 看个股</strong><p>点击任意持仓，查看日 K 线、成交量、MA、布林带、RSI 与 MACD。</p></div>
    </div>
    <div class="cta-row">
      <a class="btn primary" href="#/dart">🎯 去掷飞镖</a>
      <a class="btn" href="#/backtest">🧪 回测实验室</a>
      <a class="btn" href="#/portfolios">💾 已保存的组合</a>
    </div>
  </section>
  <section class="glass card">
    <h2>实验是怎么做的</h2>
    <p class="hint">每组股票先按市值与市盈率算一个综合排名：市值越大排名分越高，市盈率越低
    （越便宜）排名分越高，两者平均后排序。第 1 名权重最高，第 10 名最低。
    多组合并成一只 ETF 时，各组等权合并，重复出现的股票权重相加，因此合并后
    单只股票权重会被稀释，最低可至约 1%。</p>
    <p class="hint">回测使用分红调整后的日线收盘价。夏普比率按无风险利率 0 计算；
    回测不含手续费、滑点与税。市值与市盈率取自抽签时刻的最新值，存在前视偏差——
    这只是一个学习研究的工具，不构成投资建议。</p>
    <p class="hint dim small">数据：Yahoo Finance 日线（免 key）· 股票池：纳斯达克官方筛选器 ·
    图表：TradingView Lightweight Charts</p>
  </section>`;
  return () => {};
}
