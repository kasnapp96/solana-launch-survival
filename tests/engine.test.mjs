// tests/engine.test.mjs — engine tests, no framework (node:assert).
// Run: node tests/engine.test.mjs
import assert from 'node:assert';
import pkg from '../public/engine.js';
const { backtest, solPriceAt } = pkg;

const SOL_HOURLY = [[0, 60], [3600 * 1000, 60], [7200 * 1000, 60], [10800 * 1000, 60]];

// Candles: [sec, open, high, low, close, volume]. Pool created at t=1000.
function pool(candles, createdAt = 1000, symbol = 'TEST') {
  return { mint: 'mint-' + symbol, symbol, pool_address: 'pool-' + symbol, dex: 'pumpswap', pool_created_at: createdAt, ohlcv_min: candles };
}
function baseCfg(over = {}) {
  return Object.assign({
    entryDelayMin: 0, tpPct: 100, slPct: 50, timeExitMin: 60 * 12,
    positionUsd: 20, startingCapital: 100, feeModel: 'gmgn', slippagePct: 0, maxConcurrent: 3,
  }, over);
}
function run(pools, cfg) { return backtest({ pools, sol_usd_hourly: SOL_HOURLY }, cfg); }

// 1. TP hit: entry close 1.00 at t=1000, high 2.10 at t=1060 -> TP exit at 2.00.
{
  const r = run([pool([[1000, 1, 1, 1, 1, 10], [1060, 1.5, 2.1, 1.4, 2.0, 10], [1120, 2, 2, 2, 2, 10]])], baseCfg());
  assert.equal(r.trades.length, 1);
  assert.equal(r.trades[0].exit_reason, 'TP');
  assert.equal(r.trades[0].exit_price, 2.0);
  assert.ok(r.trades[0].net_pnl > 0, 'TP trade should profit');
  assert.equal(r.summary.n_win, 1);
  console.log('ok 1 TP hit — exit 2.00, net', r.trades[0].net_pnl);
}

// 2. SL hit (and SL wins over TP on the same candle — conservative rule).
{
  const r = run([pool([[1000, 1, 1, 1, 1, 10], [1060, 1, 2.5, 0.4, 1.2, 10]])], baseCfg());
  assert.equal(r.trades[0].exit_reason, 'SL');
  assert.equal(r.trades[0].exit_price, 0.5);
  assert.ok(r.trades[0].net_pnl < 0);
  console.log('ok 2 SL hit (same-candle TP+SL -> SL) — exit 0.50, net', r.trades[0].net_pnl);
}

// 3. TIME exit: no TP/SL, exit at close of the first candle >= entry + 12h.
{
  const candles = [[1000, 1, 1.1, 0.9, 1, 10]];
  for (let t = 1000 + 3600; t <= 1000 + 12 * 3600; t += 3600) candles.push([t, 1.1, 1.2, 1.0, 1.1, 10]);
  const r = run([pool(candles)], baseCfg());
  assert.equal(r.trades[0].exit_reason, 'TIME');
  assert.equal(r.trades[0].exit_time, 1000 + 12 * 3600);
  assert.equal(r.trades[0].exit_price, 1.1);
  console.log('ok 3 TIME exit at 12h, close 1.10');
}

// 4. OPEN when data runs out before any exit.
{
  const r = run([pool([[1000, 1, 1.05, 0.95, 1, 10], [1060, 1, 1.05, 0.95, 1, 10]])], baseCfg());
  assert.equal(r.trades[0].exit_reason, 'OPEN');
  assert.equal(r.summary.n_trades, 0, 'OPEN trades are not counted as closed trades');
  assert.equal(r.summary.n_open, 1);
  assert.equal(r.summary.exit_reasons.OPEN, 1);
  console.log('ok 4 OPEN — excluded from win/loss counts');
}

