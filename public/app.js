// LongTail Agent frontend — vanilla JS, no build step.
// Every data view carries CoinGecko attribution. When the server reports
// source "sample", a visible badge is shown and live prices are not claimed.
'use strict';

const $ = (sel) => document.querySelector(sel);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function fmtUsd(v, digits) {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a';
  if (v === 0) return '$0';
  if (Math.abs(v) < 0.01) return '$' + v.toFixed(6);
  if (Math.abs(v) < 1) return '$' + v.toFixed(4);
  return '$' + v.toLocaleString('en-US', {
    minimumFractionDigits: digits ?? 2,
    maximumFractionDigits: digits ?? 2,
  });
}

function fmtPct(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a';
  const cls = v > 0 ? 'up' : v < 0 ? 'down' : '';
  const sign = v > 0 ? '+' : '';
  return `<span class="${cls}">${sign}${v.toFixed(2)}%</span>`;
}

function fmtInt(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a';
  return '$' + Math.round(v).toLocaleString('en-US');
}

function setDataBadge(source) {
  const badge = $('#dataBadge');
  if (source === 'live') {
    badge.textContent = 'Live data · CoinGecko API';
    badge.className = 'badge badge-live';
  } else if (source === 'sample') {
    badge.textContent = 'Sample data — live API unreachable';
    badge.className = 'badge badge-sample';
  } else {
    badge.textContent = 'Data source unknown';
    badge.className = 'badge';
  }
}

function showSampleBanner(show) {
  $('#sampleBanner').hidden = !show;
}

let radarTokens = [];
let sortKey = 'market_cap';
let sortDir = 1;

function tokenCell(t) {
  const img = t.image
    ? `<img src="${esc(t.image)}" alt="" loading="lazy" onerror="this.remove()">`
    : `<span class="avatar-fallback">${esc((t.symbol || '?').slice(0, 2))}</span>`;
  return `<span class="token-cell">${img}<span><span class="token-name">${esc(t.name)}</span><br><span class="token-sym">${esc(t.symbol)}</span></span></span>`;
}

function renderRadar() {
  const rows = [...radarTokens].sort((a, b) => {
    const av = a[sortKey];
    const bv = b[sortKey];
    const an = av === null || av === undefined ? (typeof bv === 'string' ? '' : -Infinity) : av;
    const bn = bv === null || bv === undefined ? (typeof av === 'string' ? '' : -Infinity) : bv;
    if (typeof an === 'string') return sortDir * an.localeCompare(bn);
    return sortDir * (an - bn);
  });
  $('#radarBody').innerHTML = rows.map((t) => `<tr>
    <td>${tokenCell(t)}</td>
    <td class="num">${fmtUsd(t.current_price)}</td>
    <td class="num">${fmtPct(t.price_change_percentage_24h)}</td>
    <td class="num">${fmtPct(t.price_change_percentage_7d_in_currency)}</td>
    <td class="num">${fmtInt(t.total_volume)}</td>
    <td class="num">${fmtInt(t.market_cap)}</td>
    <td class="num">${t.momentum_score !== undefined ? t.momentum_score.toFixed(2) : 'n/a'}</td>
  </tr>`).join('') || '<tr><td colspan="7">No tokens returned.</td></tr>';
}

async function loadRadar() {
  try {
    const res = await fetch('/api/radar');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    radarTokens = data.tokens || [];
    setDataBadge(data.source);
    showSampleBanner(data.source === 'sample');
    renderRadar();
    $('#radarUpdated').textContent = data.source === 'live'
      ? `Updated ${new Date(data.fetchedAt).toLocaleTimeString()} · ${data.count} tokens`
      : 'Sample figures — not live prices.';
  } catch (err) {
    $('#radarBody').innerHTML = `<tr><td colspan="7" class="error">Could not load radar: ${esc(err.message)}</td></tr>`;
  }
}

