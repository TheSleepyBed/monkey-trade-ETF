# 猴子飞镖 ETF · Monkey Dart ETF（独立运行版 v2）

从纳斯达克 500 中随机掷出 ETF 组合、在线保存、任意区间回测、查看个股 K 线与技术指标的完整前后端项目。
无构建步骤：Node.js + Express 后端 + 原生 HTML/CSS/JS 前端。

## 快速开始

```bash
node --version   # 需要 Node 18+（推荐 Node 20 LTS）
npm install
npm start
# 打开 http://localhost:3000
```

也可以用 Docker（见 [docs/DEPLOY.md](docs/DEPLOY.md)）：

```bash
docker compose up -d --build
```

## 功能

- **🎯 掷飞镖**：选组数（每组默认 10 只，可选 2–30 只）与随机种子，从纳斯达克 500 股票池纯随机抽取；
  组内按市值 + 市盈率综合排名分配权重（第 1 名约 14.09%，第 10 名约 5.91%，
  每组权重和 100%）。**5%–30% 的权重区间只适用于每组 10 只内部**，多组合并成 ETF 后
  单只权重会被稀释（最低约 1%）。
- **💾 在线保存**：组合保存在服务器 `data/portfolios.json`，支持重命名、删除，重启不丢失。
  第一轮实验的 5 组 + 合并 ETF 已预置。每个组合都有 `createdAt` 时间锚点（ISO 时间戳）。
- **🧪 回测实验室**：任意时间区间（预设：近 1/3/6 月、近 1 年、今年以来、2026 下半年，或自定义），
  给出组合 vs 纳斯达克 100（QQQ）vs 道琼斯（DIA）的累计收益曲线，
  以及总收益、年化收益、最大回撤、波动率、夏普比率和个股贡献明细。
  买入持有、不调仓，买在区间开始前一交易日收盘。
- **📈 个股详情**：点击任意持仓，查看 TradingView Lightweight Charts 渲染的日 K 线、
  成交量、MA20/MA60、布林带、RSI(14)、MACD(12,26,9)。
- **🔄 后台刷新**：每 15 分钟（可配）自动刷新股票池与已缓存的行情，`GET /api/status` 可查看
  各数据源的最后更新时间；`POST /api/refresh` 可手动触发刷新。
- **🌊 界面**：Apple 液态玻璃设计，背景是纳斯达克 500 股票代号的流动长河。

## 权重规则

组内按综合排名（市值 + 市盈率）分配权重，`POST /api/draw` 接受 `groupSize`（2–30，默认 10）：

| 组大小 n | 规则 |
|---|---|
| n = 10（默认） | 每只基础 5%，剩余 50% 按排名分配，与排名 (11 − rank) 成正比。第 1 名 ≈ 14.09%，第 10 名 ≈ 5.91% |
| n ≠ 10（2–30） | 每只基础 2%，剩余 100% − n×2% 按排名分配，与 (n+1 − rank) 成正比；单只上限 30%，超出的部分迭代重分给未触顶的持仓（保底 2%） |
| n < 4 | 30% 上限下最多只能凑到 n×30% < 100%（n=2 时 60%，n=3 时 90%），因此**回退到等权**（每只 100/n），响应中 `equalFallback: true` 并附 `weightNote` 说明原因 |

实现见 `src/services/draw.js`（`computeWeights`），自检：`npm test` 会验证 n=2/4/10/30 的权重和均为 100%。

## 数据来源（全部免费，无需 API key）

| 数据 | 来源 |
|---|---|
| 股票池 | 纳斯达克官方筛选器 API（`api.nasdaq.com/api/screener/stocks`），实时取前 500 只非金融普通股；失败时用内置快照 `data/universe.json`（2026-12-11） |
| 行情 / 市值 / 市盈率 | Yahoo Finance（`query1/query2.finance.yahoo.com`），日线为分红调整价 |

行情首次拉取后会缓存在内存与 `data/cache/`，重复回测结果完全一致。

### Yahoo 行情提供方链路（先成功者胜，每步先 query1 再 query2）

1. **v7 quote API**（`/v7/finance/quote`，可批量）—— 第一选择。注意：截至 2026-12-11，
   该接口在许多环境返回 HTTP 401 Unauthorized，因此请求通常会落到下一级。
2. **v10 quoteSummary**（`/v10/finance/quoteSummary`，crumb + cookie，与 yfinance 同款做法）——
   提供市值、市盈率、现价。
3. **chart API**（`/v8/finance/chart`，`range=5d`）—— 最后兜底；只有现价与名称（无市值/市盈率）。

429/5xx 会指数退避重试；quoteSummary 遇到 401 会强制刷新 crumb 后重试。
每次请求由哪个提供方服务都会记入日志（info 级），并汇总在 `GET /api/status` 的
`quotes.servedBy` 中；`GET /api/quote` 的每个报价也带有 `provider` 字段。

验证兜底链路（跳过 v7）：

