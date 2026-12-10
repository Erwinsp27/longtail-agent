'use strict';

// Vercel Serverless Function for GET /api/health.
// Native filesystem routing (no vercel.json rewrite): force the canonical
// path so the shared handler routes correctly no matter what URL shape
// Vercel delivers to the function.

const handleRequest = require('../server');

module.exports = (req, res) => {
  req.url = '/api/health';
  return handleRequest(req, res);
};
