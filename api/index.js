'use strict';

// Vercel Serverless Function entry point for /api/index.
//
// API routes are served by per-route files under api/ via native
// filesystem routing (api/radar.js, api/health.js, ...), each forcing its
// canonical path. This file is only a plain passthrough for direct
// /api/index requests; it carries no routing logic of its own.

module.exports = require('../server');
