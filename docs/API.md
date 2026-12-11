# Monkey Dart ETF — API Reference (v2)

Base URL: `http://localhost:3000` (or `HOST:PORT` from the environment).
All responses are JSON. Errors are `{ "error": "<message>" }` with an HTTP
status code (see *Error codes* below).

## Endpoints

### GET /api/health
Liveness probe (also the Docker `HEALTHCHECK` target).

```json
{ "ok": true, "time": "2026-12-11T06:00:00.000Z" }
```

### GET /api/universe
The Nasdaq-500 stock pool: top 500 non-financial common stocks by market
cap, from the live Nasdaq screener API, falling back to the bundled snapshot
`data/universe.json` when the live fetch fails.

```json
{
  "as_of": "2026-12-11",
  "source": "Nasdaq official stock screener API (...) — live",
  "count": 500,
  "tickers": [{ "ticker": "AAPL", "company": "Apple Inc. Common Stock", "marketCap": 4961141612980 }],
  "live": true
}
```

### GET /api/history?symbol=AAPL&start=2026-01-01&end=2026-12-10
Daily OHLCV bars (adjusted closes, dividends/splits included) for one symbol.
Bars are cached in memory and in `data/cache/`, so repeat requests are instant.

```json
{
  "symbol": "AAPL", "start": "2026-01-01", "end": "2026-12-10", "count": 245,
  "bars": [{ "date": "2026-01-02", "open": 1, "high": 1, "low": 1, "close": 1, "adjClose": 1, "volume": 1 }]
}
```

### GET /api/quote?symbol=AAPL
Single-symbol quote (v2 contract) — flat object:

```json
{ "symbol": "AAPL", "marketCap": 4961722695680, "pe": 39.43, "name": "Apple Inc.", "price": 341.43, "provider": "quoteSummary:https://query1.finance.yahoo.com" }
```

### GET /api/quote?symbols=AAPL,MSFT
Batch market-cap / trailing-P/E / price lookup (max 100 symbols, v1 shape).
Each quote carries a `provider` field naming the Yahoo endpoint that served
it — `v7:<host>`, `quoteSummary:<host>`, `chart:<host>`, or `cache` for a
TTL-cache hit — so you can see the fallback chain in action (see
*Provider chain*).

```json
{
  "quotes": {
    "AAPL": { "marketCap": 4961722695680, "pe": 39.43, "name": "Apple Inc.", "price": 341.43, "provider": "quoteSummary:https://query1.finance.yahoo.com" }
  }
}
```
A symbol all providers fail for returns `{ marketCap: null, pe: null, name: null, price: null, provider: null, error: "all Yahoo providers failed" }`.

### POST /api/draw
Draw random groups from the universe.

Request:
```json
{ "groups": 5, "seed": "20261211", "groupSize": 10 }
```
- `groups` — 1–5 (default 5, clamped).
- `seed` — any string; same seed → identical draw (default: current timestamp).
- `groupSize` — 2–30 (default 10). Out of range → 400.

Response (`groups` is the array of ranked groups, as in v1):
```json
{
  "seed": "20261211", "groupCount": 5, "groupSize": 10, "universeCount": 500,
  "groups": [[{ "ticker": "INTU", "company": "...", "marketCap": 73589628928, "pe": 15.9, "rank": 1, "weight": 0.1409 }]],
  "merged": [{ "ticker": "INTU", "company": "...", "marketCap": 73589628928, "pe": 15.9, "rank": 1, "weight": 0.0282 }],
  "weightNote": null, "equalFallback": false
}
```
`merged` is the merged ETF: equal weight per group, duplicate tickers summed.
For `groupSize < 4`, `equalFallback` is `true` and `weightNote` explains the
equal-weight fallback (see *Weight rule*).

### GET /api/portfolios
List all saved portfolios.

### POST /api/portfolios
Save a portfolio. Returns 201 with the created portfolio, including its
`createdAt` ISO timestamp (the time anchor) and legacy `created` date.

```json
// Request
{ "name": "My ETF", "holdings": [{ "ticker": "AAPL", "weight": 0.5 }], "seed": "20261211", "groups": 5, "note": "" }
// Response (201)
{ "id": "p-...", "name": "My ETF", "seed": "20261211", "groups": 5, "note": "",
  "created": "2026-12-11", "createdAt": "2026-12-11T06:00:00.000Z",
  "holdings": [{ "ticker": "AAPL", "company": "AAPL", "marketCap": null, "pe": null, "rank": null, "weight": 0.5 }] }
```

### PUT /api/portfolios/:id
Rename / re-note a portfolio. Body: `{ "name": "...", "note": "..." }` (both optional).

### DELETE /api/portfolios/:id
Deletes the portfolio. Returns `{ "deleted": "<id>" }`.

### POST /api/backtest
Buy-and-hold backtest vs QQQ (Nasdaq-100) and DIA (Dow Jones). Buys at the
adjusted close on the last trading day before `start`; no rebalancing;
adjusted closes include dividends; Sharpe uses risk-free rate 0.