async function loadTrending() {
  try {
    const res = await fetch('/api/trending');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.source === 'sample') showSampleBanner(true);
    $('#trendingList').innerHTML = (data.items || []).map((t) => `<li>
      <span>${esc(t.name)} <span class="token-sym">${esc(t.symbol)}</span>${t.market_cap_rank ? ` · rank #${t.market_cap_rank}` : ''}</span>
      <span>${t.solana_related ? '<span class="pill">Solana ecosystem</span> ' : ''}${t.price_change_24h_usd !== null && t.price_change_24h_usd !== undefined ? fmtPct(t.price_change_24h_usd) : ''}</span>
    </li>`).join('') || '<li>No trending items returned.</li>';
  } catch (err) {
    $('#trendingList').innerHTML = `<li class="error">Could not load trending: ${esc(err.message)}</li>`;
  }
}

document.querySelectorAll('#radarTable th[data-sort]').forEach((th) => {
  th.addEventListener('click', () => {
    const key = th.getAttribute('data-sort');
    if (sortKey === key) sortDir *= -1;
    else { sortKey = key; sortDir = key === 'name' ? 1 : -1; }
    renderRadar();
  });
});

function renderCards(container, cards) {
  if (!cards || cards.length === 0) {
    container.innerHTML = '<p class="error">No answer returned.</p>';
    return;
  }
  container.innerHTML = cards.map((c) => {
    let body = '';
    if (c.kind === 'wallet' && c.wallet) {
      const w = c.wallet;
      body = `<p class="mono">${esc(w.address)}</p>
        <ul>${(c.items || []).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
        ${w.tokens && w.tokens.length ? `<table><thead><tr><th>Token mint</th><th class="num">Balance</th><th class="num">Price</th><th class="num">Value</th></tr></thead><tbody>
        ${w.tokens.map((tk) => `<tr><td class="mono">${esc(tk.mint.slice(0, 8))}…${esc(tk.mint.slice(-4))}</td><td class="num">${tk.balance.toLocaleString('en-US')}</td><td class="num">${tk.price_usd !== null ? fmtUsd(tk.price_usd) : 'n/a'}</td><td class="num">${tk.value_usd !== null ? fmtUsd(tk.value_usd) : 'n/a'}</td></tr>`).join('')}
        </tbody></table>` : '<p>No SPL token balances found.</p>'}
        <p class="attrib">Balances via the public Solana mainnet RPC (read-only) · prices by <a href="https://www.coingecko.com/" target="_blank" rel="noopener">CoinGecko</a></p>`;
    } else {
      body = `<ul>${(c.items || []).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
        <p class="attrib">Data by <a href="https://www.coingecko.com/" target="_blank" rel="noopener">CoinGecko</a></p>`;
    }
    return `<div class="answer-card"><h3>${esc(c.title)}</h3>${body}</div>`;
  }).join('');
}

$('#askForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#askInput').value.trim();
  if (!q) return;
  const box = $('#askResults');
  box.innerHTML = '<p>Researching…</p>';
  try {
    const res = await fetch(`/api/ask?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.source === 'sample') showSampleBanner(true);
    renderCards(box, data.cards);
  } catch (err) {
    box.innerHTML = `<p class="error">Research failed: ${esc(err.message)}</p>`;
  }
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    $('#askInput').value = chip.getAttribute('data-q');
    $('#askForm').dispatchEvent(new Event('submit', { cancelable: true }));
  });
});

$('#tokenForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('#tokenInput').value.trim().toLowerCase();
  const box = $('#tokenResult');
  if (!id) return;
  box.innerHTML = '<p>Loading…</p>';
  try {
    const res = await fetch(`/api/token/${encodeURIComponent(id)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.source === 'sample') showSampleBanner(true);
    const md = data.market_data || {};
    const rows = [
      ['Price', md.current_price_usd !== null && md.current_price_usd !== undefined ? fmtUsd(md.current_price_usd) : 'n/a'],
      ['Market cap', fmtInt(md.market_cap_usd)],
      ['Volume 24h', fmtInt(md.total_volume_usd)],
      ['24h change', md.price_change_24h !== null && md.price_change_24h !== undefined ? md.price_change_24h.toFixed(2) + '%' : 'n/a'],
      ['7d change', md.price_change_7d !== null && md.price_change_7d !== undefined ? md.price_change_7d.toFixed(2) + '%' : 'n/a'],
      ['All-time high', md.ath_usd !== null && md.ath_usd !== undefined ? fmtUsd(md.ath_usd) + (md.ath_date_usd ? ` (${new Date(md.ath_date_usd).toLocaleDateString()})` : '') : 'n/a'],
      ['Circulating supply', md.circulating_supply !== null && md.circulating_supply !== undefined ? Number(md.circulating_supply).toLocaleString('en-US') : 'n/a'],
      ['Homepage', data.homepage ? `<a href="${esc(data.homepage)}" target="_blank" rel="noopener">${esc(data.homepage)}</a>` : 'n/a'],
    ];
    box.innerHTML = `<div class="answer-card"><h3>${esc(data.name)} (${esc(data.symbol)})</h3>
      ${data.description ? `<p>${esc(data.description.slice(0, 400))}</p>` : ''}
      <ul>${rows.map(([k, v]) => `<li><strong>${esc(k)}:</strong> ${v}</li>`).join('')}</ul>
      <p class="attrib">Data by <a href="https://www.coingecko.com/" target="_blank" rel="noopener">CoinGecko</a>${data.source === 'sample' ? ' · sample data' : ''}</p></div>`;
  } catch (err) {
    box.innerHTML = `<p class="error">Lookup failed: ${esc(err.message)}</p>`;
  }
});

$('#walletForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const address = $('#walletInput').value.trim();
  const box = $('#walletResult');
  if (!address) return;
  box.innerHTML = '<p>Checking on-chain…</p>';
  try {
    const res = await fetch(`/api/wallet?address=${encodeURIComponent(address)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    renderCards(box, [{
      kind: 'wallet',
      title: `Wallet ${data.address.slice(0, 6)}…${data.address.slice(-4)}`,
      items: [
        `SOL balance: ${data.sol_balance ?? 'unknown'} SOL` + (data.sol_value_usd !== null ? ` (~$${data.sol_value_usd})` : ''),
        `SPL token accounts: ${data.token_account_count}, ${data.tokens.length} with a non-zero balance.`,
      ],
      wallet: data,
    }]);
  } catch (err) {
    box.innerHTML = `<p class="error">Wallet check failed: ${esc(err.message)}</p>`;
  }
});

loadRadar();
loadTrending();
