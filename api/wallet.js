'use strict';

// Vercel Serverless Function for GET /api/wallet?address=...
// Native filesystem routing (no vercel.json rewrite): force the canonical
// path, preserving the query string from the delivered URL when present,
// falling back to Vercel's parsed req.query.

const handleRequest = require('../server');

function searchOf(req) {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.search) return u.search;
  } catch {
    // Fall through to req.query.
  }
  if (req.query && typeof req.query === 'object') {
    const params = new URLSearchParams();
    for (const key of Object.keys(req.query)) {
      params.append(key, String(req.query[key]));
    }
    const qs = params.toString();
    if (qs) return '?' + qs;
  }
  return '';
}

module.exports = (req, res) => {
  req.url = '/api/wallet' + searchOf(req);
  return handleRequest(req, res);
};
