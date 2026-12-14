// build-snapshot.mjs — Build a real-data snapshot for the Launch Survival backtester.
// Zero dependencies. Reads the own-study registry, fetches pool metadata + 1-minute
// OHLCV from GeckoTerminal, and hourly SOL/USD from CoinGecko.
// Run: node tools/build-snapshot.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_PATH = process.env.REGISTRY_PATH ||
  '/home/hatch/workspace/solana-memecoin/data/tokens.json';
const OUT_PATH = join(ROOT, 'data', 'snapshot.json');
const META_PATH = join(ROOT, 'data', 'snapshot-meta.json');

const GT = 'https://api.geckoterminal.com/api/v2';
const CG = 'https://api.coingecko.com/api/v3';
const DELAY_MS = 2000;
const MAX_CANDLES_PER_POOL = 1500;
const TRENDING_SUPPLEMENT = 20; // 0 to disable

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, label) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'launch-survival-backtester/1.0' },
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (res.status === 429 && attempt === 0) {
        console.log(`  429 ${label} — backing off 30s`);
        await sleep(30000);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} ${label}`);
      return await res.json();
    } catch (e) {
      clearTimeout(t);
      if (attempt === 0 && (e.name === 'AbortError' || /fetch failed|ECONNRESET|ETIMEDOUT/.test(e.message))) {
        console.log(`  retry ${label}: ${e.message}`);
        await sleep(5000);
        continue;
      }
      throw e;
    } finally {
      await sleep(DELAY_MS);
    }
  }
  throw new Error(`failed ${label}`);
}

async function fetchOhlcv(poolAddress, poolCreatedAtSec) {
  // Paginate backwards with before_timestamp until candles cover pool_created_at.
  const all = [];
  let before = undefined;
  const seen = new Set();
  let pages = 0;
  while (all.length < MAX_CANDLES_PER_POOL && pages < 10) {
    pages++;
    const qs = new URLSearchParams({ aggregate: '1', limit: '1000', currency: 'usd' });
    if (before) qs.set('before_timestamp', String(before));
    const json = await getJson(
      `${GT}/networks/solana/pools/${poolAddress}/ohlcv/minute?${qs}`,
      `ohlcv ${poolAddress.slice(0, 8)} before=${before ?? 'now'}`,
    );
    const list = json?.data?.attributes?.ohlcv_list ?? [];
    if (!list.length) break;
    let added = 0;
    for (const c of list) {
      const key = c[0];
      if (!seen.has(key)) { seen.add(key); all.push(c); added++; }
    }
    const oldest = Math.min(...list.map((c) => c[0]));
    if (added === 0) break;
    if (poolCreatedAtSec && oldest <= poolCreatedAtSec + 60) break;
    // NOTE: do NOT break when list.length < 1000. GeckoTerminal returns only
    // minutes with trades for quiet/dead pools, so a short page does not mean
    // there is no earlier history — keep walking back until pool creation.
    before = oldest;
  }
  all.sort((a, b) => a[0] - b[0]);
  return all.slice(-MAX_CANDLES_PER_POOL);
}

async function buildPoolEntry({ mint, symbol, name, firstSeenWib, poolAddress, dexHint }) {
  // Pool metadata (dex + pool_created_at).
  const poolJson = await getJson(`${GT}/networks/solana/pools/${poolAddress}`, `pool ${poolAddress.slice(0, 8)}`);
  const attr = poolJson?.data?.attributes ?? {};
  const poolCreatedAt = attr.pool_created_at ? Math.floor(new Date(attr.pool_created_at).getTime() / 1000) : null;
  const ohlcv = await fetchOhlcv(poolAddress, poolCreatedAt);
  if (!ohlcv.length) throw new Error('no OHLCV candles returned');
  return {
    mint, symbol, name, first_seen_wib: firstSeenWib ?? null,
    pool_address: poolAddress,
    dex: attr.dex_id ?? dexHint ?? null,
    pool_created_at: poolCreatedAt,
    migrated_at: null, graduation_pct: null,
    fdv_usd_now: attr.fdv_usd != null ? Number(attr.fdv_usd) : null,
    price_usd_now: attr.base_token_price_usd != null ? Number(attr.base_token_price_usd) : null,
    ohlcv_min: ohlcv,
  };
}

async function main() {
  mkdirSync(join(ROOT, 'data'), { recursive: true });
  const registry = JSON.parse(readFileSync(REGISTRY_PATH, 'utf8'));
  const mints = Object.keys(registry);
  console.log(`registry: ${mints.length} mints from ${REGISTRY_PATH}`);

  const pools = [];
  const failures = [];

  for (const mint of mints) {
    const r = registry[mint];
    const symbol = r.symbol ?? 'UNKNOWN';
    console.log(`[${pools.length + failures.length + 1}/${mints.length}] ${symbol} ${mint.slice(0, 8)}…`);
    try {
      const tok = await getJson(`${GT}/networks/solana/tokens/${mint}`, `token ${symbol}`);
      // NOTE: top_pools lives under data.relationships.top_pools.data (NOT attributes).
      const top = tok?.data?.relationships?.top_pools?.data?.[0];
      const lp = tok?.data?.attributes?.launchpad_details ?? null;
      if (!top?.id) throw new Error('no top pool in token response');
      const poolAddress = String(top.id).replace(/^solana_/, '');
      const entry = await buildPoolEntry({
        mint, symbol, name: r.name ?? symbol,
        firstSeenWib: r.first_seen ?? null,
        poolAddress, dexHint: r.first_dex ?? null,
      });
      if (lp) {
        entry.migrated_at = lp.completed_at ?? null;
        entry.graduation_pct = lp.graduation_percentage != null ? Number(lp.graduation_percentage) : null;
        entry.migrated_pool_address = lp.migrated_destination_pool_address ?? null;
      }
      pools.push(entry);
      console.log(`  ok ${entry.dex} ${entry.ohlcv_min.length} candles, created ${entry.pool_created_at}`);
    } catch (e) {
      console.log(`  FAIL ${symbol}: ${e.message}`);
      failures.push({ mint, symbol, reason: e.message });
    }
  }

  // Supplement: trending Solana pools (real pools with history; new_pools are too
  // thin — most trades would end OPEN). Dedupe against registry pools.
  if (TRENDING_SUPPLEMENT > 0) {
    console.log(`fetching trending pools (supplement, max ${TRENDING_SUPPLEMENT})…`);
    try {
      const tr = await getJson(`${GT}/networks/solana/trending_pools`, 'trending_pools');
      const items = (tr?.data ?? []).slice(0, TRENDING_SUPPLEMENT * 2);
      const have = new Set(pools.map((p) => p.pool_address));
      let added = 0;
      for (const item of items) {
        if (added >= TRENDING_SUPPLEMENT) break;
        const addr = item?.id?.replace(/^solana_/, '') ?? item?.attributes?.address;
        if (!addr || have.has(addr)) continue;
        const a = item?.attributes ?? {};
        const sym = a?.name?.split(' / ')[0] ?? a?.base_token_symbol ?? 'UNKNOWN';
        console.log(`[trending ${added + 1}] ${sym} ${addr.slice(0, 8)}…`);
        try {
          const entry = await buildPoolEntry({
            mint: a?.base_token_address ?? null, symbol: sym,
            name: a?.name ?? sym, firstSeenWib: null, poolAddress: addr,
            dexHint: a?.dex_id ?? null,
          });
          entry.source = 'geckoterminal_trending';
          pools.push(entry); have.add(addr); added++;
          console.log(`  ok ${entry.dex} ${entry.ohlcv_min.length} candles`);
        } catch (e) {
          console.log(`  FAIL trending ${sym}: ${e.message}`);
          failures.push({ mint: a?.base_token_address ?? null, symbol: sym, pool_address: addr, reason: `trending: ${e.message}` });
        }
      }
    } catch (e) {
      console.log(`trending supplement failed: ${e.message}`);
      failures.push({ mint: null, symbol: null, reason: `trending_pools fetch: ${e.message}` });
    }
  }

  // SOL hourly price, last 3 days (CoinGecko).
  console.log('fetching SOL hourly price (CoinGecko)…');
  let solHourly = [];
  try {
    const mc = await getJson(`${CG}/coins/solana/market_chart?vs_currency=usd&days=3&interval=hourly`, 'sol market_chart');
    solHourly = (mc?.prices ?? []).map(([ms, p]) => [Math.round(ms), Number(p)]);
  } catch (e) {
    console.log(`SOL price fetch failed: ${e.message} (engine falls back to nearest available)`);
  }

  const now = new Date();
  const snapshot = {
    generated_at: now.toISOString(),
    generated_at_wib: new Date(now.getTime() + 7 * 3600 * 1000).toISOString().replace('Z', '+07:00'),
    sources: {
      pools: 'GeckoTerminal API v2 (api.geckoterminal.com) — pool metadata + 1-minute OHLCV, USD',
      sol_price: 'CoinGecko API v3 (api.coingecko.com) — /coins/solana/market_chart, hourly, USD',
      registry: 'Own study registry ~/workspace/solana-memecoin/data/tokens.json (tokens first seen 7–10 Dec 2026 WIB) + GeckoTerminal trending_pools supplement',
    },
    notes: 'OHLCV minute candles, aggregate=1, USD. One trade per pool in the backtester. Pools that failed to fetch are listed in snapshot-meta.json and are NOT fabricated. SOL hourly covers the last 3 days; older candles use the nearest available SOL price.',
    sol_usd_hourly: solHourly,
    pools,
  };
  writeFileSync(OUT_PATH, JSON.stringify(snapshot, null, 1));

  const totalCandles = pools.reduce((s, p) => s + p.ohlcv_min.length, 0);
  const created = pools.map((p) => p.pool_created_at).filter(Boolean);
  const meta = {
    generated_at: snapshot.generated_at,
    generated_at_wib: snapshot.generated_at_wib,
    registry_mints: mints.length,
    pools_ok: pools.length,
    pools_failed: failures.length,
    fail_rate_pct: mints.length ? +(100 * failures.length / mints.length).toFixed(1) : 0,
    total_candles: totalCandles,
    pool_created_range: created.length
      ? { earliest_unix: Math.min(...created), latest_unix: Math.max(...created),
          earliest_iso: new Date(Math.min(...created) * 1000).toISOString(),
          latest_iso: new Date(Math.max(...created) * 1000).toISOString() }
      : null,
    sol_hourly_points: solHourly.length,
    failures,
    pool_symbols: pools.map((p) => p.symbol),
  };
  writeFileSync(META_PATH, JSON.stringify(meta, null, 2));
  console.log(`\nDONE: ${pools.length} pools, ${totalCandles} candles, ${failures.length} failed`);
  console.log(`wrote ${OUT_PATH} and ${META_PATH}`);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
