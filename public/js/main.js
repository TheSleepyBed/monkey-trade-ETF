/**
 * main.js — app shell: router, sidebar, ticker background, status/refresh.
 *
 * Hash router: #/home, #/dart, #/backtest, #/charting, #/portfolios, #/docs.
 * Each view module exports mount(el, ctx); mount may return a cleanup
 * function, called when leaving the view.
 *
 * Charting is OWNED BY ANOTHER AGENT (public/js/views/charting.js):
 * it is loaded with a dynamic import() and mounted via its exported
 * mountCharting(el, ctx); unmountCharting() is called when leaving, if
 * exported. If the file is missing at runtime, a graceful placeholder is
 * shown instead of crashing.
 *
 * Key functions:
 *   navigate(route) — set location.hash
 *   render() — mount the current route's view
 *   buildTickerBg() — flowing Nasdaq-500 ticker background
 *   refreshStatus() — /api/status last-updated + POST /api/refresh button
 */
'use strict';

import { state, loadUniverse, loadPortfolios, defaultPortfolio, setSelected } from './state.js';
import { getStatus, postRefresh } from './api.js';
import { mount as mountHome } from './views/home.js';
import { mount as mountDart } from './views/dart.js';
import { mount as mountBacktest } from './views/backtest.js';
import { mount as mountPortfolios } from './views/portfolios.js';
import { mount as mountDocs } from './views/docs.js';
import { initStockModal, openStock } from './stockModal.js';

const ROUTES = {
  home: { title: '🏠 首页', mount: mountHome },
  dart: { title: '🎯 掷飞镖', mount: mountDart },
  backtest: { title: '🧪 回测实验室', mount: mountBacktest },
  portfolios: { title: '💾 已保存的组合', mount: mountPortfolios },
  docs: { title: '📚 API 与文档', mount: mountDocs },
  // charting is handled specially in render() (dynamic import).
  charting: { title: '📈 K 线图表', mount: null },
};
const NAV_ORDER = ['home', 'dart', 'backtest', 'charting', 'portfolios', 'docs'];

let currentRoute = null;
let currentCleanup = null;
let chartingUnmount = null;

export const ctx = {
  state,
  navigate: (route) => { location.hash = '#/' + route; },
  openStock,
};

