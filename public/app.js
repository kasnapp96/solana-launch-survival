// app.js — UI wiring for Launch Survival. Vanilla JS, no libraries.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var snapshot = null;      // bundled snapshot
  var liveSnapshot = null;  // live-fetched snapshot (if user picks it)
  var activeSource = 'snapshot';

  var PRESETS = {
    studyB: { entryDelay: 5, tp: 100, sl: 50, timeExit: 720, position: 20, feeModel: 'gmgn', slippage: 1, maxConc: 3 },
    snipe: { entryDelay: 0, tp: 50, sl: 30, timeExit: 120, position: 10, feeModel: 'gmgn', slippage: 3, maxConc: 2 },
    hold24: { entryDelay: 5, tp: '', sl: '', timeExit: 1440, position: 20, feeModel: 'gmgn', slippage: 1, maxConc: 3 },
  };

  function fmtUsd(n, dec) {
    var d = dec == null ? 2 : dec;
    return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function fmtTime(sec) {
    return new Date(sec * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // ---- SOL price box ----
  fetch('/api/sol-price').then(function (r) { return r.json(); }).then(function (j) {
    if (j.sol_usd != null) {
      $('solPrice').textContent = '$' + Number(j.sol_usd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      $('solSrc').textContent = j.source + (j.warning ? ' (fallback)' : '');
    } else { $('solPrice').textContent = 'unavailable'; $('solSrc').textContent = j.message || 'error'; }
  }).catch(function () { $('solPrice').textContent = 'unavailable'; $('solSrc').textContent = 'offline'; });

  // ---- Bundled snapshot ----
  fetch('/api/snapshot').then(function (r) {
    if (!r.ok) throw new Error('snapshot HTTP ' + r.status);
    return r.json();
  }).then(function (j) {
    snapshot = j;
    var totalCandles = j.pools.reduce(function (s, p) { return s + (p.ohlcv_min || []).length; }, 0);
    $('datasetMeta').innerHTML =
      '<strong>Bundled snapshot</strong> — ' + j.pools.length + ' pools · ' +
      totalCandles.toLocaleString('en-US') + ' one-minute candles · generated ' +
      esc(j.generated_at_wib || j.generated_at) + '<br><span class="note">Sources: ' + esc(j.sources.pools) + ' · ' + esc(j.sources.sol_price) + '</span>';
    $('btnSnapshot').disabled = false;
    $('btnRun').disabled = false;
    $('runHint').textContent = 'Bundled snapshot loaded. Press Run, or fetch live pools.';
    useSnapshot();
  }).catch(function (e) {
    $('datasetMeta').innerHTML = '<strong>Bundled snapshot unavailable:</strong> ' + esc(e.message) +
      ' — run <code>node tools/build-snapshot.mjs</code>, or use Fetch live pools.';
  });

  function setActive(btn) {
    $('btnSnapshot').classList.toggle('primary', btn === 'snapshot');
    $('btnLive').classList.toggle('primary', btn === 'live');
  }
  function useSnapshot() {
    activeSource = 'snapshot';
    setActive('snapshot');
    $('btnRun').disabled = !snapshot;
  }
  $('btnSnapshot').addEventListener('click', useSnapshot);

  // ---- Live pools ----
  $('btnLive').addEventListener('click', async function () {
    var maxPools = Number($('liveCount').value);
    var prog = $('liveProgress'); prog.hidden = false;
    $('btnLive').disabled = true;
    var setProg = function (done, total, msg) {
      $('liveBar').style.width = (total ? Math.round(100 * done / total) : 0) + '%';
      $('liveStatus').textContent = msg;
    };
    try {
      var pools = [];
      var page = 1;
      setProg(0, maxPools, 'Fetching new pools…');
      while (pools.length < maxPools && page <= 5) {
        var res = await fetch('/api/live/new-pools?page=' + page);
        var j = await res.json();
        if (j.error) throw new Error(j.message || j.error);
        var items = j.data || [];
        if (!items.length) break;
        items.forEach(function (it) {
          if (pools.length >= maxPools) return;
          var a = it.attributes || {};
          pools.push({ mint: a.base_token_address || null, symbol: a.base_token_symbol || a.name || 'UNKNOWN', name: a.name || '', pool_address: (it.id || '').replace(/^solana_/, ''), dex: a.dex_id || null, pool_created_at: a.pool_created_at ? Math.floor(new Date(a.pool_created_at).getTime() / 1000) : null, fdv_usd_now: a.fdv_usd != null ? Number(a.fdv_usd) : null, price_usd_now: a.base_token_price_usd != null ? Number(a.base_token_price_usd) : null });
        });
        page++;
      }
      // OHLCV per pool, paginated backwards to pool creation.
      var built = [];
      for (var i = 0; i < pools.length; i++) {
        var p = pools[i];
        setProg(i, pools.length, 'OHLCV ' + (i + 1) + '/' + pools.length + ' ' + p.symbol + '…');
        try {
          var candles = [];
          var before = '';
          var guard = 0;
          while (candles.length < 1500 && guard++ < 3) {
            var q = '/api/live/ohlcv?pool=' + encodeURIComponent(p.pool_address) + (before ? '&before=' + before : '');
            var r2 = await fetch(q);
            var j2 = await r2.json();
            if (j2.error) throw new Error(j2.message || j2.error);
            var list = (j2.data && j2.data.attributes && j2.data.attributes.ohlcv_list) || [];
            if (!list.length) break;
            candles = list.concat(candles);
            var oldest = Math.min.apply(null, list.map(function (c) { return c[0]; }));
            if (p.pool_created_at && oldest <= p.pool_created_at + 60) break;
            if (list.length < 1000) break;
            before = String(oldest);
          }
          candles.sort(function (a, b) { return a[0] - b[0]; });
          p.ohlcv_min = candles.slice(-1500);
          p.migrated_at = null; p.graduation_pct = null; p.first_seen_wib = null;
          if (p.ohlcv_min.length) built.push(p);
        } catch (e) { /* pool skipped, recorded below */ }
      }
      liveSnapshot = { pools: built, sol_usd_hourly: (snapshot && snapshot.sol_usd_hourly) || [] };
      activeSource = 'live';
      setActive('live');
      $('datasetMeta').innerHTML = '<strong>Live pools</strong> — ' + built.length + ' of ' + pools.length +
        ' pools with OHLCV · fetched just now from GeckoTerminal new pools (newest first).<br><span class="note">Very new pools have thin history; most of their trades will end OPEN. SOL hourly series reused from the bundled snapshot' +
        (snapshot ? '' : ' (none — fee SOL price falls back to 0)') + '.</span>';
      $('btnRun').disabled = built.length === 0;
      $('runHint').textContent = built.length ? 'Live dataset ready. Press Run.' : 'No live pools returned OHLCV. Try again later.';
      setProg(built.length, pools.length, 'Done: ' + built.length + ' pools.');
    } catch (e) {
      $('liveStatus').textContent = 'Failed: ' + e.message;
    } finally {
      $('btnLive').disabled = false;
    }
  });

  // ---- Presets ----
  document.querySelectorAll('.preset').forEach(function (b) {
    b.addEventListener('click', function () {
      var pr = PRESETS[b.dataset.preset];
      if (!pr) return;
      document.querySelectorAll('.preset').forEach(function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      $('entryDelay').value = String(pr.entryDelay);
      $('tp').value = pr.tp === '' ? '' : String(pr.tp);
      $('sl').value = pr.sl === '' ? '' : String(pr.sl);
      $('timeExit').value = String(pr.timeExit);
      $('position').value = String(pr.position);
      $('feeModel').value = pr.feeModel;
      $('slippage').value = String(pr.slippage);
      $('maxConc').value = String(pr.maxConc);
    });
  });

  function readCfg() {
    var numOrNull = function (id) { var v = $(id).value; return v === '' ? null : Number(v); };
    return {
      entryDelayMin: Number($('entryDelay').value),
      tpPct: numOrNull('tp'),
      slPct: numOrNull('sl'),
      timeExitMin: Number($('timeExit').value),
      positionUsd: Number($('position').value),
      startingCapital: Number($('capital').value) || 100,
      feeModel: $('feeModel').value,
      slippagePct: Number($('slippage').value),
      maxConcurrent: Number($('maxConc').value),
    };
  }

  // ---- Run ----
  $('btnRun').addEventListener('click', function () {
    var data = activeSource === 'live' ? liveSnapshot : snapshot;
    if (!data) return;
    var cfg = readCfg();
    var result = LaunchSurvival.backtest(data, cfg);
    render(result, cfg);
    $('resultsCard').hidden = false;
    $('resultsCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  function stat(k, v, cls, s) {
    return '<div class="stat"><div class="k">' + k + '</div><div class="v ' + (cls || '') + '">' + v + '</div>' + (s ? '<div class="s">' + s + '</div>' : '') + '</div>';
  }

  function render(result, cfg) {
    var s = result.summary;
    $('summaryCards').innerHTML =
      stat('Net PnL', fmtUsd(s.pnl_net) + ' (' + (s.pnl_net_pct >= 0 ? '+' : '') + s.pnl_net_pct + '%)', s.pnl_net >= 0 ? 'pos' : 'neg', 'on ' + fmtUsd(s.starting_capital, 0) + ' starting capital') +
      stat('Gross PnL', fmtUsd(s.pnl_gross), s.pnl_gross >= 0 ? 'pos' : 'neg', 'before fees') +
      stat('Total fees', fmtUsd(s.total_fees), '', 'buy + sell, every trade') +
      stat('Trades', String(s.n_trades), '', s.n_win + ' win · ' + s.n_loss + ' loss' + (s.n_open ? ' · ' + s.n_open + ' still open' : '')) +
      stat('Win rate', s.win_rate + '%', '', 'avg win ' + fmtUsd(s.avg_win) + ' · avg loss ' + fmtUsd(s.avg_loss)) +
      stat('Profit factor', String(s.profit_factor), '', 'best ' + fmtUsd(s.best) + ' · worst ' + fmtUsd(s.worst)) +
      stat('Max drawdown', s.max_drawdown_pct + '%', '', 'peak-to-trough on closed trades') +
      stat('Dead in 1h', s.n_dead_1h + ' / ' + s.n_pools, '', 'survival rate ' + s.survival_rate + '% (−95% within 1h of launch)') +
      stat('Exits', 'TP ' + s.exit_reasons.TP + ' · SL ' + s.exit_reasons.SL + ' · TIME ' + s.exit_reasons.TIME + ' · OPEN ' + s.exit_reasons.OPEN, '', s.n_skipped ? s.n_skipped + ' skipped (max concurrent ' + cfg.maxConcurrent + ')' : 'no trades skipped');
    drawEquity(result.equity, s.starting_capital);
    $('equityNote').textContent = (result.equity.length
      ? 'Equity after each closed trade, ordered by exit time. OPEN trades are excluded (unrealised).'
      : 'No closed trades — nothing to plot. Try a longer time exit or a different dataset.') +
      (s.n_late_entry ? ' ' + s.n_late_entry + ' trade(s) entered late (first available candle >60 min after the entry target — 1,500-candle cap).' : '') +
      (s.n_pools_no_launch_data ? ' ' + s.n_pools_no_launch_data + ' of ' + s.n_pools_total + ' pools had no usable launch data and were excluded.' : '');
    var tb = document.querySelector('#tradesTable tbody');
    tb.innerHTML = result.trades.map(function (t) {
      var ret = t.exit_reason === 'OPEN' ? '—' : (t.return_pct >= 0 ? '+' : '') + t.return_pct + '%';
      var net = t.exit_reason === 'OPEN' ? '—' : fmtUsd(t.net_pnl);
      var fees = t.exit_reason === 'OPEN' ? '—' : fmtUsd(t.fees);
      var delay = t.entry_delay_actual_min >= 60
        ? Math.floor(t.entry_delay_actual_min / 60) + 'h ' + (t.entry_delay_actual_min % 60) + 'm late'
        : t.entry_delay_actual_min + 'm';
      return '<tr><td>' + esc(t.symbol) + '</td><td>' + fmtTime(t.entry_time) + '</td><td class="' + (t.late_entry ? 'neg' : '') + '">' + delay + '</td><td>' + fmtTime(t.exit_time) + '</td><td>' +
        t.exit_reason + '</td><td class="' + (t.return_pct >= 0 ? 'pos' : 'neg') + '">' + ret + '</td><td class="' +
        (t.net_pnl >= 0 ? 'pos' : 'neg') + '">' + net + '</td><td>' + fees + '</td><td>' + t.peak_multiple + '×</td><td>' +
        '<a href="https://www.geckoterminal.com/solana/pools/' + esc(t.pool_address) + '" target="_blank" rel="noopener">GeckoTerminal ↗</a></td></tr>';
    }).join('') || '<tr><td colspan="10">No trades.</td></tr>';
  }

  function drawEquity(equity, start) {
    var cv = $('equityChart');
    var ctx = cv.getContext('2d');
    var W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    var pts = [{ t: 0, equity: start }].concat(equity);
    if (pts.length < 2) {
      ctx.fillStyle = '#6b7280'; ctx.font = '14px system-ui';
      ctx.fillText('No closed trades yet.', 20, H / 2);
      return;
    }
    var min = Math.min.apply(null, pts.map(function (p) { return p.equity; }));
    var max = Math.max.apply(null, pts.map(function (p) { return p.equity; }));
    if (max === min) { max = min + 1; }
    var pad = 36;
    var x = function (i) { return pad + (W - 2 * pad) * (i / (pts.length - 1)); };
    var y = function (v) { return H - pad - (H - 2 * pad) * ((v - min) / (max - min)); };
    // zero / start line
    ctx.strokeStyle = '#d1d5db'; ctx.setLineDash([4, 4]); ctx.beginPath();
    ctx.moveTo(pad, y(start)); ctx.lineTo(W - pad, y(start)); ctx.stroke(); ctx.setLineDash([]);
    // axes labels
    ctx.fillStyle = '#6b7280'; ctx.font = '11px system-ui';
    ctx.fillText(fmtUsd(max, 0), 4, y(max) + 4);
    ctx.fillText(fmtUsd(min, 0), 4, y(min) + 4);
    ctx.fillText(fmtUsd(start, 0) + ' start', 4, y(start) - 4);
    // line
    ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 2; ctx.beginPath();
    pts.forEach(function (p, i) { if (i === 0) ctx.moveTo(x(i), y(p.equity)); else ctx.lineTo(x(i), y(p.equity)); });
    ctx.stroke();
    ctx.lineTo(x(pts.length - 1), H - pad); ctx.lineTo(x(0), H - pad); ctx.closePath();
    ctx.fillStyle = 'rgba(37,99,235,0.08)'; ctx.fill();
  }
})();
