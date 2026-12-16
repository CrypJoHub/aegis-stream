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

function ledger(event, detail, amount, hash) {
  const table = $('ledgerTable');
  if (!table) { setText('walletStatus', event + ' · ' + detail); return; }
  const tr = document.createElement('tr');
  const tx = hash ? `<a href="https://stellar.expert/explorer/testnet/tx/${hash}" target="_blank" rel="noopener">${hash.slice(0, 10)}…</a>` : '—';
  tr.innerHTML = `<td>${new Date().toLocaleTimeString('en-GB')}</td><td><b>${event}</b></td><td>${detail}</td><td>${amount}</td><td class="mono">${tx}</td>`;
  table.querySelector('tbody').prepend(tr);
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
async function invoke(id, method, args, label) {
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
const guard = fn => async e => {
  if (e) e.preventDefault();
  try { await fn(e); } catch (err) { ledger('ERROR', friendly(String(err.message || err)).slice(0, 180), '—'); }
  refresh();
};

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
    u64(now + (+val('sExpiry')) * 86400)], 'CREATE_STREAM');
  store.set('aegisStreamId', Number(r.ret));
  if ($('streamId')) $('streamId').value = Number(r.ret);
  ledger('STREAM', 'Stream #' + Number(r.ret) + ' created — claimable below', '—', r.hash);
}));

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
function showDeliverable() {
  const name = val('dDeliverable').trim();
  if (name) store.set('aegisDeliverable', name);
  setText('dvpDeliverable', '1 INV token → payer' + (name ? ' · ' + name : ''));
}
if ($('dDeliverable') && store.get('aegisDeliverable', '')) $('dDeliverable').value = store.get('aegisDeliverable', '');
on('dDeliverable', 'oninput', showDeliverable); showDeliverable();

on('dvpForm', 'onsubmit', guard(async () => {
  const now = Math.floor(Date.now() / 1000);
  const hash = await sha256(val('dProof'));
  needAmount('dAmount', 'Escrow amount');
  const r = await invoke(C.escrow, 'create_dvp', [
    addr(wallet), addr(needAddr('dRecipient', 'Recipient')), i128(U(val('dAmount'))),
    optAddr(C.invoiceToken), i128(U(1)), bytes(hash),
    u64(now + (+val('dDays')) * 86400)], 'CREATE_DVP');
  store.set('aegisDvpId', Number(r.ret)); store.set('aegisProof', val('dProof')); showDeliverable();
  if ($('dvpId')) $('dvpId').value = Number(r.ret);
  if ($('settleProof')) $('settleProof').value = val('dProof');
  ledger('DVP', 'DvP #' + Number(r.ret) + ' armed — settle below', '—', r.hash);
}));

/* claim / settle */
const streamIdNow = () => val('streamId', store.get('aegisStreamId', 1));
const dvpIdNow = () => val('dvpId', store.get('aegisDvpId', 1));
on('claimBtn', 'onclick', guard(async () => { await invoke(C.escrow, 'claim', [u64(streamIdNow())], 'CLAIM'); }));
on('claimAgentBtn', 'onclick', guard(async () => {
  await invoke(C.escrow, 'claim_by_agent', [u64(streamIdNow()), addr(wallet)], 'CLAIM_BY_AGENT');
}));
on('settleBtn', 'onclick', guard(async () => {
  if ($('deliverToken') && !$('deliverToken').checked) { setText('settleMsg', 'Delivery leg unchecked — on-chain settle would still transfer the invoice token; check it to settle.'); return; }
  await invoke(C.escrow, 'settle_dvp', [u64(dvpIdNow()), bytes(new TextEncoder().encode(val('settleProof')))], 'DVP_SETTLED');
  setText('settleMsg', '✓ Both legs settled in one Stellar transaction.');
}));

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
['streamId', 'dvpId'].forEach(id => on(id, 'onchange', () => {
  store.set(id === 'streamId' ? 'aegisStreamId' : 'aegisDvpId', val(id)); refresh();
}));
refresh(); setInterval(refresh, 8000);
ledger('LIVE', `Escrow ${C.escrow.slice(0, 12)}… · Vault ${C.yieldVault.slice(0, 12)}… · Stellar testnet`, '—');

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
