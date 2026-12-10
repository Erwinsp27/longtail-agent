'use strict';

// Vercel Serverless Function for GET /api/token/:id (dynamic route).
// Native filesystem routing (no vercel.json rewrite): the token id comes
// from Vercel's parsed req.query.id; force the canonical path so the
// shared handler routes correctly no matter what URL shape Vercel
// delivers to the function.

const handleRequest = require('../../server');

module.exports = (req, res) => {
  let id = '';
  if (req.query && req.query.id != null) {
    id = String(req.query.id);
  } else {
    try {
      const u = new URL(req.url, 'http://localhost');
      const m = u.pathname.match(/^\/api\/token\/(.+)$/);
      if (m) id = decodeURIComponent(m[1]);
    } catch {
      // Leave id empty; the handler returns a 400 for an invalid id.
    }
  }
  req.url = '/api/token/' + encodeURIComponent(id);
  return handleRequest(req, res);
};
