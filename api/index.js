'use strict';

// Vercel Serverless Function entry point.
//
// Reuses the exact request handler that server.js uses for local dev —
// requiring server.js does NOT start a listener (it only listens when run
// directly), so this file just exports the handler for Vercel to invoke
// per request. Static files in public/ are served by Vercel's CDN, and
// vercel.json rewrites /api/* here. No dependencies, no key handling here:
// the optional CoinGecko key is read from the environment server-side only.

const handleRequest = require('../server');

module.exports = async (req, res) => {
  // Normalize the path Vercel delivers. Depending on rewrite handling,
  // req.url may arrive as the original path (/api/radar), as the rewrite
  // destination alone (/api/index), as the destination prepended to the
  // original path (/api/index/api/radar), or with a trailing slash.
  // Strip every leading /api/index or /api/index.js segment, collapse a
  // doubled /api prefix, and drop a trailing slash, so the shared
  // handler always sees the canonical /api/* path it routes on. Local
  // dev paths pass through untouched.
  // TEMP DIAGNOSTIC (revert next commit): record raw vs normalized URL.
  const _rawUrl = req.url;
  try {
    const u = new URL(req.url, 'http://localhost');
    let p = u.pathname;
    let stripped = false;
    for (;;) {
      if (p === '/api/index' || p === '/api/index.js') {
        p = '/';
        stripped = true;
        break;
      }
      if (p.startsWith('/api/index/')) {
        p = p.slice('/api/index'.length);
        stripped = true;
        continue;
      }
      if (p.startsWith('/api/index.js/')) {
        p = p.slice('/api/index.js'.length);
        stripped = true;
        continue;
      }
      break;
    }
    if (stripped && !p.startsWith('/api')) {
      p = p === '/' ? '/api' : '/api' + p;
    }
    if (p.startsWith('/api/api/')) p = p.slice('/api'.length);
    if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
    req.url = p + u.search;
  } catch {
    // Keep req.url as-is; the handler validates the path itself.
  }
  // TEMP DIAGNOSTIC (revert next commit).
  req._vercelDebug = { raw: _rawUrl, normalized: req.url };
  return handleRequest(req, res);
};
