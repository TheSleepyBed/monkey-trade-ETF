# Monkey Dart ETF — Architecture (v2)

## Overview

No build step. Node.js 18+ + Express backend serves the static frontend
from `public/` and proxies all market data server-side (the browser never
talks to Yahoo/Nasdaq directly — no CORS issues, no API key).

```
browser ──► Express (src/app.js) ──► routes (src/routes/*)
                                        │        │
                                        ▼        ▼
                                  services     data layer
                                  (draw,       (yahoo, universe,
                                   backtest,    cache)
                                   portfolios,
                                   refresh)
                                        │
                                        ▼
                                  logs/ + data/
                                  (portfolios.json,
                                   universe.json,
                                   cache/, logs/)
```

## Backend module map

| Module | Responsibility |
|---|---|
| `server.js` | Thin entry: log cleanup on startup, `listen(HOST:PORT)`, start background jobs. |
| `src/app.js` | Express assembly: JSON parsing, static `public/`, route mounting, 404 + error handler, `startBackgroundJobs()`. |
| `src/config.js` | Env config: `PORT` (3000), `HOST` (0.0.0.0), `CACHE_TTL_SECONDS` (300), `REFRESH_INTERVAL_MINUTES` (15), `LOG_RETENTION_DAYS` (365), `YAHOO_TIMEOUT_MS` (15000), `YAHOO_DISABLE_V7` (0). Paths derived from `__dirname`; no hardcoded localhost URLs or absolute paths. |
| `src/utils.js` | Shared helpers: `fetchJson` (timeout, throws `HTTP <status>`), `mapLimit`, `sleep`, date/ticker validation, `hashSeed` + `mulberry32` seeded RNG, Yahoo UA/hosts. |
| `src/logger.js` | Daily rotating JSON-lines logger to `logs/app-YYYY-MM-DD.log` (info/warn/error). `cleanupOldLogs()` deletes files older than `LOG_RETENTION_DAYS` (startup + daily); testable via `{ dryRun, logsDir, now }` options. |
| `src/data/yahoo.js` | Yahoo provider chain (see below) + history fetcher. Logs which provider served each quote; exposes `getYahooStats()`. |
| `src/data/universe.js` | Nasdaq-500 universe: live screener fetch + filtering (top 500 non-financial common stocks by market cap; excludes Finance, preferreds/units/notes, KSPI), bundled `data/universe.json` fallback, 24h in-memory cache, `getUniverseStatus()`. |
| `src/data/cache.js` | Quote TTL cache (in-memory, `CACHE_TTL_SECONDS`) + daily-bar cache (in-memory + `data/cache/` disk JSON). Hit/miss stats via `cacheStats()`. |
| `src/services/draw.js` | Pure draw/weight logic: `computeWeights(n)` (rank rule, 30% cap water-filling, n<4 equal-weight fallback), `rankGroup()` (market-cap + P/E composite), `pickGroups()` (seeded Fisher-Yates), `mergeGroups()`. Deterministic per seed. |
| `src/services/backtest.js` | Buy-and-hold backtest: `buildSeries()` (buy at close before window start), `runBacktest()` (curve, stats, contributions, QQQ/DIA benchmarks). Logic unchanged from v1. |
| `src/services/portfolioStore.js` | Portfolio CRUD persisted to `data/portfolios.json`. Every new portfolio gets `createdAt` (ISO time anchor) + legacy `created` date. |
| `src/services/refresh.js` | Background refresh (`setInterval`, `REFRESH_INTERVAL_MINUTES`): re-fetch universe (if 24h stale) + quotes for all cached symbols (TTL bypassed). `refreshAll({ manual })` powers `POST /api/refresh`; `getRefreshStatus()` feeds `/api/status`. |
| `src/routes/*.js` | One file per resource: `universe`, `history`, `quote`, `draw`, `portfolios`, `backtest`, `health`, `status`, `refresh`. Thin: validate, call a service, respond. |

## Yahoo provider chain (quotes)

First success wins; each step tries `query1`, then `query2`:

1. **v7 quote API** (`/v7/finance/quote`, batch) — first attempt. Currently
   returns HTTP 401 in this sandbox, so traffic normally falls through.
2. **v10 quoteSummary** (`/v10/finance/quoteSummary`, crumb + cookie,
   yfinance approach) — marketCap, trailing P/E, price.
3. **chart API** (`/v8/finance/chart`, `range=5d`) — price + name only.

Retries with exponential backoff on 429/5xx; 401 on quoteSummary forces a
fresh crumb + cookie. `YAHOO_DISABLE_V7=1` skips step 1 for testing.
History (daily bars) uses the chart API with the same host fallback.

## Data flow

- **Draw**: `POST /api/draw` → universe (cached 24h) → seeded shuffle →
  `fetchQuotes` (provider chain, cached) → `rankGroup` per group →
  `mergeGroups` → response. Market cap comes from the universe;
  P/E from Yahoo.
