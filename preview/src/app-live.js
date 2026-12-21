'use strict';
/* Aegis Stream — LIVE Stellar testnet frontend (multi-page).
   Every balance, stream and settlement is read from / written to the
   deployed Soroban contracts. No demo state, no mock data.
   Signing: Freighter. Reads: Soroban RPC simulation.
   Page-aware: each page binds only the controls it contains. */
import * as S from '@stellar/stellar-sdk';
import { isConnected, requestAccess, signTransaction, getNetworkDetails } from '@stellar/freighter-api';

const C = {
  usdc: 'CD3WHKWRVFNALOMWL6EAXVD6WLX7MEX64H4RT54KQQGG5EKAYQNYZDCU',
  invoiceToken: 'CAUYYVGKB6TAN57UAKJNG2V2QAYV2LQFWB6WZZJZIZSI4SD73O46BWA5',
  yieldAdapter: 'CC2JT5I7DCZGUGR6TJASZL2V2MLVZLBZE4NRVVYYIBNZLGVE2NQWX2HR',
  yieldVault: 'CDGGJH55XLXRHDMQTPSCDOQJ7YNWBWD56J2FOA5XA2AB32WNYI2GDZCN',
  escrow: 'CBLJS33SZROPCYLIKECX2CSTEOBKBJJRJZL6HKP76CTYNH5GU7RUCIMR',
};
const READ_SOURCE = 'GCG6LUB7B6FZ4NPBTXXSTHSDLPTTZQ3Z6CXMU4HF4M7SYM46ZM7H6HAF';
const RPC = 'https://soroban-testnet.stellar.org';
const PASS = S.Networks.TESTNET;
const server = new S.rpc.Server(RPC);
const $ = id => document.getElementById(id);
const setText = (id, v) => { const e = $(id); if (e) e.textContent = v; };
const setHTML = (id, v) => { const e = $(id); if (e) e.innerHTML = v; };
const val = (id, fallback = '') => { const e = $(id); return e ? e.value : fallback; };
const on = (id, ev, fn) => { const e = $(id); if (e) e[ev] = fn; };
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? sessionStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); sessionStorage.setItem(k, String(v)); } catch {} },
};
const fmt = (units, d = 4) => '$' + (Number(units) / 1e7).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const U = n => BigInt(Math.round(Number(n) * 1e7));
let wallet = null;

const addr = a => new S.Address(a).toScVal();
const i128 = n => S.nativeToScVal(BigInt(n), { type: 'i128' });
const u64 = n => S.nativeToScVal(BigInt(n), { type: 'u64' });
const optAddr = a => a ? addr(a) : S.xdr.ScVal.scvVoid();
const bytes = b => S.xdr.ScVal.scvBytes(b);

/* Settlement ledger = Aegis platform transactions only. Soroban RPC
   getEvents is queried for the Aegis escrow + faucet-token contracts
   below, then every returned event is checked again against the exact
   contract/event allowlist before it can render. Unrelated Stellar
   blockchain transactions never enter this table. */
const PLATFORM_EVENT_KINDS = new Map([
  [C.escrow, new Set(['stream', 'dvp', 'settled', 'claim', 'cancel'])],
  [C.usdc, new Set(['mint'])],
  [C.invoiceToken, new Set(['mint'])],
]);
let chainRows = [];
const chainSeen = new Set();
let ledgerLastLedger = 0;
/* Responsive ledger density: 5 rows on phones so the card stays
   compact, more as the display grows. */