// 5. GMGN fee math: $20 position, SOL $60 -> buy fee = 0.20 + 0.36 = $0.56.
//    Exit via TIME at 2x with 0% slippage: proceeds $40, sell fee = 0.40 + 0.36 = $0.76.
//    Total fees $1.32; gross +$20; net +$18.68.
{
  const candles = [[1000, 1, 1, 1, 1, 10], [1000 + 3600, 2, 2, 2, 2, 10]];
  const r = run([pool(candles)], baseCfg({ tpPct: null, slPct: null, timeExitMin: 60 }));
  assert.equal(r.trades[0].exit_reason, 'TIME');
  assert.ok(Math.abs(r.trades[0].fees - 1.32) < 1e-9, `fees ${r.trades[0].fees} != 1.32`);
  assert.ok(Math.abs(r.trades[0].gross_pnl - 20) < 1e-9);
  assert.ok(Math.abs(r.trades[0].net_pnl - 18.68) < 1e-9, `net ${r.trades[0].net_pnl} != 18.68`);
  console.log('ok 5 GMGN fees — buy 0.56 + sell 0.76 = 1.32, net 18.68');
}

// 6. Slippage moves entry up / exit down.
{
  const candles = [[1000, 1, 1, 1, 1, 10], [1060, 2, 2, 2, 2, 10], [4600, 2, 2, 2, 2, 10]];
  const r = run([pool(candles)], baseCfg({ tpPct: null, slPct: null, timeExitMin: 60, slippagePct: 1 }));
  assert.ok(Math.abs(r.trades[0].entry_price - 1.01) < 1e-9);
  assert.ok(Math.abs(r.trades[0].exit_price - 1.98) < 1e-9);
  console.log('ok 6 slippage 1% — entry 1.01, exit 1.98');
}

// 7. Max concurrent: 2 pools enter at the same time, max 1 -> one skipped.
{
  const c = [[1000, 1, 1, 1, 1, 10], [1000 + 3600, 1, 1, 1, 1, 10]];
  const r = run([pool(c, 1000, 'A'), pool(c, 1000, 'B')], baseCfg({ maxConcurrent: 1, tpPct: null, slPct: null, timeExitMin: 60 }));
  assert.equal(r.trades.length, 1);
  assert.equal(r.summary.n_skipped, 1);
  console.log('ok 7 max concurrent 1 — 1 trade, 1 skipped');
}

// 8. Dead-in-1h: low <= 5% of first open within 1h of creation counts.
{
  const c = [[1000, 1, 1, 1, 1, 10], [1300, 0.5, 0.5, 0.04, 0.04, 10], [4600, 0.04, 0.04, 0.04, 0.04, 10]];
  const r = run([pool(c)], baseCfg());
  assert.equal(r.summary.n_dead_1h, 1);
  assert.equal(r.summary.survival_rate, 0);
  console.log('ok 8 dead-in-1h detected, survival 0%');
}

// 9. solPriceAt picks nearest hour.
{
  assert.equal(solPriceAt(SOL_HOURLY, 1800), 60);
  assert.equal(solPriceAt([], 1000), null);
  console.log('ok 9 solPriceAt nearest-hour');
}

// 10. Late entry is flagged, not hidden: first candle 90 min after the
//     entry target -> trade runs with late_entry true and delay 90.
{
  const r = run([pool([[1000 + 90 * 60, 1, 1, 1, 1, 10], [1000 + 150 * 60, 2, 2, 2, 2, 10]])], baseCfg({ tpPct: null, slPct: null, timeExitMin: 60 }));
  assert.equal(r.trades.length, 1);
  assert.equal(r.trades[0].late_entry, true);
  assert.equal(r.trades[0].entry_delay_actual_min, 90);
  assert.equal(r.summary.n_late_entry, 1);
  console.log('ok 10 late entry flagged (90 min)');
}

// 11. No launch data: first candle 25h after creation -> pool excluded.
{
  const r = run([pool([[1000 + 25 * 3600, 1, 1, 1, 1, 10], [1000 + 26 * 3600, 1, 1, 1, 1, 10]])], baseCfg());
  assert.equal(r.trades.length, 0);
  assert.equal(r.summary.n_pools, 0);
  assert.equal(r.summary.n_pools_no_launch_data, 1);
  console.log('ok 11 pool with no launch data excluded');
}

console.log('\nAll engine tests passed.');
