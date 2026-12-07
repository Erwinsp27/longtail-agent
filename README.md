# LongTail Agent

Solana long-tail token research agent: a rule-based agent over live
CoinGecko market data and read-only Solana onchain lookups. Ask it about
gainers, losers, low caps, trending tokens, or paste a wallet address —
it answers with structured, sourced cards. No LLM, no wallet connection,
no signing, no payments.

Built in December 2026 for the **CoinGecko API × Superteam Solana
Hackathon** (1–15 December 2026), **AI Agents track**.

![LongTail Agent on desktop](screenshots/desktop.png)
![LongTail Agent on mobile](screenshots/mobile.png)

## Quick start

Requirements: Node.js 18 or newer. No npm dependencies — the server uses
only the Node standard library.

```bash
git clone https://github.com/Erwinsp27/longtail-agent.git
cd longtail-agent
npm start
```

Open http://localhost:3000 in a browser.

The server listens on `PORT` (default `3000`).

## Environment variables

Copy `.env.example` to `.env` if you want to set a key:

```bash
cp .env.example .env
```

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `COINGECKO_API_KEY` | No | *(empty)* | Optional CoinGecko Pro/Analyst key (the hackathon key). When set, it is sent server-side only as the `x-cg-pro-api-key` header. Never commit a key — `.env` is gitignored. |
| `COINGECKO_API_BASE_URL` | No | Pro API when a key is set, public API otherwise | CoinGecko API base URL. An explicit value always wins. |
| `PORT` | No | `3000` | HTTP port the app listens on. |

With no key set, the app uses the free public CoinGecko API with a
60-second in-memory cache. If the live API is unreachable, the radar and
trending views fall back to the clearly labelled bundled sample data in
`data/sample.json`, and the UI shows a visible "sample data" badge.
Sample data is never presented as live data.

## How CoinGecko API is used

CoinGecko is the **core data source** of this product. Every price,
market-cap, volume, and trending figure in the app comes from these
endpoints (all under `COINGECKO_API_BASE_URL` — Pro API when a key is set,
public API otherwise):

| Endpoint | Used by | Purpose |
|---|---|---|
| `GET /coins/markets?category=solana-ecosystem&price_change_percentage=24h,7d` | `GET /api/radar` | Long-tail Solana-ecosystem tokens, filtered to market caps under $100M and sorted smallest-first. One descending page of 250 rows is fetched and re-sorted ascending locally, because the API's ascending order returns zero-market-cap rows first. |
| `GET /search/trending` | `GET /api/trending` | Trending coins; Solana-ecosystem entries are highlighted with a curated id/symbol list. |
| `GET /coins/:id` | `GET /api/token/:id` | Token detail: price, market cap, volume, 24h/7d change, ATH/ATL, supply, description, links. |
| `GET /search` | `GET /api/ask` (token intent) | Resolve a typed name/symbol to a CoinGecko id. |
| `GET /simple/token_price/solana` | `GET /api/wallet` | USD prices for SPL token mints held by a wallet. |
| `GET /simple/price?ids=solana` | `GET /api/wallet` | SOL price in USD, to value a wallet's SOL balance. |

Rules the server follows:

- **Server-side only.** API calls happen in `server.js`. The browser
  never sees a key, and no key is ever committed (see `.gitignore`).
- **Caching.** Successful CoinGecko responses are cached in memory for
  60 seconds so a page refresh does not repeat upstream calls.
- **Timeouts.** Upstream calls time out after ~12 seconds and surface a
  clean error or the labelled sample fallback instead of hanging.
- **Attribution.** Every data view shows "Data by CoinGecko" with a link
  to https://www.coingecko.com/, and every API response carries an
  `attribution` field. See "Attribution" below.

## How Solana is used

Solana is used **read-only, via the public mainnet JSON-RPC endpoint**
(`https://api.mainnet-beta.solana.com`). No wallet connection flow, no
signing, no transactions, no private keys, no payments anywhere in the
product.

| RPC method | Used by | Purpose |
|---|---|---|
| `getBalance` | `GET /api/wallet` | SOL balance (lamports → SOL) of a pasted address. |
| `getTokenAccountsByOwner` (SPL Token program, `jsonParsed`) | `GET /api/wallet` | SPL token accounts owned by the address; non-zero balances are enriched with CoinGecko USD prices. |

