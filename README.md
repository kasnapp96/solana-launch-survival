# Launch Survival — Solana memecoin launch backtester

Test memecoin trading rules on **real Solana pool history, including tokens that already died** — no survivorship bias. Fees and slippage are shown next to every result, and the risks are stated plainly.

Built for the **Long Tail: CoinGecko** track (Superteam Earn), **Trading & Financial Markets**.

![status](https://img.shields.io/badge/data-real%20GeckoTerminal%20%2B%20CoinGecko-brightgreen) ![deps](https://img.shields.io/badge/dependencies-zero-blue)

## What it does

- Backtests one simple rule set per pool: enter N minutes after pool creation, exit on take-profit, stop-loss, or a time limit — one trade per pool.
- Dataset: a bundled snapshot of real 1-minute OHLCV from GeckoTerminal, covering tokens from the author's own December 2026 launch study (including dead ones) plus trending Solana pools. Or fetch live pools in the UI.
- Every trade shows gross PnL, **fees** (fee model presets: GMGN, cheap flat, Jupiter Ultra) and **net PnL** after slippage.
- Honest summary: win rate, profit factor, max drawdown, and **dead-in-1h** — how many pools fell 95% within their first hour.

## Quick start (fresh clone)

```bash
node server.js
# → Launch Survival running at http://localhost:3000
```

Open http://localhost:3000. No build step, no `npm install` — zero dependencies, Node 24+.

- `PORT=3000` — default port (set `PORT` to change it).
- Optional: `COINGECKO_API_KEY=...` — raises the CoinGecko rate limit. See `.env.example`. Never commit a real key.

## Rebuild the snapshot

```bash
node tools/build-snapshot.mjs
```

Reads the author's study registry, fetches pool metadata + 1-minute OHLCV from GeckoTerminal (2s between requests, one 30s retry on 429), fetches hourly SOL/USD from CoinGecko, and writes `data/snapshot.json` + `data/snapshot-meta.json` (success/failure counts, date range, total candles, failed pools with reasons). Pools that fail to fetch are **recorded, not fabricated**.

## How CoinGecko API is used

| Call | Purpose |
|---|---|
| CoinGecko `GET /api/v3/simple/price?ids=solana` | Live SOL price box in the header (server proxy, 60s cache, snapshot fallback if offline) |
| CoinGecko `GET /api/v3/coins/solana/market_chart?days=3&interval=hourly` | Hourly SOL/USD series in the snapshot — prices the fixed-SOL part of every fee at trade time |
| GeckoTerminal `GET /api/v2/networks/solana/new_pools` | Live mode: newest Solana pools |
| GeckoTerminal `GET /api/v2/networks/solana/pools/{address}/ohlcv/minute` | 1-minute candles per pool (paginated backwards with `before_timestamp`) |
| GeckoTerminal `GET /api/v2/networks/solana/tokens/{mint}` | Top pool + launchpad details per registry token |
| GeckoTerminal `GET /api/v2/networks/solana/trending_pools` | Snapshot supplement: established pools with real history |

No API key is required for any of these (CoinGecko Demo tier + GeckoTerminal public API). All upstream calls go through the server (`/api/live/*`, `/api/sol-price`) with a 30s timeout and honest `{error, message}` JSON on failure — the server never crashes on an upstream error.

## How Solana is used

Solana is the market being studied: every pool in the dataset is a Solana token pool (PumpSwap, Raydium, etc.), priced in USD. The backtester models the real cost structure of trading Solana memecoins — percentage fees plus a fixed SOL-per-transaction fee (GMGN: 1% + 0.006 SOL/tx), which is what kills small positions. One finding from the author's own study that motivated this tool: the median graduated token fell **−95% within one hour of migration**, and a $20-position strategy lost 23.77% largely to fees.

## Rules (defaults = "Study B" preset)

- Entry delay 5 min after pool creation; entry at that candle's close.
- Take profit +100%, stop loss −50%, time exit 12h.
- Position $20, starting capital $100, GMGN fees, 1% slippage, max 3 concurrent positions.
- Slippage: entry price × (1 + slippage), exit price × (1 − slippage).
- If a candle hits both TP and SL, **SL counts** (conservative — documented here and in the UI).
- If data runs out before any exit, the trade is **OPEN**: reported separately, excluded from win/loss counts.
- History is capped at ~1,500 one-minute candles per pool. For very active pools the launch window may be cut off: the trade then enters at the first available candle and is flagged as a **late entry** (entry delay > 60 min vs target). Pools whose history starts more than 24h after creation are excluded entirely — never traded at a fake launch price.

Presets: **Study B** (above), **Migration snipe** (delay 0, TP 50%, SL 30%, 2h, $10, 3% slippage), **Hold 24h** (no TP/SL, 24h exit).

## Data sources & honesty

- Snapshot: real GeckoTerminal OHLCV + the author's own launch-study registry (`~/workspace/solana-memecoin/data/tokens.json`, tokens first seen 7–10 Dec 2026 WIB) + GeckoTerminal trending pools as a supplement. Generation date and counts are in `data/snapshot-meta.json` and shown in the app.
- Limitations (also listed in the app under "What this does NOT cover"): execution at the candle close is optimistic; slippage/fees are assumptions, not measured fills; small sample from one week; TP/SL checked once per 1-minute candle; tokens with no GeckoTerminal pool are absent.
- This is a paper-trading research tool. **Not financial advice.**

## Screenshots

- `docs/screenshots/01-overview.png` — dataset + rules panel
- `docs/screenshots/02-results-study-b.png` — Study B preset results (+53.01% net on the bundled snapshot)
- `docs/screenshots/03-results-snipe.png` — Migration snipe preset results (+41.53% net)

## Tests

```bash
node tests/engine.test.mjs
```

11 cases, no framework (`node:assert`): TP hit, SL hit (incl. same-candle TP+SL → SL), time exit, OPEN on exhausted data, GMGN fee math ($20 @ SOL $60 → buy fee $0.56), slippage, max-concurrent skip, dead-in-1h detection, SOL price lookup, late-entry flag, no-launch-data exclusion.

## Project layout

```
server.js                 zero-dep static server + proxies
public/
  index.html  app.js  style.css   UI (vanilla, no CDN)
  engine.js               backtest engine (browser global + Node module)
tools/build-snapshot.mjs  snapshot builder (GeckoTerminal + CoinGecko)
data/snapshot.json        bundled dataset (generated, not hand-written)
data/snapshot-meta.json   generation report
tests/engine.test.mjs     engine tests
docs/screenshots/         screenshots (added after first run)
```

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api) and [GeckoTerminal](https://www.geckoterminal.com/). This project is not affiliated with CoinGecko, GeckoTerminal, or Solana.

## License

MIT.
