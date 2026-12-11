# Monkey Dart ETF — Deployment Guide (v2)

The app is a single Node.js process (Express, no build step, no database):
`npm install && npm start` → `http://localhost:3000`. Everything else in
this guide is a wrapper around that.

## Configuration

Copy `.env.example` to `.env` and adjust (all values have defaults):

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `HOST` | `0.0.0.0` | `0.0.0.0` = reachable from other machines; `127.0.0.1` = localhost only |
| `CACHE_TTL_SECONDS` | `300` | Quote cache TTL |
| `REFRESH_INTERVAL_MINUTES` | `15` | Background refresh interval |
| `LOG_RETENTION_DAYS` | `365` | Daily log files older than this are deleted |
| `YAHOO_TIMEOUT_MS` | `15000` | Per-request timeout for Yahoo/Nasdaq |
| `YAHOO_DISABLE_V7` | `0` | `1` skips the v7 quote API (test knob for the fallback chain) |

Persisted state lives in `data/` (portfolios + history cache) and `logs/`.
Back those two directories up; everything else is replaceable from the repo.

## Option A — plain Node

```bash
node --version   # Node 18+ (20 LTS recommended)
npm install
cp .env.example .env   # optional
npm start
# open http://<server-ip>:3000 — verify: curl http://localhost:3000/api/health
```

To keep it running after you log out, use `systemd` (below) or PM2
(Option B).

### systemd (Linux server)

Create `/etc/systemd/system/monkey-dart-etf.service`:

```ini
[Unit]
Description=Monkey Dart ETF
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/monkey-dart-etf-web
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOST=0.0.0.0
# EnvironmentFile=/opt/monkey-dart-etf-web/.env   # alternative to inline vars

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now monkey-dart-etf
sudo systemctl status monkey-dart-etf
curl http://localhost:3000/api/health
```

## Option B — PM2

```bash
npm install -g pm2
pm2 start server.js --name monkey-dart-etf --env production
pm2 save
pm2 startup   # follow the printed command to survive reboots
pm2 logs monkey-dart-etf
pm2 restart monkey-dart-etf   # after an update
```

With an ecosystem file (`ecosystem.config.js`, optional):

```js
module.exports = {
  apps: [{
    name: 'monkey-dart-etf',
    script: 'server.js',
    env: { NODE_ENV: 'production', PORT: 3000, HOST: '0.0.0.0' },
  }],
};
```

## Option C — Docker

```bash
cp .env.example .env   # optional
docker compose up -d --build
curl http://localhost:3000/api/health
docker compose logs -f app
docker compose down        # stop (data/ and logs/ persist on the host)
```

Notes:
- The image is `node:20-alpine`, runs as the non-root `node` user, and has
  a `HEALTHCHECK` on `/api/health`.
- `data/` and `logs/` are mounted as volumes, so portfolios, history cache
  and logs survive container rebuilds and `docker compose down`.
- Or run the image directly:
  `docker build -t monkey-dart-etf:v2 . && docker run -d -p 3000:3000 -v ./data:/app/data -v ./logs:/app/logs monkey-dart-etf:v2`

## Behind a reverse proxy (Nginx / Caddy)

Run the app on `127.0.0.1:3000` (`HOST=127.0.0.1` in `.env`) and proxy to it.
No WebSocket or special headers are needed; plain HTTP proxying suffices.

### Nginx

```nginx
server {
    listen 80;
    server_name etf.example.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Backtests can take 10-30s on a cold cache; don't time out early.
        proxy_read_timeout 120s;
    }
}
```

For HTTPS, terminate TLS in Nginx (e.g. `certbot --nginx`) and keep the
app on plain HTTP behind it.

### Caddy

```caddyfile
etf.example.com {
    reverse_proxy 127.0.0.1:3000
}
```
Caddy handles HTTPS automatically.

## Firewall / port notes

- The app itself only needs **outbound** HTTPS (443) to Yahoo Finance
  (`query1/query2.finance.yahoo.com`, `fc.yahoo.com`) and Nasdaq
  (`api.nasdaq.com`). No inbound ports besides the one you serve on.
- Open **inbound** only the port you serve: `3000` directly, or `80`/`443`
  if behind Nginx/Caddy (and then bind the app to `127.0.0.1` so it is not
  reachable directly). Example (UFW):
  ```bash
  sudo ufw allow 80/tcp
  sudo ufw allow 443/tcp
  sudo ufw enable
  ```
- If the server is on a LAN and you want colleagues to reach it directly,
  keep `HOST=0.0.0.0` and open `PORT` in the host firewall; otherwise
  prefer the reverse-proxy setup above.

## Updating

```bash
cd /opt/monkey-dart-etf-web   # or wherever you deployed it
git pull                      # or copy the new files over
npm install                   # picks up any dependency changes
npm test                      # syntax + weight-rule self-check
# Plain Node/systemd: sudo systemctl restart monkey-dart-etf
# PM2:                pm2 restart monkey-dart-etf
# Docker:             docker compose up -d --build
curl http://localhost:3000/api/health
curl http://localhost:3000/api/status | head -c 600
```

`data/portfolios.json` and `data/cache/` are never overwritten by an
update (they are runtime state, not code). Keep a backup of `data/` before
major updates.

## Health & monitoring

- `GET /api/health` → `{ "ok": true }` (Docker healthcheck target).
- `GET /api/status` → uptime, universe freshness, quote provider counts,
  cache stats, last refresh run. Check `universe.live` and
  `quotes.servedBy` if quotes look stale.
- Logs: `logs/app-YYYY-MM-DD.log` (JSON lines, one file per day, kept
  `LOG_RETENTION_DAYS`). Grep for `"level":"warn"` / `"level":"error"` or
  for `"provider fallback"` to see Yahoo fallbacks.