Input rules: the address must match Solana's base58 format
(32–44 characters, no `0`, `O`, `I`, or `l`); anything else is
rejected with a clean `400` error. The wallet route is rate-limited
(30 requests/minute per IP). The frontend has no wallet-connect
buttons and no payment UI.

## The research agent (`GET /api/ask`)

The agent is **rule-based, not an LLM**: it matches intents in the
query string and answers from the API routes above. Supported intents:

| Query example | Intent | Answer |
|---|---|---|
| `gainers` | Top 24h gainers | 5 biggest 24h risers from the radar list. |
| `losers` | Top 24h losers | 5 biggest 24h fallers from the radar list. |
| `low cap` / `momentum` | Momentum leaders | 5 highest momentum scores + the formula, in plain words. |
| `trending` | Trending | Current trending coins, Solana entries highlighted. |
| `token bonk` | Token lookup | Detail card for the best search match. |
| `wallet <address>` | Wallet lookup | SOL balance + SPL holdings, read-only. |
| anything else | Overview | Momentum leaders + trending + what to ask. |

Every answer card carries CoinGecko attribution. The agent is honest
about its limits in the UI: it is a deterministic rules layer over live
API data, and its scores are heuristics, not predictions.

## Momentum score

Each radar token gets a transparent momentum score:

```
momentum = 0.6 × change7d + 0.4 × change24h + 5 × log10(1 + volume24h / marketCap)
```

- `change7d` / `change24h` are percentage changes from CoinGecko.
- The turnover term rewards tokens whose 24h volume is large relative
  to their market cap (unusual activity for their size).
- Missing values count as 0. Scores are rounded to 2 decimals.
- The score is a sorting heuristic for research. It is **not** a
  prediction, a recommendation, or financial advice.

## Project structure

```
longtail-agent/
├── server.js            # dependency-free Node server + API routes
├── public/
│   ├── index.html       # single-page frontend
│   ├── styles.css
│   └── app.js
├── data/
│   └── sample.json      # labelled sample fallback (12 tokens)
├── screenshots/
│   ├── desktop.png
│   └── mobile.png
├── .env.example
├── .gitignore
├── LICENSE
├── package.json
└── README.md
```

## Attribution

Price and market data by [CoinGecko](https://www.coingecko.com/).
Solana balances via the public Solana mainnet RPC (read-only).
CoinGecko attribution is shown on every data view in the UI and in
every API response (`attribution` field).

## Deploy (Vercel Hobby, free — recommended)

Vercel's Hobby plan is free ($0/month) and needs no credit card (card
details are only requested when upgrading to Pro). The app runs as a
Serverless Function: `api/index.js` reuses the same request handler as
the local server, `vercel.json` rewrites `/api/*` to it, and the static
frontend in `public/` is served by Vercel's CDN.

Dashboard steps (no CLI needed):

1. Sign up at Vercel (free Hobby plan) and import the
   `Erwinsp27/longtail-agent` GitHub repo (**Add New → Project →
   Import**).
2. Leave the settings as detected and deploy. The live URL is shown on
   the project page (`https://longtail-agent.vercel.app` by default, or
   a project name you choose).
3. In the project dashboard → **Settings → Environment Variables**,
   add `COINGECKO_API_KEY`: either leave it unset (the app uses the
   free public CoinGecko API) or paste the hackathon Pro key from the
   CoinGecko email, then redeploy. The key is stored only in Vercel,
   never in the repo.

Hobby limits (per Vercel's pricing/docs, checked 7 Dec 2026): 100 GB
fast data transfer, 1M function invocations, 4 CPU-hours Fluid active
CPU and 360 GB-hours provisioned memory per month; functions may run up
to 300s. There is no sleep/idle shutdown like container hosts, but usage
over the included amounts pauses the feature until the 30-day window
resets. Hobby is for personal, non-commercial use. Note: the 60-second
in-memory cache is per function instance on Vercel, so live API calls
are more frequent than with the long-running server — the Pro key's
higher rate limit covers this.

### Render (blocked — requires a credit card)

`render.yaml` at the repo root is a Render Blueprint for a free web
service, but Render now requires a credit card (temporary $1
authorization) before a Blueprint can be created, so this path is
blocked for card-free deploys. The file is kept for reference only.

## License

MIT — see [LICENSE](LICENSE).

## Notes

- Built in December 2026 for the CoinGecko API × Superteam Solana
  Hackathon (AI Agents track). New code written for this hackathon;
  not a resubmission of any earlier project.
- Not financial advice. Market data changes fast — verify anything
  important on CoinGecko before acting.