- **Backtest**: `POST /api/backtest` → `fetchHistory` per holding (chart
  API, memory + disk cache) → buy at close before `start` → portfolio
  curve + stats + per-holding contributions + QQQ/DIA benchmarks.
- **Refresh**: background interval + `POST /api/refresh` → `refreshAll()` →
  universe + cached-symbol quotes; results in `/api/status`.

## Persistence

- `data/portfolios.json` — saved portfolios (source of truth; survives restarts).
- `data/universe.json` — bundled universe snapshot (fallback).
- `data/cache/*.json` — fetched daily bars, keyed `<SYM>_<start>_<end>`.
- `logs/app-YYYY-MM-DD.log` — daily JSON-lines logs, kept `LOG_RETENTION_DAYS` (365).

## Frontend

No build step. Plain HTML/CSS/JS with ES modules, served statically from
`public/`. Entry: `public/index.html` (thin shell: sidebar + `<main id="view">`
mount point + hamburger/bottom nav for mobile) loads
`public/js/main.js` (`type="module"`), which runs a hash router
(`#/home`, `#/dart`, `#/backtest`, `#/charting`, `#/portfolios`, `#/docs`).

Styling: `public/css/style.css` — Apple Liquid Glass design (frosted-glass
cards, `backdrop-filter` blur, dark theme) plus the flowing Nasdaq-500 ticker
background, sidebar layout, portfolio-card grid, docs styles, and responsive
breakpoints (≤1100px tablet, ≤768px mobile: sidebar becomes off-canvas with
hamburger + fixed bottom nav; 44px touch targets; `overflow-x: hidden`).

| Module | Responsibility | API calls |
|---|---|---|
| `public/js/main.js` | Shell + hash router, sidebar nav, ticker background, last-updated + manual refresh button. Dynamically imports the charting view. | `GET /api/status`, `POST /api/refresh`, `GET /api/universe` (ticker bg) |
| `public/js/api.js` | Fetch wrapper for all REST calls (universe, history, quote, draw, portfolios, backtest, status, refresh). | all `/api/*` |
| `public/js/state.js` | App state (current view, portfolios, universe, selected symbol) + shape normalisation (handles `ticker`/`symbol`, `created`/`createdAt` variants). | — |
| `public/js/utils.js` | Formatting, dates, math helpers. | — |
| `public/js/charts.js` | TradingView Lightweight Charts wrapper (candle/line series, volume). Source: tradingview/lightweight-charts (CDN). | — |
| `public/js/indicators.js` | SMA/EMA/RSI/MACD/Bollinger math (formulas in header comment). | — |
| `public/js/stockModal.js` | Shared per-stock K-line modal (MA/Bollinger/volume/RSI/MACD). | `GET /api/history` |
| `public/js/views/home.js` | Home / intro page: the monkey-dart experiment and the app. Contains **no** code-download link or button. | — |
| `public/js/views/dart.js` | Draw page: groups 1–5, group size 2–30 (default 10), seed + random seed; shows the 30%/2% rule when size ≠ 10 and the equal-weight note for sizes 2–3 (backend `weightNote`); save drawn portfolio via API. | `POST /api/draw`, `POST /api/portfolios` |
| `public/js/views/backtest.js` | Backtest lab: presets (1M/3M/6M/1Y/YTD/2026-H2) + custom dates; equity curves portfolio vs QQQ vs DIA; total/annualised return, max drawdown, volatility, Sharpe, contributions. Defaults to portfolio `createdAt` anchor → today. | `POST /api/backtest` |
| `public/js/views/charting.js` | Charting page (dedicated module): candles + volume, symbol search over the Nasdaq-500 universe + QQQ/DIA, Daily/Weekly/Monthly timeframes, MA/EMA/Bollinger/RSI/MACD/ATR/Stochastic with editable periods, crosshair legend with OHLC values. Exports `mountCharting(el, ctx)` / `unmountCharting()`. | `GET /api/universe`, `GET /api/history` |
| `public/js/charting-indicators.js` | Pure indicator math + daily→weekly/monthly aggregation for the charting view. | — |
| `public/js/views/portfolios.js` | Saved-portfolio cards: responsive `auto-fill/minmax` grid, golden-ratio cards (`aspect-ratio: 1 / 1.618`) with name, anchor, top holdings + weights, since-anchor return, and a canvas sparkline (via `/api/backtest` from anchor); rename/delete/detail actions. | `GET /api/portfolios`, `POST /api/backtest`, `PUT/DELETE /api/portfolios/:id` |
| `public/js/views/docs.js` | API & Docs page: dependency-free Markdown renderer for `/docs/API.md` (+ ARCHITECTURE.md / DEPLOY.md when served), live endpoint table with GET “try it” links. | `GET /docs/*.md` |

Data flow (frontend): view `mount(el, ctx)` → `api.js` → REST → render into
`#view`; leaving a view calls its cleanup (charting unmounts Lightweight
Charts instances). Portfolios carry `createdAt` (time anchor); backtest and
portfolio detail default to anchor → today while still allowing custom ranges.
