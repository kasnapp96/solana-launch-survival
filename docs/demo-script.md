# Launch Survival — demo video script (draft, ≤ 3 min)

Target: max 3:00. Draft narration below is ~350 words ≈ 2:45 at a calm pace.
Record the screen at http://localhost:3000 (`node server.js`, zero deps, no key needed).
Existing screenshots in `docs/screenshots/` can cover any shot that is hard to capture live.

## 0:00–0:20 — Hook: the dead tokens nobody backtests

> "Most memecoin backtests only look at tokens that survived. That's survivorship
> bias — and it's why strategies that look great on paper bleed money live.
> Launch Survival backtests launch rules on real Solana pool history, including
> the tokens that already died."

Shot: app overview (`docs/screenshots/01-overview.png` or live UI).

## 0:20–0:50 — What it does

> "One rule set per pool: enter a few minutes after creation, exit on take-profit,
> stop-loss, or a time limit. One trade per pool. The dataset is a bundled snapshot
> of real one-minute candles from GeckoTerminal — 44 pools, over 37,000 candles —
> plus live pools fetched in the UI. No API key required; CoinGecko Demo tier and
> GeckoTerminal's public API."

Shot: dataset + rules panel in the UI.

## 0:50–1:40 — Study B preset + the fee model

> "The default preset, Study B, enters 5 minutes after launch, takes profit at
> plus 100 percent, stops out at minus 50, and exits after 12 hours, on a 20-dollar
> position. On the bundled snapshot it nets plus 53 percent — after fees.
> And fees are the point: every trade shows gross PnL next to net PnL, using real
> cost models — GMGN at 1 percent plus 0.006 SOL per transaction, a cheap flat
> model, and Jupiter Ultra. Small positions die to fees before they die to price."

Shot: Study B results (`docs/screenshots/02-results-study-b.png`).

## 1:40–2:20 — Snipe preset + the dead-in-1h finding

> "The migration-snipe preset — enter at launch, tighter stops — nets plus 41.5
> percent on the same data. And the honest headline: the median graduated token
> in our own December study fell 95 percent within one hour of migration. The app
> reports that dead-in-one-hour rate for every run, so a good-looking win rate
> can't hide a graveyard."

Shot: snipe results (`docs/screenshots/03-results-snipe.png`).

## 2:20–2:50 — What it does NOT cover

> "What this is not: execution at the candle close is optimistic, slippage and
> fees are assumptions, not measured fills, and the sample is one week of data.
> Those limits are listed in the app, next to the results — not buried in a footnote."

Shot: limitations section in the UI.

## 2:50–3:00 — Close

> "Launch Survival: a paper-trading research tool for Solana launches. Clone it,
> run `node server.js`, and test your own rule before you risk a dollar."

Shot: README quick-start / repo link on screen.

## Facts used (all from README.md / data/snapshot-meta.json, verified 11 Dec 2026)

- 44 pools, 37,615 one-minute candles, snapshot generated 10 Dec 2026 16:15 WIB.
- Study B preset: +53.01% net on bundled snapshot. Snipe preset: +41.53% net.
- Engine tests: 11/11 passed (`node tests/engine.test.mjs`, re-run 11 Dec 2026).
- Median graduated token −95% within 1 hour of migration (author's own Dec study).
- GMGN fee model: 1% + 0.006 SOL/tx. Zero dependencies, Node 24+.
- Not financial advice — stated in README and in the app.
