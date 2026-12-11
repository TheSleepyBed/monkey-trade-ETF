/**
 * views/docs.js — API & Docs page.
 *
 * mount(el, ctx) fetches /docs/API.md and renders it in-app with a small
 * built-in markdown renderer (headings, code blocks, tables, lists, links,
 * bold/italic/inline code — no dependency), lists the live REST endpoints
 * with "try it" links to the API, and tries /docs/ARCHITECTURE.md and
 * /docs/DEPLOY.md too (rendered if served, otherwise just listed).
 */
'use strict';

import { fetchText } from '../api.js';
import { esc } from '../utils.js';

const ENDPOINTS = [
  ['GET', '/api/universe', '纳斯达克 500 名单'],
  ['GET', '/api/history?symbol=AAPL&start=2026-01-01&end=2026-12-10', '单只股票 OHLCV 日线'],
  ['GET', '/api/quote?symbol=AAPL', '单只股票报价'],
  ['POST', '/api/draw', '随机抽签 + 排名配权（body: {groups, seed, groupSize}）'],
  ['GET', '/api/portfolios', '列出已保存组合'],
  ['POST', '/api/portfolios', '保存组合'],
  ['PUT', '/api/portfolios/:id', '重命名组合'],
  ['DELETE', '/api/portfolios/:id', '删除组合'],
  ['POST', '/api/backtest', '回测（body: {holdings, start, end}）'],
  ['GET', '/api/status', '数据最后更新时间'],
  ['POST', '/api/refresh', '手动刷新数据'],
  ['GET', '/api/health', '健康检查'],
];

/** Compact markdown renderer: headings, fenced code, tables, lists, links, emphasis. */
export function renderMarkdown(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const inline = (s) => {
    let t = esc(s);
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return t;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) { buf.push(lines[i]); i++; }
      i++;
      out.push(`<pre><code${lang ? ` data-lang="${esc(lang)}"` : ''}>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    const hm = line.match(/^(#{1,4})\s+(.*)$/);
    if (hm) { out.push(`<h${hm[1].length} class="md-h">${inline(hm[2])}</h${hm[1].length}>`); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const splitRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(splitRow(lines[i])); i++; }
      out.push('<div class="table-wrap"><table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>'
        + rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { items.push(inline(lines[i].replace(/^\s*[-*]\s+/, ''))); i++; }
      out.push('<ul class="md-list">' + items.map((x) => `<li>${x}</li>`).join('') + '</ul>');
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { items.push(inline(lines[i].replace(/^\s*\d+\.\s+/, ''))); i++; }
      out.push('<ol class="md-list">' + items.map((x) => `<li>${x}</li>`).join('') + '</ol>');
      continue;
    }
    if (/^\s*---+\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (line.trim() === '') { i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() !== '' && !lines[i].startsWith('#') && !lines[i].startsWith('```')) { para.push(lines[i]); i++; }
    out.push('<p class="md-p">' + inline(para.join(' ')) + '</p>');
  }
  return out.join('\n');
}

export function mount(el, ctx) {
  el.innerHTML = `
  <section class="glass card">
    <h2>📚 API 与文档</h2>
    <p class="hint">本应用的后端接口一览。GET 接口可以直接点开试用；POST 接口需要用
    curl 或类似工具发 JSON 请求（见下方 API 文档中的示例）。</p>
    <h3>实时接口</h3>
    <div class="table-wrap"><table><thead><tr><th>方法</th><th>路径</th><th>说明</th><th></th></tr></thead>
    <tbody>${ENDPOINTS.map(([m, p, d]) => {
      const tryHref = m === 'GET' ? p : null;
      return `<tr><td><strong>${m}</strong></td><td><code>${esc(p)}</code></td><td>${esc(d)}</td><td>${tryHref ? `<a class="btn small" href="${esc(tryHref)}" target="_blank" rel="noopener">试一试 ↗</a>` : '<span class="dim small">POST</span>'}</td></tr>`;
    }).join('')}</tbody></table></div>
    <h3>文档文件</h3>
    <div class="doc-links" id="doc-links">
      <a class="btn small" href="/docs/API.md" target="_blank" rel="noopener">API.md ↗</a>
      <a class="btn small" href="/docs/ARCHITECTURE.md" target="_blank" rel="noopener">ARCHITECTURE.md ↗</a>
      <a class="btn small" href="/docs/DEPLOY.md" target="_blank" rel="noopener">DEPLOY.md ↗</a>
    </div>
    <div id="docs-status" class="status">正在加载文档…</div>
    <div id="api-doc" class="md-body"></div>
    <div id="extra-docs"></div>
  </section>`;

  const statusEl = el.querySelector('#docs-status');
  (async () => {
    const apiMd = await fetchText('/docs/API.md');
    if (apiMd) {
      el.querySelector('#api-doc').innerHTML = renderMarkdown(apiMd);
      statusEl.textContent = '';
    } else {
      statusEl.textContent = 'API.md 尚未由后端提供（/docs/API.md 返回 404）。上方的接口表仍可直接试用。';
    }
    const extra = el.querySelector('#extra-docs');
    for (const [file, title] of [['/docs/ARCHITECTURE.md', '架构说明'], ['/docs/DEPLOY.md', '部署说明']]) {
      const md = await fetchText(file);
      if (md) {
        const sec = document.createElement('div');
        sec.innerHTML = `<h3>${title} <span class="dim small">(${esc(file)})</span></h3><div class="md-body">${renderMarkdown(md)}</div>`;
        extra.appendChild(sec);
      }
    }
  })();
  return () => {};
}
