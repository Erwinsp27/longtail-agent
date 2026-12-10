'use strict';

// Vercel Serverless Function for GET /api/trending.
// Native filesystem routing (no vercel.json rewrite): force the canonical
// path so the shared handler routes correctly no matter what URL shape
// Vercel delivers to the function.

const handleRequest = require('../server');

module.exports = (req, res) => {
  req.url = '/api/trending';
  return handleRequest(req, res);
};
