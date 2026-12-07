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
  // Defensive: if the rewrite routed here with the destination path in
  // req.url (/api/index/...), restore the original /api/... path. When
  // Vercel preserves the original URL, this is a no-op.
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname === '/api/index' || u.pathname.startsWith('/api/index/')) {
      const rest = u.pathname.slice('/api/index'.length);
      req.url = '/api' + rest + u.search;
    }
  } catch {
    // Keep req.url as-is; the handler validates the path itself.
  }
  return handleRequest(req, res);
};
