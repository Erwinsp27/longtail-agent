// LongTail Agent — Solana long-tail token research agent.
// Dependency-free Node server. Serves the static frontend and JSON API
// routes backed by the CoinGecko API (core data source) and read-only
// Solana mainnet RPC calls. No signing, no wallet connection, no keys
// in the browser: the optional CoinGecko key lives server-side only.
//
// CoinGecko endpoints used:
//   GET /coins/markets (category=solana-ecosystem, market_cap descending
//   page, re-sorted ascending locally — the API's ascending order
//   returns zero-market-cap rows first)
//   GET /search/trending
//   GET /coins/:id
//   GET /search
//   GET /simple/token_price/solana
//   GET /simple/price
// Solana JSON-RPC (public mainnet endpoint, reads only):
//   getBalance, getTokenAccountsByOwner (jsonParsed, SPL Token program)
//
// When the live CoinGecko API is unreachable, /api/radar and
// /api/trending fall back to the clearly labelled bundled sample data
// in data/sample.json, and the UI shows a visible "sample data" badge.
// Sample data is NEVER presented as live data.

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const SAMPLE_FILE = path.join(__dirname, 'data', 'sample.json');

const CG_KEY = process.env.COINGECKO_API_KEY || '';
// Hackathon key is a Pro (Analyst) key: with a key set, default to the Pro
// API; without one, use the free public API. An explicit
// COINGECKO_API_BASE_URL always wins.
const CG_BASE = (process.env.COINGECKO_API_BASE_URL ||
  (CG_KEY ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3')).replace(/\/+$/, '');
const SOLANA_RPC_URL = 'https://api.mainnet-beta.solana.com';
const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const CACHE_TTL_MS = 60_000;
const SMALL_CAP_MAX_USD = 100_000_000; // long-tail: below $100M market cap
const RADAR_LIMIT = 30;
const ATTRIBUTION = 'Data by CoinGecko';

// Curated Solana-ecosystem ids/symbols used ONLY to highlight
// Solana-related entries in the trending list (the trending endpoint
// itself does not return categories).
const SOLANA_IDS = new Set([
  'solana', 'jupiter', 'raydium', 'bonk', 'dogwifcoin', 'pyth-network',
  'orca', 'jito', 'drift-protocol', 'kamino', 'popcat', 'marinade',
  'helium', 'saros', 'meteora', 'tensor', 'jupiter-staked-sol',
  'marinade-staked-sol', 'lido-staked-sol', 'wrapped-solana',
]);
const SOLANA_SYMBOLS = new Set([
  'SOL', 'JUP', 'RAY', 'BONK', 'WIF', 'PYTH', 'ORCA', 'JTO', 'DRIFT',
  'KMNO', 'POPCAT', 'MNDE', 'HNT', 'SAROS', 'MET', 'TNSR', 'JUPSOL',
  'MSOL', 'STSOL', 'WSOL',
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const cache = new Map(); // key -> { at, payload }

function cacheGet(key) {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.at < CACHE_TTL_MS) return entry.payload;
  cache.delete(key);
  return null;
}

function cacheSet(key, payload) {
  cache.set(key, { at: Date.now(), payload });
}

function loadSampleTokens() {
  const raw = JSON.parse(fs.readFileSync(SAMPLE_FILE, 'utf8'));
  return raw.tokens || [];
}

async function fetchJson(url, { headers = {}, timeoutMs = 12000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', ...headers },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`upstream HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function cgHeaders() {
  // Optional Pro/Analyst key, sent server-side only, never to the browser.
  return CG_KEY ? { 'x-cg-pro-api-key': CG_KEY } : {};
}

function cgUrl(pathname, params = {}) {
  const url = new URL(CG_BASE + pathname);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  return url.toString();
}

async function cgFetch(pathname, params = {}) {
  return fetchJson(cgUrl(pathname, params), { headers: cgHeaders() });
}

function numOrZero(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

// Momentum score (documented in README):
//   momentum = 0.6 * change7d + 0.4 * change24h
//              + 5 * log10(1 + volume24h / marketCap)
// Missing values count as 0. Higher = stronger recent momentum
// relative to size. It is a transparent heuristic, not a prediction.
function momentumScore(t) {
  const c24 = numOrZero(t.price_change_percentage_24h);
  const c7d = numOrZero(t.price_change_percentage_7d_in_currency);
  const mc = numOrZero(t.market_cap);
  const vol = numOrZero(t.total_volume);
  const turnover = mc > 0 ? vol / mc : 0;
  const score = 0.6 * c7d + 0.4 * c24 + 5 * Math.log10(1 + turnover);
  return Math.round(score * 100) / 100;
}

function normalizeMarketToken(c) {
  return {
    id: c.id,
    symbol: (c.symbol || '').toUpperCase(),
    name: c.name,
    image: c.image || '',
    current_price: c.current_price ?? null,
    market_cap: c.market_cap ?? null,
    total_volume: c.total_volume ?? null,
    price_change_percentage_24h:
      c.price_change_percentage_24h ?? null,
    price_change_percentage_7d_in_currency:
      c.price_change_percentage_7d_in_currency ?? null,
  };
}

async function getRadar() {
  const cached = cacheGet('radar');
  if (cached) return cached;
  try {
    // NOTE: the API's market_cap_asc order returns zero-market-cap rows
    // first, so we fetch one descending page (250 rows) and sort
    // ascending locally. One upstream call per refresh (60s cache).
    const body = await cgFetch('/coins/markets', {
      vs_currency: 'usd',
      category: 'solana-ecosystem',
      order: 'market_cap_desc',
      per_page: 250,
      page: 1,
      sparkline: false,
      price_change_percentage: '24h,7d',
    });
    const tokens = (Array.isArray(body) ? body : [])
      .map(normalizeMarketToken)
      .filter((t) => t.market_cap !== null && t.market_cap > 0 &&
        t.market_cap < SMALL_CAP_MAX_USD)
      .sort((a, b) => a.market_cap - b.market_cap)
      .slice(0, RADAR_LIMIT)
      .map((t) => ({ ...t, momentum_score: momentumScore(t) }));
    const payload = {
      source: 'live',
      fetchedAt: new Date().toISOString(),
      attribution: ATTRIBUTION,
      count: tokens.length,
      smallCapMaxUsd: SMALL_CAP_MAX_USD,
      momentumLeaders: [...tokens]
        .sort((a, b) => b.momentum_score - a.momentum_score)
        .slice(0, 5),
      tokens,
    };
    cacheSet('radar', payload);
    return payload;
  } catch (err) {
    // Honest fallback: clearly labelled sample data, never silent.
    const tokens = loadSampleTokens()
      .map((t) => ({ ...t, momentum_score: momentumScore(t) }))
      .sort((a, b) => a.market_cap - b.market_cap);
    return {
      source: 'sample',
      fetchedAt: new Date().toISOString(),
      attribution: ATTRIBUTION,
      warning: `Live CoinGecko API unreachable (${err.message}). Showing bundled sample data.`,
      count: tokens.length,
      smallCapMaxUsd: SMALL_CAP_MAX_USD,
      momentumLeaders: [...tokens]
        .sort((a, b) => b.momentum_score - a.momentum_score)
        .slice(0, 5),
      tokens,
    };
  }
}

async function getTrending() {
  const cached = cacheGet('trending');
  if (cached) return cached;
  try {
    const body = await cgFetch('/search/trending');
    const items = ((body && body.coins) || []).map((entry) => {
      const item = entry.item || {};
      const id = String(item.id || '').toLowerCase();
      const symbol = String(item.symbol || '').toUpperCase();
      return {
        id: item.id,
        coin_id: item.coin_id ?? null,
        name: item.name,
        symbol,
        market_cap_rank: item.market_cap_rank ?? null,
        thumb: item.thumb || '',
        price_btc: item.price_btc ?? null,
        price_change_24h_usd:
          (item.data && item.data.price_change_percentage_24h &&
            item.data.price_change_percentage_24h.usd) ?? null,
        solana_related:
          SOLANA_IDS.has(id) || SOLANA_SYMBOLS.has(symbol) ||
          String(item.name || '').toLowerCase().includes('solana'),
      };
    });
    const payload = {
      source: 'live',
      fetchedAt: new Date().toISOString(),
      attribution: ATTRIBUTION,
      count: items.length,
      items,
    };
    cacheSet('trending', payload);
    return payload;
  } catch (err) {
    const tokens = loadSampleTokens()
      .map((t) => ({ ...t, momentum_score: momentumScore(t) }))
      .sort((a, b) => numOrZero(b.price_change_percentage_24h) -
        numOrZero(a.price_change_percentage_24h))
      .slice(0, 5);
    return {
      source: 'sample',
      fetchedAt: new Date().toISOString(),
      attribution: ATTRIBUTION,
      warning: `Live CoinGecko API unreachable (${err.message}). Showing sample movers.`,
      count: tokens.length,
      items: tokens.map((t) => ({
        id: t.id,
        coin_id: null,
        name: t.name,
        symbol: t.symbol,
        market_cap_rank: null,
        thumb: t.image || '',
        price_btc: null,
        price_change_24h_usd: t.price_change_percentage_24h,
        solana_related: true,
      })),
    };
  }
}

async function getTokenDetail(id) {
  const cacheKey = `token:${id}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;
  try {
    const body = await cgFetch(`/coins/${encodeURIComponent(id)}`, {
      localization: false,
      tickers: false,
      market_data: true,
      community_data: false,
      developer_data: false,
      sparkline: false,
    });
    const md = body.market_data || {};
    const payload = {
      source: 'live',
      fetchedAt: new Date().toISOString(),
      attribution: ATTRIBUTION,
      id: body.id,
      symbol: (body.symbol || '').toUpperCase(),
      name: body.name,
      image: (body.image && (body.image.large || body.image.small)) || '',
      description: body.description && body.description.en
        ? body.description.en.replace(/<[^>]*>/g, '').slice(0, 600)
        : '',
      homepage: (body.links && body.links.homepage &&
        body.links.homepage.find(Boolean)) || '',
      twitter: (body.links && body.links.twitter_screen_name) || '',
      market_data: {
        current_price_usd: md.current_price ? md.current_price.usd ?? null : null,
        market_cap_usd: md.market_cap ? md.market_cap.usd ?? null : null,
        total_volume_usd: md.total_volume ? md.total_volume.usd ?? null : null,
        price_change_24h: md.price_change_percentage_24h ?? null,
        price_change_7d: md.price_change_percentage_7d ?? null,
        ath_usd: md.ath ? md.ath.usd ?? null : null,
        ath_date_usd: md.ath_date ? md.ath_date.usd ?? null : null,
        atl_usd: md.atl ? md.atl.usd ?? null : null,
        circulating_supply: md.circulating_supply ?? null,
        total_supply: md.total_supply ?? null,
        max_supply: md.max_supply ?? null,
      },
    };
    cacheSet(cacheKey, payload);
    return payload;
  } catch (err) {
    const sample = loadSampleTokens().find((t) => t.id === id);
    if (!sample) {
      const notFound = new Error('Token not found');
      notFound.status = 404;
      throw notFound;
    }
    return {
      source: 'sample',
      fetchedAt: new Date().toISOString(),
      attribution: ATTRIBUTION,
      warning: `Live CoinGecko API unreachable (${err.message}). Showing bundled sample data.`,
      id: sample.id,
      symbol: sample.symbol,
      name: sample.name,
      image: sample.image || '',
      description: 'Sample entry bundled with the repo (live API unreachable).',
      homepage: '',
      twitter: '',
      market_data: {
        current_price_usd: sample.current_price,
        market_cap_usd: sample.market_cap,
        total_volume_usd: sample.total_volume,
        price_change_24h: sample.price_change_percentage_24h,
        price_change_7d: sample.price_change_percentage_7d_in_currency,
        ath_usd: null,
        ath_date_usd: null,
        atl_usd: null,
        circulating_supply: null,
        total_supply: null,
        max_supply: null,
      },
    };
  }
}

// Solana JSON-RPC POST helper (reads only: getBalance,
// getTokenAccountsByOwner). No signing, no keypairs, no transactions.
async function rpcPost(method, params, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(SOLANA_RPC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`);
    const body = await res.json();
    if (body.error) throw new Error(`Solana RPC: ${body.error.message || 'unknown error'}`);
    return body.result;
  } finally {
    clearTimeout(timer);
  }
}

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isValidSolanaAddress(addr) {
  return typeof addr === 'string' && BASE58_RE.test(addr);
}

// Simple per-IP rate limit for the wallet route (30 req/min/IP).
const walletHits = new Map(); // ip -> [timestamps]
function walletRateLimited(ip) {
  const now = Date.now();
  const hits = (walletHits.get(ip) || []).filter((t) => now - t < 60_000);
  if (hits.length >= 30) return true;
  hits.push(now);
  walletHits.set(ip, hits);
  return false;
}

async function getWallet(address) {
  const balanceResult = await rpcPost('getBalance', [address]);
  const lamports = balanceResult && balanceResult.value;
  const solBalance = typeof lamports === 'number' ? lamports / 1e9 : null;

  const tokenAccounts = await rpcPost('getTokenAccountsByOwner', [
    address,
    { programId: TOKEN_PROGRAM_ID },
    { encoding: 'jsonParsed' },
  ]);
  const accounts = (tokenAccounts && tokenAccounts.value) || [];
  const seen = new Map(); // mint -> uiAmount
  for (const entry of accounts.slice(0, 100)) {
    const info = entry && entry.account && entry.account.data &&
      entry.account.data.parsed && entry.account.data.parsed.info;
    if (!info || !info.mint) continue;
    const amt = info.tokenAmount || {};
    const ui = typeof amt.uiAmount === 'number' ? amt.uiAmount : 0;
    if (ui > 0) seen.set(info.mint, (seen.get(info.mint) || 0) + ui);
  }
  const mints = [...seen.keys()];
  let prices = {};
  let solPriceUsd = null;
  try {
    if (mints.length > 0) {
      prices = await cgFetch('/simple/token_price/solana', {
        contract_addresses: mints.slice(0, 50).join(','),
        vs_currencies: 'usd',
      });
    }
    const solPrice = await cgFetch('/simple/price', {
      ids: 'solana',
      vs_currencies: 'usd',
    });
    solPriceUsd = solPrice && solPrice.solana ? solPrice.solana.usd ?? null : null;
  } catch (err) {
    // Price enrichment is best-effort; balances stay accurate.
    prices = {};
    solPriceUsd = null;
  }
  const tokens = mints.map((mint) => {
    const usd = prices[mint] ? prices[mint].usd ?? null : null;
    const balance = seen.get(mint);
    return {
      mint,
      balance,
      price_usd: usd,
      value_usd: usd !== null ? Math.round(balance * usd * 100) / 100 : null,
    };
  }).sort((a, b) => (b.value_usd || 0) - (a.value_usd || 0));

  return {
    source: 'solana-rpc',
    fetchedAt: new Date().toISOString(),
    attribution: ATTRIBUTION,
    address,
    sol_balance: solBalance,
    sol_price_usd: solPriceUsd,
    sol_value_usd: solBalance !== null && solPriceUsd !== null
      ? Math.round(solBalance * solPriceUsd * 100) / 100
      : null,
    token_account_count: accounts.length,
    tokens,
  };
}

function card(kind, title, items, extra = {}) {
  return { kind, title, items, attribution: ATTRIBUTION, ...extra };
}

// Rule-based research agent. No LLM, no API key: intents are matched
// against the query string and answered from the live API routes above.
async function answerAsk(q) {
  const query = q.trim();
  const lower = query.toLowerCase();
  const cards = [];
  let intent = 'overview';

  const walletMatch = query.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
  if (/\bwallet\b/.test(lower) || walletMatch) {
    intent = 'wallet';
    if (!walletMatch || !isValidSolanaAddress(walletMatch[0])) {
      cards.push(card('info', 'Wallet lookup', [
        'Paste a valid Solana wallet address (32–44 base58 characters).',
        'Example: paste the address after the word "wallet".',
      ]));
      return { query, intent, source: 'none', cards };
    }
    const wallet = await getWallet(walletMatch[0]);
    const lines = [
      `SOL balance: ${wallet.sol_balance ?? 'unknown'} SOL` +
        (wallet.sol_value_usd !== null ? ` (~$${wallet.sol_value_usd})` : ''),
      `SPL token accounts found: ${wallet.token_account_count}, ` +
        `${wallet.tokens.length} with a non-zero balance.`,
    ];
    cards.push(card('wallet', `Wallet ${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}`, lines, {
      wallet,
    }));
    return { query, intent, source: wallet.source, cards };
  }

  if (lower.includes('trend')) {
    intent = 'trending';
    const trending = await getTrending();
    cards.push(card('trending', 'Trending now', trending.items.slice(0, 7).map((t) =>
      `${t.name} (${t.symbol})${t.solana_related ? ' · Solana ecosystem' : ''}` +
      (t.price_change_24h_usd !== null ? ` · 24h ${t.price_change_24h_usd.toFixed(2)}%` : '')),
    { source: trending.source }));
    return { query, intent, source: trending.source, cards };
  }

  if (lower.includes('gainer')) {
    intent = 'gainers';
    const radar = await getRadar();
    const top = [...radar.tokens]
      .filter((t) => t.price_change_percentage_24h !== null)
      .sort((a, b) => b.price_change_percentage_24h - a.price_change_percentage_24h)
      .slice(0, 5);
    cards.push(card('list', 'Top 24h gainers (Solana long-tail)', top.map((t) =>
      `${t.name} (${t.symbol}) — $${t.current_price} · 24h ${t.price_change_percentage_24h.toFixed(2)}% · mkt cap $${Math.round(t.market_cap).toLocaleString('en-US')}`),
    { source: radar.source }));
    return { query, intent, source: radar.source, cards };
  }

  if (lower.includes('loser')) {
    intent = 'losers';
    const radar = await getRadar();
    const bottom = [...radar.tokens]
      .filter((t) => t.price_change_percentage_24h !== null)
      .sort((a, b) => a.price_change_percentage_24h - b.price_change_percentage_24h)
      .slice(0, 5);
    cards.push(card('list', 'Top 24h losers (Solana long-tail)', bottom.map((t) =>
      `${t.name} (${t.symbol}) — $${t.current_price} · 24h ${t.price_change_percentage_24h.toFixed(2)}% · mkt cap $${Math.round(t.market_cap).toLocaleString('en-US')}`),
    { source: radar.source }));
    return { query, intent, source: radar.source, cards };
  }

  if (lower.includes('low cap') || lower.includes('small cap') ||
      lower.includes('micro') || lower.includes('momentum')) {
    intent = lower.includes('momentum') ? 'momentum' : 'low-cap';
    const radar = await getRadar();
    const leaders = radar.momentumLeaders || [];
    cards.push(card('list', 'Momentum leaders (small caps, transparent score)', leaders.map((t) =>
      `${t.name} (${t.symbol}) — momentum ${t.momentum_score} · 7d ${t.price_change_percentage_7d_in_currency !== null ? t.price_change_percentage_7d_in_currency.toFixed(2) + '%' : 'n/a'} · mkt cap $${Math.round(t.market_cap).toLocaleString('en-US')}`),
    { source: radar.source }));
    cards.push(card('info', 'How the momentum score works', [
      'momentum = 0.6 × 7d change + 0.4 × 24h change + 5 × log10(1 + volume / market cap).',
      'Missing values count as 0. It is a heuristic for sorting research, not a prediction.',
    ]));
    return { query, intent, source: radar.source, cards };
  }

  const tokenMatch = lower.match(/^token\s+(.+)$/) ||
    lower.match(/^(?:what is|about|show|info(?:rmation)? on)\s+(.+)$/);
  if (tokenMatch) {
    intent = 'token';
    const term = tokenMatch[1].replace(/[^a-z0-9 $.-]/gi, '').trim();
    const search = await cgFetch('/search', { query: term });
    const first = search && search.coins && search.coins[0];
    if (!first) {
      cards.push(card('info', 'No match', [`No coin found for "${term}". Try a name or symbol like "bonk" or "jupiter".`]));
      return { query, intent, source: 'live', cards };
    }
    const detail = await getTokenDetail(first.id);
    const md = detail.market_data;
    cards.push(card('token', `${detail.name} (${detail.symbol})`, [
      `Price: ${md.current_price_usd !== null ? '$' + md.current_price_usd : 'n/a'}`,
      `Market cap: ${md.market_cap_usd !== null ? '$' + Math.round(md.market_cap_usd).toLocaleString('en-US') : 'n/a'}`,
      `24h: ${md.price_change_24h !== null ? md.price_change_24h.toFixed(2) + '%' : 'n/a'} · 7d: ${md.price_change_7d !== null ? md.price_change_7d.toFixed(2) + '%' : 'n/a'}`,
      detail.description ? detail.description.slice(0, 280) : '',
    ], { source: detail.source, token: detail }));
    return { query, intent, source: detail.source, cards };
  }

  // Default: overview.
  const [radar, trending] = await Promise.all([getRadar(), getTrending()]);
  cards.push(card('list', 'Momentum leaders right now', (radar.momentumLeaders || []).map((t) =>
    `${t.name} (${t.symbol}) — momentum ${t.momentum_score} · mkt cap $${Math.round(t.market_cap).toLocaleString('en-US')}`),
  { source: radar.source }));
  cards.push(card('trending', 'Trending', trending.items.slice(0, 5).map((t) =>
    `${t.name} (${t.symbol})${t.solana_related ? ' · Solana ecosystem' : ''}`),
  { source: trending.source }));
  cards.push(card('info', 'What to ask', [
    'Try: "gainers", "losers", "low cap", "trending", "momentum", "token bonk", or "wallet <address>".',
    'This agent is rule-based over live CoinGecko + Solana RPC data — not an LLM.',
  ]));
  return {
    query,
    intent,
    source: radar.source === 'sample' || trending.source === 'sample' ? 'sample' : 'live',
    cards,
  };
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function handleRequest(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    if (pathname === '/api/health') {
      sendJson(res, 200, {
        status: 'ok',
        time: new Date().toISOString(),
        coingecko_key_configured: Boolean(CG_KEY),
        cache_ttl_seconds: CACHE_TTL_MS / 1000,
        attribution: ATTRIBUTION,
      });
      return;
    }

    if (pathname === '/api/radar') {
      sendJson(res, 200, await getRadar());
      return;
    }

    if (pathname === '/api/trending') {
      sendJson(res, 200, await getTrending());
      return;
    }

    if (pathname.startsWith('/api/token/')) {
      const id = decodeURIComponent(pathname.slice('/api/token/'.length)).trim();
      if (!id || id.length > 100 || !/^[a-z0-9][a-z0-9-]*$/i.test(id)) {
        sendJson(res, 400, { error: 'Invalid token id.' });
        return;
      }
      try {
        sendJson(res, 200, await getTokenDetail(id.toLowerCase()));
      } catch (err) {
        sendJson(res, err.status || 502, { error: err.message });
      }
      return;
    }

    if (pathname === '/api/wallet') {
      const address = (url.searchParams.get('address') || '').trim();
      if (!isValidSolanaAddress(address)) {
        sendJson(res, 400, {
          error: 'Invalid Solana address. Expected 32–44 base58 characters.',
        });
        return;
      }
      const ip = req.socket.remoteAddress || 'unknown';
      if (walletRateLimited(ip)) {
        sendJson(res, 429, { error: 'Too many wallet lookups. Please wait a minute.' });
        return;
      }
      try {
        sendJson(res, 200, await getWallet(address));
      } catch (err) {
        sendJson(res, 502, { error: `Solana lookup failed: ${err.message}` });
      }
      return;
    }

    if (pathname === '/api/ask') {
      const q = (url.searchParams.get('q') || '').trim();
      if (!q) {
        sendJson(res, 400, { error: 'Missing query parameter "q".' });
        return;
      }
      if (q.length > 200) {
        sendJson(res, 400, { error: 'Query too long (max 200 characters).' });
        return;
      }
      try {
        sendJson(res, 200, await answerAsk(q));
      } catch (err) {
        sendJson(res, 502, { error: `Research failed: ${err.message}` });
      }
      return;
    }

    if (pathname.startsWith('/api/')) {
      // TEMP DIAGNOSTIC (revert next commit): echo the path actually seen
      // on Vercel so the rewrite shape can be fixed from evidence.
      sendJson(res, 404, {
        error: 'Unknown API route.',
        seen: pathname,
        debug: req._vercelDebug || null,
      });
      return;
    }

    // Static files.
    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    let filePath = path.join(
      PUBLIC_DIR,
      pathname === '/' ? 'index.html' : pathname
    );
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
      });
      res.end(data);
    });
  } catch (err) {
    sendJson(res, 500, { error: `Server error: ${err.message}` });
  }
}

// Local-dev server. On Vercel, api/index.js reuses handleRequest as a
// Serverless Function and no listener is started here.
const server = http.createServer(handleRequest);

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`LongTail Agent listening on http://localhost:${PORT}`);
    console.log(`CoinGecko base: ${CG_BASE} | key configured: ${Boolean(CG_KEY)}`);
  });
}

module.exports = handleRequest;