function currentRouteName() {
  const m = location.hash.match(/^#\/([a-z]+)/);
  return ROUTES[m && m[1] ? m[1] : 'home'] ? (m ? m[1] : 'home') : 'home';
}

async function mountChartingView(el) {
  try {
    const mod = await import('./views/charting.js');
    if (typeof mod.mountCharting !== 'function') throw new Error('mountCharting not exported');
    const ret = mod.mountCharting(el, ctx);
    chartingUnmount = typeof mod.unmountCharting === 'function' ? mod.unmountCharting : null;
    return typeof ret === 'function' ? ret : null;
  } catch (e) {
    console.warn('[charting] module not available yet:', e.message);
    el.innerHTML = `
      <section class="glass card">
        <h2>📈 K 线图表</h2>
        <p class="hint">图表模块正在加载中…（charting module loading…）</p>
        <p class="hint">这个页面由独立的图表模块提供；如果这条提示一直存在，说明
        <code>public/js/views/charting.js</code> 尚未就绪。与此同时，
        任意股票的 K 线仍可在掷飞镖、回测与已保存组合里点击股票代码查看。</p>
        <a class="btn" href="#/dart">🎯 去掷飞镖</a>
      </section>`;
    return null;
  }
}

async function render() {
  const route = currentRouteName();
  // unmount previous view
  if (currentCleanup) { try { currentCleanup(); } catch { /* ignore */ } currentCleanup = null; }
  if (chartingUnmount) { try { chartingUnmount(); } catch { /* ignore */ } chartingUnmount = null; }
  currentRoute = route;
  document.querySelectorAll('.nav-link').forEach((a) =>
    a.classList.toggle('active', a.dataset.route === route));
  document.querySelectorAll('.bottom-nav a').forEach((a) =>
    a.classList.toggle('active', a.dataset.route === route));
  document.querySelector('#nav-title').textContent = ROUTES[route].title;
  const view = document.querySelector('#view');
  view.innerHTML = '';
  closeSidebar();
  if (route === 'charting') {
    currentCleanup = await mountChartingView(view);
  } else {
    try {
      const ret = ROUTES[route].mount(view, ctx);
      if (typeof ret === 'function') currentCleanup = ret;
    } catch (e) {
      view.innerHTML = `<section class="glass card"><h2>出错了</h2><p class="hint">加载「${ROUTES[route].title}」时出错：${e.message}</p></section>`;
    }
  }
  window.scrollTo({ top: 0 });
}

/* ---------------- flowing ticker background ---------------- */
function buildTickerBg() {
  const bg = document.querySelector('#ticker-bg');
  if (!bg) return;
  const pool = state.universe.length
    ? state.universe.map((u) => u.symbol)
    : ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL'];
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  const cols = Math.max(6, Math.floor(window.innerWidth / 110));
  bg.innerHTML = '';
  for (let c = 0; c < cols; c++) {
    const col = document.createElement('div');
    col.className = 'ticker-col';
    const items = [];
    for (let i = 0; i < 26; i++) items.push(shuffled[(c * 26 + i) % shuffled.length]);
    const half = items.map((t) => `<span>${t}</span>`).join('');
    col.innerHTML = half + half; // duplicate for seamless loop
    col.style.animationDuration = (70 + Math.random() * 70) + 's';
    col.style.animationDelay = (-Math.random() * 80) + 's';
    bg.appendChild(col);
  }
}

/* ---------------- sidebar status + refresh ---------------- */
async function refreshStatus() {
  const el = document.querySelector('#last-updated');
  const status = await getStatus();
  if (!status) {
    el.textContent = '数据更新时间：暂不可用（后端 /api/status 待上线）';
    return;
  }
  // Accept both shapes:
  //  v2 contract: { lastUpdated: { universe, quotes, cache } } (plain strings)
  //  refactored server: { universe: { lastUpdated }, quotes: {...}, serverTime, ... }
  const pick = (v) => (typeof v === 'string' ? v : (v && typeof v === 'object' ? (v.lastUpdated || v.updatedAt || null) : null));
  const lu = status.lastUpdated || {};
  const uni = pick(lu.universe) || pick(status.universe);
  const quo = pick(lu.quotes) || pick(status.quotes);
  const cache = pick(lu.cache) || pick(status.cache);
  const parts = [];
  if (uni) parts.push('股票池 ' + uni);
  if (quo) parts.push('行情 ' + quo);
  if (cache) parts.push('缓存 ' + cache);
  if (!parts.length && status.serverTime) parts.push('服务器时间 ' + status.serverTime);
  el.textContent = parts.length
    ? '最后更新：' + parts.join(' · ')
    : '最后更新：' + JSON.stringify(status).slice(0, 120);
}

function closeSidebar() {
  document.querySelector('#sidebar').classList.remove('open');
  document.querySelector('#sidebar-backdrop').classList.remove('open');
}

async function boot() {
  initStockModal();
  document.querySelector('#hamburger').addEventListener('click', () => {
    document.querySelector('#sidebar').classList.toggle('open');
    document.querySelector('#sidebar-backdrop').classList.toggle('open');
  });
  document.querySelector('#sidebar-backdrop').addEventListener('click', closeSidebar);
  document.querySelector('#refresh-btn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '🔄 刷新中…';
    try {
      await postRefresh();
      await loadUniverse();
      await loadPortfolios();
      buildTickerBg();
      await refreshStatus();
      await render();
    } catch (err) {
      document.querySelector('#last-updated').textContent = '手动刷新失败：' + err.message + '（后端 /api/refresh 待上线时属正常）';
    } finally {
      btn.disabled = false;
      btn.textContent = '🔄 手动刷新';
    }
  });

  const info = await loadUniverse();
  const chip = document.querySelector('#universe-chip');
  chip.textContent = info.count
    ? `股票池 · 纳斯达克500（${info.count} 只）${info.live ? ' · 实时' : ' · 本地快照 ' + (info.asOf || '')}`
    : '股票池加载失败（将用内置名单）';
  buildTickerBg();
  window.addEventListener('resize', buildTickerBg);
  await loadPortfolios();
  if (!state.selected) {
    const d = defaultPortfolio();
    if (d) setSelected(d);
  }
  refreshStatus();
  window.addEventListener('hashchange', render);
  await render();
}

document.addEventListener('DOMContentLoaded', boot);
