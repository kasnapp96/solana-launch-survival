// engine.js — Launch Survival backtest engine.
// Pure JS, dual-mode: runs in the browser as a global `LaunchSurvival`
// and in Node via the module.exports guard at the bottom (for tests).
// One trade per pool. All prices USD. Fees are charged per transaction
// (buy 1 tx, sell 1 tx): fee = fee_pct * value + fixed_sol * SOL price
// at the time of the transaction (nearest hourly SOL price).
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.LaunchSurvival = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FEE_MODELS = {
    gmgn: { label: 'GMGN (1% + 0.006 SOL/tx)', feePct: 0.01, fixedSol: 0.006 },
    cheap: { label: 'Cheap (1% flat)', feePct: 0.01, fixedSol: 0 },
    jupiter: { label: 'Jupiter Ultra (0.1% + 0.002 SOL/tx)', feePct: 0.001, fixedSol: 0.002 },
  };

  // Nearest hourly SOL price (clamped to the ends of the series).
  function solPriceAt(solHourly, unixSec) {
    if (!solHourly || !solHourly.length) return null;
    var target = unixSec * 1000;
    var best = solHourly[0];
    var bestD = Math.abs(best[0] - target);
    for (var i = 1; i < solHourly.length; i++) {
      var d = Math.abs(solHourly[i][0] - target);
      if (d < bestD) { bestD = d; best = solHourly[i]; }
    }
    return best[1];
  }

  function feeFor(valueUsd, solPrice, model) {
    var sol = solPrice == null ? 0 : solPrice;
    return valueUsd * model.feePct + model.fixedSol * sol;
  }

  // cfg:
  //   entryDelayMin, tpPct (null = none), slPct (null = none),
  //   timeExitMin, positionUsd, startingCapital, feeModel ('gmgn'|'cheap'|'jupiter'
  //   or {feePct, fixedSol}), slippagePct, maxConcurrent
  // snapshot: { pools: [...], sol_usd_hourly: [[ms, price]] }
  function backtest(snapshot, cfg) {
    var feeModel = typeof cfg.feeModel === 'string'
      ? (FEE_MODELS[cfg.feeModel] || FEE_MODELS.gmgn)
      : cfg.feeModel;
    var slip = (cfg.slippagePct || 0) / 100;
    var tpMult = cfg.tpPct == null ? null : 1 + cfg.tpPct / 100;
    var slMult = cfg.slPct == null ? null : 1 - cfg.slPct / 100;
    var entryDelaySec = (cfg.entryDelayMin || 0) * 60;
    var timeExitSec = (cfg.timeExitMin || 0) * 60;

    var trades = [];
    var skipped = 0;
    var nDead1h = 0;
    var nPools = 0;
    var nPoolsTotal = 0;

    // Open positions tracked by entry order for the max-concurrent rule.
    // A position is "open" until its exit candle; we simulate in wall-clock
    // order: collect candidate entries, sort by entry time, then apply the cap.
    var candidates = [];

    (snapshot.pools || []).forEach(function (pool) {
      var candles = pool.ohlcv_min || [];
      if (!candles.length || !pool.pool_created_at) return;
      nPoolsTotal++;
      var entryTarget = pool.pool_created_at + entryDelaySec;
      var entryIdx = -1;
      for (var i = 0; i < candles.length; i++) {
        if (candles[i][0] >= entryTarget) { entryIdx = i; break; }
      }
      if (entryIdx < 0) return; // no candle at/after entry time
      // No launch data: the earliest candle is more than 24h after the entry
      // target (e.g. an old trending pool whose OHLCV only covers recent
      // trades). Trading at a recent price as if it were the launch would
      // be fabrication — skip the pool entirely.
      if (candles[entryIdx][0] > entryTarget + 24 * 3600) return;
      nPools++;
      // Late entry: the first available candle is after the entry target
      // (the 1,500-candle cap cut off the launch window for very active
      // pools). The trade still runs, but the delay is recorded and flagged.
      var entryDelayActualMin = Math.round((candles[entryIdx][0] - entryTarget) / 60);

      // Dead-in-1h: -95% vs the open price of the first candle within 1h of
      // creation. Pools with no candle in that window are not counted.
      var oneHourEnd = pool.pool_created_at + 3600;
      var openRef = null;
      var minLow = Infinity;
      for (var j = 0; j < candles.length && candles[j][0] <= oneHourEnd; j++) {
        if (candles[j][0] < pool.pool_created_at) continue;
        if (openRef == null) openRef = candles[j][1];
        if (candles[j][3] < minLow) minLow = candles[j][3];
      }
      if (openRef != null && isFinite(minLow) && openRef > 0 && minLow <= openRef * 0.05) nDead1h++;

      candidates.push({ pool: pool, candles: candles, entryIdx: entryIdx, entryDelayActualMin: entryDelayActualMin });
    });

    candidates.sort(function (a, b) { return a.candles[a.entryIdx][0] - b.candles[b.entryIdx][0]; });

    var openExits = []; // exit unix times of currently open positions
    candidates.forEach(function (cand) {
      var pool = cand.pool;
      var candles = cand.candles;
      var entryCandle = candles[cand.entryIdx];
      var entryTime = entryCandle[0];
      var entryClose = entryCandle[4];
      if (!(entryClose > 0)) return;

      // Max-concurrent: drop positions already exited by this entry time.
      openExits = openExits.filter(function (t) { return t > entryTime; });
      if (openExits.length >= (cfg.maxConcurrent || 1)) { skipped++; return; }

      var entryPrice = entryClose * (1 + slip);
      var tpPrice = tpMult == null ? null : entryClose * tpMult;
      var slPrice = slMult == null ? null : entryClose * slMult;
      var exitTime = null, exitPrice = null, exitReason = 'OPEN';
      var peakMultiple = 1;

      for (var k = cand.entryIdx + 1; k < candles.length; k++) {
        var c = candles[k]; // [sec, open, high, low, close, volume]
        if (c[2] > 0 && entryClose > 0) {
          var pm = c[2] / entryClose;
          if (pm > peakMultiple) peakMultiple = pm;
        }
        // SL first on a candle where both trigger (conservative).
        if (slPrice != null && c[3] <= slPrice) {
          exitTime = c[0]; exitPrice = slPrice; exitReason = 'SL'; break;
        }
        if (tpPrice != null && c[2] >= tpPrice) {
          exitTime = c[0]; exitPrice = tpPrice; exitReason = 'TP'; break;
        }
        if (timeExitSec > 0 && c[0] >= entryTime + timeExitSec) {
          exitTime = c[0]; exitPrice = c[4]; exitReason = 'TIME'; break;
        }
      }
      if (exitReason === 'OPEN') {
        // No exit trigger and data ran out (or time-exit candle never came).
        var last = candles[candles.length - 1];
        if (timeExitSec > 0 && last[0] >= entryTime + timeExitSec) {
          // Should have been caught above; keep as TIME at last candle.
          exitTime = last[0]; exitPrice = last[4]; exitReason = 'TIME';
        } else {
          exitTime = last[0]; exitPrice = last[4]; // informational only
        }
      }
      openExits.push(exitTime);

      var position = cfg.positionUsd;
      var grossPnl, fees, netPnl, returnPct;
      if (exitReason === 'OPEN') {
        grossPnl = 0; fees = 0; netPnl = 0; returnPct = 0;
      } else {
        var exitAdj = exitPrice * (1 - slip);
        var qty = position / entryPrice;
        var proceeds = qty * exitAdj;
        grossPnl = proceeds - position;
        var solBuy = solPriceAt(snapshot.sol_usd_hourly, entryTime);
        var solSell = solPriceAt(snapshot.sol_usd_hourly, exitTime);
        var buyFee = feeFor(position, solBuy, feeModel);
        var sellFee = feeFor(proceeds, solSell, feeModel);
        fees = buyFee + sellFee;
        netPnl = grossPnl - fees;
        returnPct = (netPnl / position) * 100;
      }

      trades.push({
        symbol: pool.symbol,
        pool_address: pool.pool_address,
        entry_time: entryTime,
        entry_delay_actual_min: cand.entryDelayActualMin,
        late_entry: cand.entryDelayActualMin > 60,
        entry_price: entryPrice,
        exit_time: exitTime,
        exit_price: exitReason === 'OPEN' ? exitPrice : exitPrice * (1 - slip),
        exit_reason: exitReason,
        peak_multiple: +peakMultiple.toFixed(4),
        return_pct: +returnPct.toFixed(2),
        gross_pnl: +grossPnl.toFixed(4),
        fees: +fees.toFixed(4),
        net_pnl: +netPnl.toFixed(4),
      });
    });

    var closed = trades.filter(function (t) { return t.exit_reason !== 'OPEN'; });
    var wins = closed.filter(function (t) { return t.net_pnl > 0; });
    var losses = closed.filter(function (t) { return t.net_pnl <= 0; });
    var sum = function (arr, f) { return arr.reduce(function (s, t) { return s + f(t); }, 0); };
    var pnlNet = sum(closed, function (t) { return t.net_pnl; });
    var pnlGross = sum(closed, function (t) { return t.gross_pnl; });
    var totalFees = sum(closed, function (t) { return t.fees; });
    var avgWin = wins.length ? sum(wins, function (t) { return t.net_pnl; }) / wins.length : 0;
    var avgLoss = losses.length ? sum(losses, function (t) { return t.net_pnl; }) / losses.length : 0;
    var grossWin = sum(wins, function (t) { return t.net_pnl; });
    var grossLoss = Math.abs(sum(losses, function (t) { return t.net_pnl; }));
    var profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
    var best = closed.length ? Math.max.apply(null, closed.map(function (t) { return t.net_pnl; })) : 0;
    var worst = closed.length ? Math.min.apply(null, closed.map(function (t) { return t.net_pnl; })) : 0;

    // Equity curve ordered by exit time (OPEN trades excluded — unrealised).
    var byExit = closed.slice().sort(function (a, b) { return a.exit_time - b.exit_time; });
    var equity = [];
    var eq = cfg.startingCapital;
    var peak = eq;
    var maxDd = 0;
    byExit.forEach(function (t) {
      eq += t.net_pnl;
      if (eq > peak) peak = eq;
      var dd = peak > 0 ? (peak - eq) / peak : 0;
      if (dd > maxDd) maxDd = dd;
      equity.push({ t: t.exit_time, equity: +eq.toFixed(2) });
    });
    var endingValue = eq;

    var reasons = { TP: 0, SL: 0, TIME: 0, OPEN: 0 };
    trades.forEach(function (t) { reasons[t.exit_reason] = (reasons[t.exit_reason] || 0) + 1; });

    return {
      trades: trades,
      equity: equity,
      summary: {
        starting_capital: cfg.startingCapital,
        ending_value: +endingValue.toFixed(2),
        pnl_net: +pnlNet.toFixed(2),
        pnl_net_pct: cfg.startingCapital ? +(100 * pnlNet / cfg.startingCapital).toFixed(2) : 0,
        pnl_gross: +pnlGross.toFixed(2),
        total_fees: +totalFees.toFixed(2),
        n_trades: closed.length,
        n_open: reasons.OPEN,
        n_win: wins.length,
        n_loss: losses.length,
        win_rate: closed.length ? +(100 * wins.length / closed.length).toFixed(1) : 0,
        avg_win: +avgWin.toFixed(2),
        avg_loss: +avgLoss.toFixed(2),
        profit_factor: profitFactor === Infinity ? 'Infinity' : +profitFactor.toFixed(2),
        best: +best.toFixed(2),
        worst: +worst.toFixed(2),
        max_drawdown_pct: +(100 * maxDd).toFixed(2),
        exit_reasons: reasons,
        n_pools: nPools,
        n_pools_total: nPoolsTotal,
        n_pools_no_launch_data: nPoolsTotal - nPools,
        n_late_entry: trades.filter(function (t) { return t.late_entry; }).length,
        n_dead_1h: nDead1h,
        survival_rate: nPools ? +(100 * (nPools - nDead1h) / nPools).toFixed(1) : 0,
        n_skipped: skipped,
      },
    };
  }

  return { backtest: backtest, FEE_MODELS: FEE_MODELS, solPriceAt: solPriceAt };
});