```bash
YAHOO_DISABLE_V7=1 npm start
curl "http://localhost:3000/api/quote?symbols=AAPL"   # provider 应为 quoteSummary:...
```

## 环境变量

复制 `.env.example` 为 `.env` 后修改（都有默认值，不配也能跑）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 绑定地址；`0.0.0.0` 可供局域网/其他机器访问，`127.0.0.1` 仅本机 |
| `CACHE_TTL_SECONDS` | `300` | 行情缓存 TTL（秒） |
| `REFRESH_INTERVAL_MINUTES` | `15` | 后台刷新间隔（分钟） |
| `LOG_RETENTION_DAYS` | `365` | 日志保留天数，超期自动删除 |
| `YAHOO_TIMEOUT_MS` | `15000` | Yahoo/Nasdaq 请求超时（毫秒） |
| `YAHOO_DISABLE_V7` | `0` | 设为 `1` 跳过 v7 quote API（测试兜底用） |

## 日志

- 日志文件：`logs/app-YYYY-MM-DD.log`，每天一个文件，每行一条 JSON
  （`{"ts","level","msg",...}`），级别 info/warn/error。
  记录服务器启动、掷飞镖、回测、提供方兜底/错误、缓存刷新、组合增删改。
- 保留：启动时及每天一次，删除超过 `LOG_RETENTION_DAYS`（默认 365 天）的日志文件。
  清理函数 `cleanupOldLogs()` 在 `src/logger.js` 中，支持 `dryRun` 试运行（见 [docs/DEPLOY.md](docs/DEPLOY.md)）。

## 接口一览

完整说明见 [docs/API.md](docs/API.md)。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/universe` | 纳斯达克 500 名单（实时或内置快照） |
| GET | `/api/history?symbol=AAPL&start=2026-01-01&end=2026-12-10` | 单只股票 OHLCV 日线 |
| GET | `/api/quote?symbols=AAPL,MSFT` | 批量市值 / 市盈率 / 现价（含 `provider` 字段） |
| POST | `/api/draw` `{groups, seed, groupSize}` | 随机抽签 + 排名配权 |
| GET/POST/PUT/DELETE | `/api/portfolios` | 组合的增删改查 |
| POST | `/api/backtest` `{holdings:[{ticker, weight}], start, end}` | 回测（含 QQQ / DIA 对照） |
| GET | `/api/health` | 健康检查 |
| GET | `/api/status` | 运行状态：各数据源最后更新时间、缓存统计、提供方统计 |
| POST | `/api/refresh` | 手动刷新股票池 + 已缓存行情 |

## 依赖

- `express`（唯一运行时依赖）
- 图表：TradingView Lightweight Charts（Apache-2.0，CDN 引入）
- 技术指标（SMA/EMA/RSI/MACD/布林带）在前端 `public/app.js` 中本地计算

## 目录结构

```
monkey-dart-etf-web-v2/
├── server.js            # 入口（仅启动监听 + 后台任务）
├── src/
│   ├── app.js           # Express 组装
│   ├── config.js        # 环境变量配置
│   ├── logger.js        # 日志 + 日志清理
│   ├── utils.js         # fetch/日期/随机种子等公共工具
│   ├── data/
│   │   ├── yahoo.js     # Yahoo 提供方链路 + 行情
│   │   ├── universe.js  # 纳斯达克 500 股票池
│   │   └── cache.js     # 行情 TTL 缓存 + 日线磁盘缓存
│   ├── services/
│   │   ├── draw.js      # 抽签 + 权重规则
│   │   ├── backtest.js  # 回测计算
│   │   ├── portfolioStore.js  # 组合持久化
│   │   └── refresh.js   # 后台刷新任务
│   └── routes/          # 每个资源一个文件（universe/history/quote/draw/…)
├── scripts/
│   └── verify-weights.js  # 权重规则 + 抽签确定性自检（npm test 调用）
├── docs/
│   ├── API.md           # 接口文档
│   ├── ARCHITECTURE.md  # 架构与模块说明
│   └── DEPLOY.md        # 部署：Node / PM2 / Docker / Nginx-Caddy 反代
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── package.json
├── README.md
├── data/
│   ├── universe.json    # 500 只股票池快照
│   ├── portfolios.json  # 预置的 6 个组合（5 组 + 合并 ETF）
│   └── cache/           # 行情磁盘缓存（自动生成）
├── logs/                # 每日日志（自动生成）
└── public/
    ├── index.html
    ├── style.css        # 液态玻璃样式
    └── app.js           # 前端逻辑与指标计算
```

## 部署

见 [docs/DEPLOY.md](docs/DEPLOY.md)：纯 Node、PM2、Docker、Nginx/Caddy 反向代理、
防火墙/端口说明、更新流程。

## 注意事项

- Yahoo Finance 是非官方接口，无需 key，但偶有限流；服务端会自动重试并缓存。
- 夏普比率按无风险利率 0 计算；回测不含手续费、滑点与税。
- 市值与市盈率取自抽签时刻的最新值，存在前视偏差；回测仅供学习研究，不构成投资建议。