function ledgerPageSize() {
  const width = window.innerWidth || document.documentElement.clientWidth || 0;
  if (width <= 640) return 5;
  if (width <= 1024) return 8;
  if (width <= 1600) return 10;
  return 15;
}
let ledgerPage = 1;
let ledgerRenderedPageSize = ledgerPageSize();
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function ledgerRow(event, detail, amount, hash) {
  const tx = hash ? `<a href="https://lab.stellar.org/transaction/dashboard?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&txDashboard$transactionHash=${hash};;" target="_blank" rel="noopener">${hash.slice(0, 10)}…</a>` : '—';
  return `<tr><td><b>${escHtml(event)}</b></td><td>${escHtml(detail)}</td><td>${escHtml(amount)}</td><td class="mono">${tx}</td></tr>`;
}
function ledgerPageNumbers(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = [...new Set([1, current - 1, current, current + 1, total])]
    .filter(page => page >= 1 && page <= total)
    .sort((a, b) => a - b);
  const windowed = [];
  for (const page of pages) {
    if (windowed.length && page - windowed[windowed.length - 1] > 1) windowed.push('…');
    windowed.push(page);
  }
  return windowed;
}
function renderLedger() {
  const table = $('ledgerTable');
  if (!table) return;
  const pageSize = ledgerPageSize();
  if (pageSize !== ledgerRenderedPageSize) {
    /* Keep the first row the user was looking at in view when a
       resize/rotation crosses a density breakpoint. */
    const firstVisible = (ledgerPage - 1) * ledgerRenderedPageSize;
    ledgerPage = Math.floor(firstVisible / pageSize) + 1;
    ledgerRenderedPageSize = pageSize;
  }
  const totalPages = Math.max(1, Math.ceil(chainRows.length / pageSize));
  ledgerPage = Math.min(Math.max(1, ledgerPage), totalPages);
  const start = (ledgerPage - 1) * pageSize;
  const rows = chainRows.slice(start, start + pageSize);
  table.querySelector('tbody').innerHTML = rows.length ? rows.join('')
    : ledgerRow('LOADING', 'Reading Aegis platform transactions…', '—');

  const pager = $('ledgerPager');
  if (!pager) return;
  const pageButtons = ledgerPageNumbers(ledgerPage, totalPages).map(page => page === '…'
    ? '<span class="ledger-page-gap" aria-hidden="true">…</span>'
    : `<button type="button" class="ledger-page-btn${page === ledgerPage ? ' active' : ''}" data-ledger-page="${page}"${page === ledgerPage ? ' aria-current="page"' : ''} aria-label="Ledger page ${page}">${page}</button>`
  ).join('');
  pager.innerHTML = `
    <span class="ledger-page-status">Page ${ledgerPage} of ${totalPages} · ${chainRows.length} transaction${chainRows.length === 1 ? '' : 's'}</span>
    <span class="ledger-page-controls">
      <button type="button" class="ledger-page-btn ledger-page-nav" data-ledger-page="${ledgerPage - 1}" ${ledgerPage === 1 ? 'disabled' : ''} aria-label="Previous ledger page"><svg class="lucide btn-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg> Prev</button>
      ${pageButtons}
      <button type="button" class="ledger-page-btn ledger-page-nav" data-ledger-page="${ledgerPage + 1}" ${ledgerPage === totalPages ? 'disabled' : ''} aria-label="Next ledger page">Next <svg class="lucide btn-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></button>
    </span>`;
  pager.onclick = event => {
    const button = event.target.closest('[data-ledger-page]');
    if (!button || button.disabled) return;
    const nextPage = Number(button.dataset.ledgerPage);
    if (!Number.isInteger(nextPage) || nextPage === ledgerPage) return;
    ledgerPage = nextPage;
    renderLedger();
    if (event.detail === 0) {
      pager.querySelector(`[data-ledger-page="${ledgerPage}"]`)?.focus({ preventScroll: true });
    }
  };
}
function ledger(event, detail, amount, hash) {
  /* Status feedback only — the ledger itself contains confirmed
     Aegis platform transactions from the allowlisted events below. */
  if (!$('ledgerTable')) setText('walletStatus', event + ' · ' + detail);
}
/* Persistent in-panel transaction status: stays visible in the
   Stream/Escrow panel where the action happened (the hero
   walletStatus line is off-screen there and refresh overwrites it). */
