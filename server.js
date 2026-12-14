// server.js — static server + honest proxies for the Launch Survival backtester.
// Zero dependencies (node:http only). PORT env, default 3000.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const CACHE_DIR = path.join(ROOT, 'data', 'cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml',
};

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function cachePath(key) { return path.join(CACHE_DIR, key.replace(/[^a-zA-Z0-9_.-]/g, '_') + '.json'); }
function readCache(key, maxAgeMs) {
  try {
    const p = cachePath(key);
    const st = fs.statSync(p);
    if (Date.now() - st.mtimeMs > maxAgeMs) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch { return null; }
}
function writeCache(key, obj) {
  try { fs.writeFileSync(cachePath(key), JSON.stringify(obj)); } catch {}
}

async function fetchJson(url, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'launch-survival-backtester/1.0' },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`upstream HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(t); }
}

function lastSolFromSnapshot() {
  try {
    const snap = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'snapshot.json'), 'utf8'));
    const h = snap.sol_usd_hourly || [];
    return h.length ? h[h.length - 1][1] : null;
  } catch { return null; }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const p = url.pathname;

    if (p === '/api/snapshot') {
      try {
        const data = fs.readFileSync(path.join(ROOT, 'data', 'snapshot.json'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(data);
      } catch {
        sendJson(res, 404, { error: 'snapshot_missing', message: 'data/snapshot.json not found. Run: node tools/build-snapshot.mjs' });
      }
      return;
    }

    if (p === '/api/sol-price') {
      const cached = readCache('sol-price', 60 * 1000);
      if (cached) return sendJson(res, 200, cached);
      try {
        const key = process.env.COINGECKO_API_KEY;
        const u = 'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd' +
          (key ? `&x_cg_demo_api_key=${encodeURIComponent(key)}` : '');
        const j = await fetchJson(u, 15000);
        const price = j?.solana?.usd;
        if (typeof price !== 'number') throw new Error('unexpected CoinGecko response');
        const out = { sol_usd: price, source: 'CoinGecko API v3 /simple/price', cached: false };
        writeCache('sol-price', out);
        return sendJson(res, 200, out);
      } catch (e) {
        const fallback = lastSolFromSnapshot();
        if (fallback != null) {
          return sendJson(res, 200, { sol_usd: fallback, source: 'snapshot fallback (CoinGecko unreachable)', cached: true, warning: String(e.message || e) });
        }
        return sendJson(res, 502, { error: 'sol_price_unavailable', message: `CoinGecko unreachable and no snapshot fallback: ${e.message || e}` });
      }
    }

    if (p === '/api/live/new-pools') {
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const key = `new-pools-p${page}`;
      const cached = readCache(key, 5 * 60 * 1000);
      if (cached) return sendJson(res, 200, cached);
      try {
        const j = await fetchJson(`https://api.geckoterminal.com/api/v2/networks/solana/new_pools?page=${page}`);
        writeCache(key, j);
        return sendJson(res, 200, j);
      } catch (e) {
        return sendJson(res, 502, { error: 'geckoterminal_unavailable', message: String(e.message || e) });
      }
    }

    if (p === '/api/live/ohlcv') {
      const pool = url.searchParams.get('pool');
      const before = url.searchParams.get('before') || '';
      if (!pool || !/^[A-Za-z0-9]{32,44}$/.test(pool)) {
        return sendJson(res, 400, { error: 'bad_pool', message: 'query param pool must be a Solana pool address' });
      }
      const key = `ohlcv-${pool}-${before || 'latest'}`;
      const cached = readCache(key, 60 * 60 * 1000);
      if (cached) return sendJson(res, 200, cached);
      try {
        const qs = new URLSearchParams({ aggregate: '1', limit: '1000', currency: 'usd' });
        if (before) qs.set('before_timestamp', before);
        const j = await fetchJson(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/minute?${qs}`);
        writeCache(key, j);
        return sendJson(res, 200, j);
      } catch (e) {
        return sendJson(res, 502, { error: 'geckoterminal_unavailable', message: String(e.message || e) });
      }
    }

    // Static files.
    let file = p === '/' ? '/index.html' : p;
    const fp = path.normalize(path.join(PUBLIC, file));
    if (!fp.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
      res.end(data);
    });
  } catch (e) {
    console.error('server error:', e);
    try { sendJson(res, 500, { error: 'server_error', message: String(e.message || e) }); } catch {}
  }
});

server.listen(PORT, () => console.log(`Launch Survival running at http://localhost:${PORT}`));