```json
// Request
{ "holdings": [{ "ticker": "AAPL", "weight": 0.5 }], "start": "2026-07-01", "end": "2026-12-10" }
// Response
{
  "start": "2026-07-01", "end": "2026-12-10", "buyDate": "2026-06-30",
  "portfolio": { "curve": [{ "date": "2026-06-30", "value": 100 }], "stats": { "totalReturn": 0.024, "annualizedReturn": 0.05, "maxDrawdown": -0.1, "volatility": 0.2, "sharpe": 0.25, "tradingDays": 115 }, "holdings": 46 },
  "benchmarks": { "QQQ": { "symbol": "QQQ", "buyDate": "2026-06-30", "curve": [], "stats": {} }, "DIA": {} },
  "contributions": [{ "ticker": "AAPL", "weight": 0.02, "stockReturn": 0.1, "contribution": 0.002 }],
  "warnings": [],
  "note": "Buy-and-hold from the close before the start date; ..."
}
```
Holdings with no price data are excluded and listed in `warnings` (their
weights are renormalized over the usable holdings).

### GET /api/status
Operational snapshot: uptime, config, universe freshness, quote provider
counts, cache stats, last refresh run.

```json
{
  "ok": true, "serverTime": "...", "startedAt": "...", "uptimeSeconds": 3600,
  "config": { "port": 3000, "host": "0.0.0.0", "cacheTtlSeconds": 300, "refreshIntervalMinutes": 15, "logRetentionDays": 365, "yahooTimeoutMs": 15000, "yahooDisableV7": false },
  "universe": { "lastUpdated": "...", "source": "...", "live": true, "count": 500 },
  "quotes": { "servedBy": { "quoteSummary:https://query1.finance.yahoo.com": 50 }, "lastUpdated": "...", "lastProvider": "quoteSummary:https://query1.finance.yahoo.com" },
  "cache": { "quotes": { "entries": 50, "hits": 0, "misses": 50, "ttlSeconds": 300 }, "history": { "memoryEntries": 12, "diskFiles": 12 } },
  "refresh": { "lastRunAt": "...", "lastResult": {}, "intervalMinutes": 15, "universe": {} }
}
```

### POST /api/refresh
Manual refresh: re-fetch the universe and re-fetch quotes for every symbol
currently in the quote cache (TTL bypassed). Returns a summary:

```json
{ "manual": true, "startedAt": "...", "universe": { "live": true, "count": 500, "asOf": "2026-12-11" }, "quotesCached": 50, "quotesRefreshed": 50, "providers": ["quoteSummary:https://query1.finance.yahoo.com"], "durationMs": 1234, "ok": true }
```

## Weight rule

Groups are ranked by a market-cap + P/E composite (see
`src/services/draw.js`); rank 1 is the best. Weights per rank:

- **groupSize 10** (default): base 5% each + remaining 50% by rank,
  proportional to (11 − rank). Rank 1 ≈ 14.09%, rank 10 ≈ 5.91%.
- **Custom n (2–30)**: base 2% each + remaining (100% − 2n)% by rank,
  proportional to (n+1 − rank), then iteratively capped at 30% with the
  surplus redistributed to uncapped holdings (2% floor respected).
- **n < 4**: a 30% cap can sum to at most n×30% < 100% (60% for n=2, 90%
  for n=3), so the rule falls back to **equal weights (100/n each)** and
  the draw response carries `equalFallback: true` plus a `weightNote`
  explaining why. Equal weights deliberately exceed the 30% cap here —
  the cap and a 100% sum cannot both hold, and the 100% sum wins.

## Provider chain

Quotes are fetched server-side through this chain (first success wins;
each step tries `query1.finance.yahoo.com`, then `query2`):

1. **v7 quote API** (`/v7/finance/quote`, batch) — first attempt, as required.
   Currently returns HTTP 401 Unauthorized in many environments, so
   requests normally fall through.
2. **v10 quoteSummary** (`/v10/finance/quoteSummary`, crumb + cookie, the
   yfinance approach) — carries marketCap, trailing P/E, price.
3. **chart API** (`/v8/finance/chart`, `range=5d`) — last resort; price +
   name only (no marketCap/P/E).

Retries use exponential backoff on 429/5xx. A 401 from quoteSummary forces
a fresh crumb + cookie and retries. Every served quote is logged at info
level with its provider, and provider counts appear in `/api/status`.

To verify the fallbacks end-to-end, run with v7 disabled:

```bash
YAHOO_DISABLE_V7=1 npm start
curl "http://localhost:3000/api/quote?symbols=AAPL"
# -> provider should be "quoteSummary:https://query1.finance.yahoo.com"
```

History (daily bars) always uses the chart API with query1 → query2
fallback, cached in memory + `data/cache/`.

## Data models

- **Universe member**: `{ ticker, company, marketCap }`
- **Holding**: `{ ticker, company, marketCap, pe, rank, weight }`
  (`weight` is a fraction, e.g. `0.1409` = 14.09%)
- **Portfolio**: `{ id, name, seed, groups, note, created, createdAt, holdings }`
- **Bar**: `{ date, open, high, low, close, adjClose, volume }`

## Error codes

| Status | Meaning |
|---|---|
| 400 | Bad input: invalid symbol, invalid `start`/`end`, missing `name`/`holdings`, `groupSize` out of 2–30 |
| 404 | Portfolio not found (`PUT`/`DELETE /api/portfolios/:id`); unknown `/api/*` path |
| 500 | Draw/backtest/internal failure (message in `error`) |
| 502 | Upstream fetch failed: no history for a symbol, or no usable holdings for a backtest |