const txUrl = hash => `https://lab.stellar.org/transaction/dashboard?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&txDashboard$transactionHash=${hash};;`;
const txLink = hash => hash ? ` <a href="${txUrl(hash)}" target="_blank" rel="noopener">View tx ${hash.slice(0, 8)}…</a>` : '';
function panelStatus(id, kind, html) {
  if (!id) return;
  store.set('aegisStatus:' + id, JSON.stringify({ kind, html }));
  const e = $(id); if (!e) return;
  e.className = 'txstatus ' + kind; e.innerHTML = html; e.hidden = false;
}
function restorePanelStatus() {
  ['streamStatus', 'claimStatus', 'dvpStatus', 'settleStatus'].forEach(id => {
    const e = $(id); if (!e) return;
    try { const s = JSON.parse(store.get('aegisStatus:' + id, 'null'));
      if (s && s.html) { e.className = 'txstatus ' + s.kind; e.innerHTML = s.html; e.hidden = false; } } catch {}
  });
}
const EVENT_LABELS = { stream: 'STREAM', dvp: 'DVP', settled: 'DVP_SETTLED', claim: 'CLAIM', cancel: 'CANCEL', mint: 'FAUCET' };
function chainEventRow(e) {
  let topics, value;
  try { topics = e.topic.map(t => S.scValToNative(t)); value = S.scValToNative(e.value); } catch { return null; }
  const kind = String(topics[0]);
  const allowedKinds = PLATFORM_EVENT_KINDS.get(String(e.contractId));
  if (!allowedKinds || !allowedKinds.has(kind) || !EVENT_LABELS[kind]) return null;
  const short = a => typeof a === 'string' && a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : String(a);
  let detail = '', amount = '—';
  if (kind === 'stream' || kind === 'dvp') {
    detail = (kind === 'stream' ? 'Stream #' : 'DvP #') + topics[1] + ' created by ' + short(value[0]);
    amount = fmt(value[1], 2);
  } else if (kind === 'settled') { detail = 'DvP #' + topics[1] + ' settled atomically'; amount = fmt(value, 2); }
  else if (kind === 'claim') { detail = 'Stream #' + topics[1] + ' claimed'; amount = fmt(value[1], 2); }
  else if (kind === 'cancel') { detail = 'Stream #' + topics[1] + ' cancelled'; amount = fmt(value, 2); }
  else if (kind === 'mint') {
    detail = (String(e.contractId) === C.invoiceToken ? 'INV' : 'USDC') + ' faucet → ' + short(topics[1]);
    amount = fmt(value, 2);
  }
  return ledgerRow(EVENT_LABELS[kind], detail, amount, e.txHash);
}
let ledgerBusy = false;
async function ledgerRefresh() {
  if (ledgerBusy || !$('ledgerTable')) return;
  ledgerBusy = true;
  try {
    const latest = (await server.getLatestLedger()).sequence;
    /* First load: scan from deployment (RPC retains ~120k ledgers,
       ~10k scanned per getEvents page — follow the cursor).
       Later: only ledgers since the last check. */
    let start = ledgerLastLedger ? Math.max(1, ledgerLastLedger - 2)
      : Math.max(6275980, latest - 110000);
    let cursor = null;
    const fresh = [];
    for (let page = 0; page < 16; page++) {
      const req = { filters: [{ type: 'contract', contractIds: [...PLATFORM_EVENT_KINDS.keys()] }], limit: 100 };
      if (cursor) req.cursor = cursor; else req.startLedger = start;
      const r = await server.getEvents(req);
      for (const e of r.events) {
        if (chainSeen.has(e.id)) continue;
        chainSeen.add(e.id);
        const row = chainEventRow(e);
        if (row) fresh.push({ ledger: e.ledger, id: e.id, row });
      }
      cursor = r.cursor;
      /* cursor encodes the next ledger to scan; stop once past latest */
      const nextLedger = cursor ? Math.floor(Number(cursor.split('-')[0]) / 4294967296) : latest + 1;
      if (nextLedger > latest) break;
    }
    if (fresh.length) {
      chainRows = [...fresh.sort((a, b) => b.ledger - a.ledger).map(f => f.row), ...chainRows].slice(0, 1000);
    }
    ledgerLastLedger = latest;
    renderLedger();
  } catch (e) { /* keep existing rows; next interval retries */ }
  ledgerBusy = false;
}
async function view(id, method, args = []) {
  const acct = await server.getAccount(wallet || READ_SOURCE);
  const tx = new S.TransactionBuilder(acct, { fee: '100', networkPassphrase: PASS })
    .addOperation(S.Operation.invokeContractFunction({ contract: id, function: method, args }))
    .setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return S.scValToNative(sim.result.retval);
}
async function checkNetwork() {
  try {
    const net = await getNetworkDetails();
    if (net && net.networkPassphrase && net.networkPassphrase !== PASS)
      throw new Error('Freighter is on "' + (net.network || 'another network') + '" — switch Freighter to Testnet, then retry.');
  } catch (e) { if (/switch Freighter/.test(e.message)) throw e; }
}
async function invoke(id, method, args, label, statusId) {
  panelStatus(statusId, 'pending', 'Waiting for wallet signature…');
  if (!wallet) throw new Error('Connect Freighter first (testnet).');
  await checkNetwork();
  let acct;
  try { acct = await server.getAccount(wallet); }
  catch { throw new Error('Account not funded on testnet yet — get free test XLM from Friendbot (lab.stellar.org/account/fund?network=test (paste ' + wallet + ')), then retry.'); }
  let tx = new S.TransactionBuilder(acct, { fee: '1000000', networkPassphrase: PASS })
    .addOperation(S.Operation.invokeContractFunction({ contract: id, function: method, args }))
    .setTimeout(600).build();
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  tx = S.rpc.assembleTransaction(tx, sim).build();
  const signed = await signTransaction(tx.toXDR(), { networkPassphrase: PASS, address: wallet });
  if (signed.error) throw new Error(signed.error.message || 'Signing rejected');
  const sent = await server.sendTransaction(S.TransactionBuilder.fromXDR(signed.signedTxXdr, PASS));
  if (sent.status === 'ERROR') throw new Error('Transaction rejected by network');
  ledger(label, 'submitted to Stellar testnet…', '—', sent.hash);
  panelStatus(statusId, 'pending', 'Submitted to Stellar testnet, waiting for confirmation…' + txLink(sent.hash));
  let got;
  for (let i = 0; i < 60; i++) {
    got = await server.getTransaction(sent.hash);
    if (got.status !== 'NOT_FOUND') break;
    await new Promise(r => setTimeout(r, 2000));
  }
  if (got.status !== 'SUCCESS') throw new Error(`Transaction ${got.status}`);
  const ret = got.returnValue ? S.scValToNative(got.returnValue) : null;
  ledger(label, 'confirmed on-chain', typeof ret === 'bigint' ? fmt(ret, 2) : '—', sent.hash);
  return { hash: sent.hash, ret };
}
const CONTRACT_ERRORS = {1:'Already initialized',2:'Not found — check the Stream/DvP ID',3:'Invalid amount',4:'Invalid time window',5:'Nothing to claim yet — wait for more to vest',6:'Daily agent cap already reached today',7:'Agent session key expired',8:'Unauthorized — connected wallet is not the required party',9:'Already settled',10:'Proof mismatch — proof text does not match the committed hash',11:'Deadline passed',12:'Deadline not reached yet',13:'Stream cancelled'};
const friendly = m => { const x = /Error\(Contract, #(\d+)\)/.exec(m); return x && CONTRACT_ERRORS[x[1]] ? CONTRACT_ERRORS[x[1]] : m; };
const guard = (fn, statusId) => async e => {
  if (e) e.preventDefault();
  try { await fn(e); } catch (err) {
    const msg = friendly(String(err.message || err)).slice(0, 180);
    ledger('ERROR', msg, '—');
    panelStatus(statusId, 'err', '✕ ' + escHtml(msg));
  }
  refresh(); ledgerRefresh();
};

function showDeliverable() {
  const name = val('dDeliverable').trim();
  if (name) store.set('aegisDeliverable', name);
  setText('dvpDeliverable', '1 INV token → payer' + (name ? ' · ' + name : ''));
}

const streamIdNow = () => val('streamId', store.get('aegisStreamId', 1));
const dvpIdNow = () => val('dvpId', store.get('aegisDvpId', 1));

/* Page bindings — re-run after an instant in-page page swap
   (transitions.js), so controls on the swapped-in page are live
   without reloading the 787KB bundle. Idempotent: handlers are
   assigned, not added. */
function bindPage() {
restorePanelStatus();
/* restore cross-page ids */
if ($('streamId')) $('streamId').value = store.get('aegisStreamId', $('streamId').value || 1);
if ($('dvpId')) $('dvpId').value = store.get('aegisDvpId', $('dvpId').value || 1);
if ($('settleProof') && store.get('aegisProof', '')) $('settleProof').value = store.get('aegisProof', '');

/* wallet: restore across pages/reloads */
function showWallet() {
  if (!wallet) return;
  const b = $('walletBtn');
  if (b) b.innerHTML = wallet.slice(0, 6) + '…' + wallet.slice(-4) + ' · testnet';
}
wallet = store.get('aegisWallet', '') || null;
if (wallet && !/^G[A-Z2-7]{55}$/.test(wallet)) wallet = null;
showWallet();
function autofillFields() {
  if (!wallet) return;
  ['sRecipient', 'dRecipient', 'sAgentKey'].forEach(id => { if ($(id) && !$(id).value) $(id).value = wallet; });
}
autofillFields();
on('walletBtn', 'onclick', guard(async () => {
  const conn = await isConnected();
  if (!conn.isConnected) { setText('walletStatus', 'Freighter not detected — install Freighter, switch to Testnet, then connect.'); return; }
  const access = await requestAccess();
  if (access.error) throw new Error(access.error.message || 'Access denied');
  wallet = access.address;
  store.set('aegisWallet', wallet);
  await checkNetwork();
  showWallet();
  autofillFields();
  ledger('WALLET', `Freighter connected ${wallet.slice(0, 10)}… (testnet)`, '—');
}));

/* faucets: real mint transactions on the testnet token contracts */
on('faucetBtn', 'onclick', guard(async () => { await invoke(C.usdc, 'mint', [addr(wallet), i128(U(10000))], 'FAUCET_USDC'); }));
on('faucetInvBtn', 'onclick', guard(async () => { await invoke(C.invoiceToken, 'mint', [addr(wallet), i128(U(10))], 'FAUCET_INV'); }));

const isAddr = a => /^G[A-Z2-7]{55}$/.test((a || '').trim());
function needAddr(id, label) { const v = val(id).trim(); if (!isAddr(v)) throw new Error(label + ' must be a Stellar testnet address (G…, 56 chars). Connect Freighter to autofill your own.'); return v; }
function needAmount(id, label) { const v = +val(id); if (!(v > 0)) throw new Error(label + ' must be greater than 0.'); return v; }

/* create stream */
function streamCalc() {
  if (!$('streamCalc')) return;
  const amt = +val('sAmount', 0) || 0, hrs = +val('sHours', 1) || 1, cap = +val('sCap', 0) || 0;
  $('streamCalc').innerHTML = `Rate <b>$${(amt / (hrs * 3600)).toFixed(4)}/sec</b> · idle balance earns vault yield` +
    (val('sType') === 'agent' ? ` · agent session key capped at <b>$${cap.toFixed(2)}/day</b>` : ' · human recipient, no cap');
}
['sAmount', 'sHours', 'sCap', 'sType'].forEach(id => on(id, 'oninput', streamCalc)); streamCalc();

on('streamForm', 'onsubmit', guard(async () => {
  const now = Math.floor(Date.now() / 1000), hrs = +val('sHours');
  const agent = val('sType') === 'agent' ? needAddr('sAgentKey', 'Agent session key') : null;
  needAmount('sAmount', 'Stream amount'); if (!(hrs > 0)) throw new Error('Duration must be greater than 0 hours.');
  const r = await invoke(C.escrow, 'create_stream', [
    addr(wallet), addr(needAddr('sRecipient', 'Recipient')), i128(U(val('sAmount'))),
    u64(now), u64(now + Math.round(hrs * 3600)),
    i128(agent ? U(val('sCap')) : 0n), optAddr(agent),
    u64(now + (+val('sExpiry')) * 86400)], 'CREATE_STREAM', 'streamStatus');
  store.set('aegisStreamId', Number(r.ret));
  if ($('streamId')) $('streamId').value = Number(r.ret);
  ledger('STREAM', 'Stream #' + Number(r.ret) + ' created — claimable below', '—', r.hash);
  const msg = '✓ Stream #' + Number(r.ret) + ' created — ' + fmt(U(val('sAmount')), 2) + ' locked in vault, vesting per second.' + txLink(r.hash);
  panelStatus('streamStatus', 'ok', msg); panelStatus('claimStatus', 'ok', msg);
}, 'streamStatus'));

/* create DvP */
async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
async function refreshProof() {
  if (!$('dProof')) return;
  const h = [...await sha256(val('dProof'))].map(b => b.toString(16).padStart(2, '0')).join('');
  setText('proofHash', 'SHA-256 commitment: ' + h);
  return h;
}
on('dProof', 'oninput', refreshProof); refreshProof();
if ($('dDeliverable') && store.get('aegisDeliverable', '')) $('dDeliverable').value = store.get('aegisDeliverable', '');
on('dDeliverable', 'oninput', showDeliverable); showDeliverable();

on('dvpForm', 'onsubmit', guard(async () => {
  const now = Math.floor(Date.now() / 1000);
  const hash = await sha256(val('dProof'));
  needAmount('dAmount', 'Escrow amount');
  const r = await invoke(C.escrow, 'create_dvp', [
    addr(wallet), addr(needAddr('dRecipient', 'Recipient')), i128(U(val('dAmount'))),
    optAddr(C.invoiceToken), i128(U(1)), bytes(hash),
    u64(now + (+val('dDays')) * 86400)], 'CREATE_DVP', 'dvpStatus');
  store.set('aegisDvpId', Number(r.ret)); store.set('aegisProof', val('dProof')); showDeliverable();
  if ($('dvpId')) $('dvpId').value = Number(r.ret);
  if ($('settleProof')) $('settleProof').value = val('dProof');
  ledger('DVP', 'DvP #' + Number(r.ret) + ' armed — settle below', '—', r.hash);
  const msg = '✓ DvP #' + Number(r.ret) + ' armed — ' + fmt(U(val('dAmount')), 2) + ' escrowed in vault, earning yield until settlement.' + txLink(r.hash);
  panelStatus('dvpStatus', 'ok', msg); panelStatus('settleStatus', 'ok', msg);
}, 'dvpStatus'));

/* claim / settle */
async function claimDone(r) {
  let remaining = '';
  try { const st = await view(C.escrow, 'get_stream', [u64(streamIdNow())]);
    remaining = ' · ' + fmt(BigInt(st.total) - BigInt(st.claimed), 2) + ' still locked, vesting'; } catch {}
  panelStatus('claimStatus', 'ok', '✓ Claimed ' + (typeof r.ret === 'bigint' ? fmt(r.ret, 2) : 'vested amount') +
    ' to wallet' + remaining + '.' + txLink(r.hash));
}
on('claimBtn', 'onclick', guard(async () => {
  await claimDone(await invoke(C.escrow, 'claim', [u64(streamIdNow())], 'CLAIM', 'claimStatus'));
}, 'claimStatus'));
on('claimAgentBtn', 'onclick', guard(async () => {
  await claimDone(await invoke(C.escrow, 'claim_by_agent', [u64(streamIdNow()), addr(wallet)], 'CLAIM_BY_AGENT', 'claimStatus'));
}, 'claimStatus'));
on('settleBtn', 'onclick', guard(async () => {
  if ($('deliverToken') && !$('deliverToken').checked) { setText('settleMsg', 'Delivery leg unchecked — on-chain settle would still transfer the invoice token; check it to settle.'); panelStatus('settleStatus', 'err', '✕ Delivery leg unchecked — check it to settle.'); return; }
  const r = await invoke(C.escrow, 'settle_dvp', [u64(dvpIdNow()), bytes(new TextEncoder().encode(val('settleProof')))], 'DVP_SETTLED', 'settleStatus');
  setText('settleMsg', '✓ Both legs settled in one Stellar transaction.');
  const msg = '✓ DvP #' + dvpIdNow() + ' settled atomically — payment and invoice token changed hands in one transaction.' + txLink(r.hash);
  panelStatus('settleStatus', 'ok', msg); panelStatus('dvpStatus', 'ok', msg);
}, 'settleStatus'));

['streamId', 'dvpId'].forEach(id => on(id, 'onchange', () => {
  store.set(id === 'streamId' ? 'aegisStreamId' : 'aegisDvpId', val(id)); refresh();
}));
} /* end bindPage */
window.__aegisBind = () => { bindPage(); renderLedger(); ledgerRefresh(); refresh(); ecoRefresh(); };
bindPage();

/* live reads */
const enumTag = v => Array.isArray(v) ? v[0] : (v && v.tag) || String(v);
async function refresh() {
  try {
    const [totalAssets, sharePrice, apy, reserve] = await Promise.all([
      view(C.yieldVault, 'total_assets'), view(C.yieldVault, 'share_price'),
      view(C.yieldVault, 'apy_bps'), view(C.yieldAdapter, 'reserve')]);
    const apyTxt = (Number(apy) / 100).toFixed(2) + '%';
    const shareTxt = (Number(sharePrice) / 1e7).toFixed(7);
    setText('apyTop', apyTxt); setText('vaultApy', apyTxt);
    setText('shareTop', shareTxt); setText('vaultShare', shareTxt);
    setText('heroYield', fmt(totalAssets, 2) + ' in vault');
    setText('vaultTotal', fmt(totalAssets, 2));
    setText('vaultReserve', fmt(reserve, 2));
    const sid = streamIdNow(), did = dvpIdNow();
    const [st, claimable, vested, dvp] = await Promise.all([
      view(C.escrow, 'get_stream', [u64(sid)]), view(C.escrow, 'claimable', [u64(sid)]),
      view(C.escrow, 'vested', [u64(sid)]), view(C.escrow, 'get_dvp', [u64(did)])]);
    const rate = Number(st.total) / Math.max(1, Number(st.end) - Number(st.start)) / 1e7;
    setHTML('heroRate', '$' + rate.toFixed(4) + '<span>/sec</span>');
    setText('heroCap', st.daily_cap > 0n ? fmt(st.daily_cap, 2) + ' / day' : 'No cap set');
    setText('claimable', fmt(claimable));
    if ($('flowFill')) $('flowFill').style.width = (100 * Number(vested) / Math.max(1, Number(st.total))) + '%';
    setText('kvVested', fmt(vested) + ' / ' + fmt(st.total, 2));
    const sharesVal = BigInt(st.vault_shares) * BigInt(sharePrice) / 10000000n;
    const streamYield = sharesVal > (BigInt(st.total) - BigInt(st.claimed)) ? sharesVal - (BigInt(st.total) - BigInt(st.claimed)) : 0n;
    setText('kvYield', fmt(streamYield) + ' · share price ' + shareTxt);
    setText('kvLocked', fmt(BigInt(st.total) - BigInt(st.claimed), 2));
    setText('kvClaimed', fmt(st.claimed, 2));
    setText('kvRate', '$' + rate.toFixed(4) + '/sec · stream #' + sid);
    setText('capText', fmt(st.claimed_today, 2) + ' / ' + (st.daily_cap > 0n ? fmt(st.daily_cap, 2) : 'uncapped'));
    if ($('capFill')) $('capFill').style.width = st.daily_cap > 0n ? Math.min(100 * Number(st.claimed_today) / Number(st.daily_cap), 100) + '%' : '0%';
    setText('agentKeyLabel', st.agent_key ? String(st.agent_key).slice(0, 10) + '…' : 'none set');
    setText('streamStamp', enumTag(st.status).toUpperCase());
    setText('dvpAmount', fmt(dvp.amount, 2) + ' USDC · DvP #' + did);
    showDeliverable();
    setText('dvpHash', [...new Uint8Array(dvp.proof_hash)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 24) + '…');
    const dvpSharesVal = BigInt(dvp.vault_shares) * BigInt(sharePrice) / 10000000n;
    const dvpYieldAmt = dvpSharesVal > BigInt(dvp.amount) ? dvpSharesVal - BigInt(dvp.amount) : 0n;
    setText('dvpYield', fmt(dvpYieldAmt) + ' · ' + fmt(dvp.vault_shares, 2) + ' vault shares');
    setText('dvpStamp', enumTag(dvp.status).toUpperCase());
    const balAddr = wallet || st.recipient;
    const bal = fmt(await view(C.usdc, 'balance', [addr(balAddr)]), 2);
    setText('walletBal', bal);
    setText('walletStatus', wallet
      ? `Connected ${wallet.slice(0, 10)}… · testnet USDC ${bal} · adapter reserve ${fmt(reserve, 0)}`
      : `Live on Stellar testnet · vault ${C.yieldVault.slice(0, 10)}… · escrow ${C.escrow.slice(0, 10)}…`);
  } catch (e) {
    setText('walletStatus', 'Soroban RPC unreachable — retrying (' + String(e.message || e).slice(0, 80) + ')');
  }
}
refresh(); setInterval(refresh, 8000);
ledger('LIVE', `Escrow ${C.escrow.slice(0, 12)}… · Vault ${C.yieldVault.slice(0, 12)}… · Stellar testnet`, '—');
renderLedger(); ledgerRefresh(); setInterval(ledgerRefresh, 15000);
let ledgerResizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(ledgerResizeTimer);
  ledgerResizeTimer = setTimeout(renderLedger, 120);
});

/* Stellar ecosystem, live */
const CIRCLE_USDC = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const compact = n => Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
async function ecoRefresh() {
  if (!$('ecoLedger') && !$('ecoTestnet') && !$('netStatus')) return;
  const jobs = [
    fetch('https://horizon.stellar.org/ledgers?order=desc&limit=1').then(r => r.json())
      .then(j => { const l = j._embedded.records[0];
        setText('ecoLedger', '#' + l.sequence.toLocaleString());
        setText('ecoTx', (l.successful_transaction_count + l.failed_transaction_count).toLocaleString());
        setText('ecoOps', l.operation_count.toLocaleString());
        setText('ecoFee', (l.base_fee_in_stroops / 1e7).toFixed(7).replace(/0+$/, '') + ' XLM');
        setText('ecoProto', 'v' + l.protocol_version); }),
    fetch('https://horizon.stellar.org/assets?asset_code=USDC&asset_issuer=' + CIRCLE_USDC).then(r => r.json())
      .then(j => { const a = j._embedded.records[0];
        setText('ecoUsdcHolders', compact(a.accounts.authorized));
        setText('ecoUsdcSupply', '$' + compact(+a.balances.authorized + +a.contracts_amount));
        setText('ecoUsdcPools', a.num_liquidity_pools.toLocaleString());
        setText('ecoUsdcContracts', '$' + compact(+a.contracts_amount)); }),
    fetch('https://horizon-testnet.stellar.org/ledgers?order=desc&limit=1').then(r => r.json())
      .then(j => { const l = j._embedded.records[0];
        setText('ecoTestnet', '#' + l.sequence.toLocaleString());
        setText('netStatus', 'TESTNET · LIVE · LEDGER #' + l.sequence.toLocaleString() + ' · ' + l.closed_at.replace('T', ' ').slice(0, 19) + ' UTC'); }),
    fetch('https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd&include_24hr_change=true').then(r => r.json())
      .then(j => { const p = j.stellar.usd, c = j.stellar.usd_24h_change;
        setText('ecoXlm', '$' + p.toFixed(4));
        const el = $('ecoXlmChange'); if (el) { el.textContent = (c >= 0 ? '+' : '') + c.toFixed(2) + '%'; el.className = c >= 0 ? 'up' : 'down'; } }),
  ];
  const res = await Promise.allSettled(jobs);
  setText('ecoUpdated', res.some(r => r.status === 'fulfilled')
    ? 'Updated ' + new Date().toLocaleTimeString('en-GB') + ' · auto-refresh 15s' : 'Network unreachable — retrying');
}
ecoRefresh(); setInterval(ecoRefresh, 15000);
