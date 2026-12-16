'use strict';
/* Aegis Stream — LIVE Stellar testnet frontend.
   Every balance, stream and settlement below is read from / written to the
   deployed Soroban contracts. No demo state, no mock data.
   Signing: Freighter. Reads: Soroban RPC simulation. */
import * as S from '@stellar/stellar-sdk';
import { isConnected, requestAccess, signTransaction } from '@stellar/freighter-api';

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
const fmt = (units, d = 4) => '$' + (Number(units) / 1e7).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const U = n => BigInt(Math.round(Number(n) * 1e7));
let wallet = null;

const addr = a => new S.Address(a).toScVal();
const i128 = n => S.nativeToScVal(BigInt(n), { type: 'i128' });
const u64 = n => S.nativeToScVal(BigInt(n), { type: 'u64' });
const optAddr = a => a ? addr(a) : S.xdr.ScVal.scvVoid();
const bytes = b => S.xdr.ScVal.scvBytes(b);

function ledger(event, detail, amount, hash) {
  const tr = document.createElement('tr');
  const tx = hash ? `<a href="https://stellar.expert/explorer/testnet/tx/${hash}" target="_blank" rel="noopener">${hash.slice(0, 10)}…</a>` : '—';
  tr.innerHTML = `<td>${new Date().toLocaleTimeString('en-GB')}</td><td><b>${event}</b></td><td>${detail}</td><td>${amount}</td><td class="mono">${tx}</td>`;
  $('ledgerTable').querySelector('tbody').prepend(tr);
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
async function invoke(id, method, args, label) {
  if (!wallet) throw new Error('Connect Freighter first (testnet).');
  const acct = await server.getAccount(wallet);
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
const guard = fn => async e => {
  if (e) e.preventDefault();
  try { await fn(e); } catch (err) { ledger('ERROR', String(err.message || err).slice(0, 180), '—'); }
  refresh();
};

/* tabs */
document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
  document.querySelectorAll('.tab').forEach(x => { x.classList.toggle('active', x === t); x.setAttribute('aria-selected', x === t); });
  document.querySelectorAll('.tabpage').forEach(p => p.classList.toggle('active', p.id === 'tab-' + t.dataset.tab));
});
const showLive = () => document.querySelector('[data-tab="live"]').click();

/* wallet */
$('walletBtn').onclick = guard(async () => {
  const conn = await isConnected();
  if (!conn.isConnected) { $('walletStatus').textContent = 'Freighter not detected — install Freighter, switch to Testnet, then connect.'; return; }
  const access = await requestAccess();
  if (access.error) throw new Error(access.error.message || 'Access denied');
  wallet = access.address;
  $('walletBtn').textContent = wallet.slice(0, 6) + '…' + wallet.slice(-4);
  $('sRecipient').value = wallet; $('dRecipient').value = wallet; $('sAgentKey').value = wallet;
  ledger('WALLET', `Freighter connected ${wallet.slice(0, 10)}… (testnet)`, '—');
});

/* faucets: real mint transactions on the testnet token contracts */
$('faucetBtn').onclick = guard(async () => { await invoke(C.usdc, 'mint', [addr(wallet), i128(U(10000))], 'FAUCET_USDC'); });
$('faucetInvBtn').onclick = guard(async () => { await invoke(C.invoiceToken, 'mint', [addr(wallet), i128(U(10))], 'FAUCET_INV'); });

/* create stream / dvp */
function streamCalc() {
  const amt = +$('sAmount').value || 0, hrs = +$('sHours').value || 1, cap = +$('sCap').value || 0;
  $('streamCalc').innerHTML = `Rate <b>$${(amt / (hrs * 3600)).toFixed(4)}/sec</b> · idle balance earns vault yield` +
    ($('sType').value === 'agent' ? ` · agent session key capped at <b>$${cap.toFixed(2)}/day</b>` : ' · human recipient, no cap');
}
['sAmount', 'sHours', 'sCap', 'sType'].forEach(id => $(id).oninput = streamCalc); streamCalc();

$('streamForm').onsubmit = guard(async () => {
  const now = Math.floor(Date.now() / 1000), hrs = +$('sHours').value;
  const agent = $('sType').value === 'agent' ? $('sAgentKey').value.trim() : null;
  const r = await invoke(C.escrow, 'create_stream', [
    addr(wallet), addr($('sRecipient').value.trim()), i128(U($('sAmount').value)),
    u64(now), u64(now + Math.round(hrs * 3600)),
    i128(agent ? U($('sCap').value) : 0n), optAddr(agent),
    u64(now + (+$('sExpiry').value) * 86400)], 'CREATE_STREAM');
  $('streamId').value = Number(r.ret); showLive();
});

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
async function refreshProof() {
  const h = [...await sha256($('dProof').value)].map(b => b.toString(16).padStart(2, '0')).join('');
  $('proofHash').textContent = 'SHA-256 commitment: ' + h;
  return h;
}
$('dProof').oninput = refreshProof; refreshProof();

$('dvpForm').onsubmit = guard(async () => {
  const now = Math.floor(Date.now() / 1000);
  const hash = await sha256($('dProof').value);
  const r = await invoke(C.escrow, 'create_dvp', [
    addr(wallet), addr($('dRecipient').value.trim()), i128(U($('dAmount').value)),
    optAddr(C.invoiceToken), i128(U(1)), bytes(hash),
    u64(now + (+$('dDays').value) * 86400)], 'CREATE_DVP');
  $('dvpId').value = Number(r.ret); $('settleProof').value = $('dProof').value; showLive();
});

/* claim / settle */
$('claimBtn').onclick = guard(async () => { await invoke(C.escrow, 'claim', [u64($('streamId').value)], 'CLAIM'); });
$('claimAgentBtn').onclick = guard(async () => {
  await invoke(C.escrow, 'claim_by_agent', [u64($('streamId').value), addr(wallet)], 'CLAIM_BY_AGENT');
});
$('settleBtn').onclick = guard(async () => {
  if (!$('deliverToken').checked) { $('settleMsg').textContent = 'Delivery leg unchecked — on-chain settle would still transfer the invoice token; check it to settle.'; return; }
  await invoke(C.escrow, 'settle_dvp', [u64($('dvpId').value), bytes(new TextEncoder().encode($('settleProof').value))], 'DVP_SETTLED');
  $('settleMsg').textContent = '✓ Both legs settled in one Stellar transaction.';
});

/* live reads */
const enumTag = v => Array.isArray(v) ? v[0] : (v && v.tag) || String(v);
async function refresh() {
  try {
    const [totalAssets, sharePrice, apy, reserve] = await Promise.all([
      view(C.yieldVault, 'total_assets'), view(C.yieldVault, 'share_price'),
      view(C.yieldVault, 'apy_bps'), view(C.yieldAdapter, 'reserve')]);
    $('apyTop').textContent = (Number(apy) / 100).toFixed(2) + '%';
    $('shareTop').textContent = (Number(sharePrice) / 1e7).toFixed(7);
    $('heroYield').textContent = fmt(totalAssets, 2) + ' in vault';
    const sid = $('streamId').value || 0, did = $('dvpId').value || 0;
    const [st, claimable, vested, dvp] = await Promise.all([
      view(C.escrow, 'get_stream', [u64(sid)]), view(C.escrow, 'claimable', [u64(sid)]),
      view(C.escrow, 'vested', [u64(sid)]), view(C.escrow, 'get_dvp', [u64(did)])]);
    const rate = Number(st.total) / Math.max(1, Number(st.end) - Number(st.start)) / 1e7;
    $('heroRate').innerHTML = '$' + rate.toFixed(4) + '<span>/sec</span>';
    $('heroCap').textContent = st.daily_cap > 0n ? fmt(st.daily_cap, 2) : '—';
    $('claimable').textContent = fmt(claimable);
    $('flowFill').style.width = (100 * Number(vested) / Math.max(1, Number(st.total))) + '%';
    $('kvVested').textContent = fmt(vested) + ' / ' + fmt(st.total, 2);
    $('kvYield').textContent = 'share price ' + (Number(sharePrice) / 1e7).toFixed(7);
    $('kvLocked').textContent = fmt(BigInt(st.total) - BigInt(st.claimed), 2);
    $('kvClaimed').textContent = fmt(st.claimed, 2);
    $('kvRate').textContent = '$' + rate.toFixed(4) + '/sec · stream #' + sid;
    $('capText').textContent = fmt(st.claimed_today, 2) + ' / ' + (st.daily_cap > 0n ? fmt(st.daily_cap, 2) : 'uncapped');
    $('capFill').style.width = st.daily_cap > 0n ? Math.min(100 * Number(st.claimed_today) / Number(st.daily_cap), 100) + '%' : '0%';
    $('agentKeyLabel').textContent = st.agent_key ? String(st.agent_key).slice(0, 10) + '…' : 'none';
    $('streamStamp').textContent = enumTag(st.status).toUpperCase();
    $('dvpAmount').textContent = fmt(dvp.amount, 2) + ' USDC · DvP #' + did;
    $('dvpDeliverable').textContent = '1 INV token → payer';
    $('dvpHash').textContent = [...new Uint8Array(dvp.proof_hash)].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0, 24) + '…';
    $('dvpYield').textContent = 'vault shares ' + fmt(dvp.vault_shares, 2);
    $('dvpStamp').textContent = enumTag(dvp.status).toUpperCase();
    const balAddr = wallet || st.recipient;
    $('walletBal').textContent = fmt(await view(C.usdc, 'balance', [addr(balAddr)]), 2);
    $('walletStatus').textContent = wallet
      ? `Connected ${wallet.slice(0, 10)}… · testnet USDC ${$('walletBal').textContent} · adapter reserve ${fmt(reserve, 0)}`
      : `Live on Stellar testnet · vault ${C.yieldVault.slice(0, 10)}… · escrow ${C.escrow.slice(0, 10)}…`;
  } catch (e) {
    $('walletStatus').textContent = 'Soroban RPC unreachable — retrying (' + String(e.message || e).slice(0, 80) + ')';
  }
}
['streamId', 'dvpId'].forEach(id => $(id).onchange = refresh);
refresh(); setInterval(refresh, 8000);
ledger('LIVE', `Escrow ${C.escrow.slice(0, 12)}… · Vault ${C.yieldVault.slice(0, 12)}… · Stellar testnet`, '—');

/* Stellar ecosystem, live */
const CIRCLE_USDC = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const compact = n => Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
async function ecoRefresh() {
  const jobs = [
    fetch('https://horizon.stellar.org/ledgers?order=desc&limit=1').then(r => r.json())
      .then(j => { const l = j._embedded.records[0];
        $('ecoLedger').textContent = '#' + l.sequence.toLocaleString();
        $('ecoTx').textContent = (l.successful_transaction_count + l.failed_transaction_count).toLocaleString();
        $('ecoOps').textContent = l.operation_count.toLocaleString();
        $('ecoFee').textContent = (l.base_fee_in_stroops / 1e7).toFixed(7).replace(/0+$/, '') + ' XLM';
        $('ecoProto').textContent = 'v' + l.protocol_version; }),
    fetch('https://horizon.stellar.org/assets?asset_code=USDC&asset_issuer=' + CIRCLE_USDC).then(r => r.json())
      .then(j => { const a = j._embedded.records[0];
        $('ecoUsdcHolders').textContent = compact(a.accounts.authorized);
        $('ecoUsdcSupply').textContent = '$' + compact(+a.balances.authorized + +a.contracts_amount);
        $('ecoUsdcPools').textContent = a.num_liquidity_pools.toLocaleString();
        $('ecoUsdcContracts').textContent = '$' + compact(+a.contracts_amount); }),
    fetch('https://horizon-testnet.stellar.org/ledgers?order=desc&limit=1').then(r => r.json())
      .then(j => { const l = j._embedded.records[0];
        $('ecoTestnet').textContent = '#' + l.sequence.toLocaleString();
        $('netStatus').textContent = 'TESTNET · LIVE · LEDGER #' + l.sequence.toLocaleString() + ' · ' + l.closed_at.replace('T', ' ').slice(0, 19) + ' UTC'; }),
    fetch('https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd&include_24hr_change=true').then(r => r.json())
      .then(j => { const p = j.stellar.usd, c = j.stellar.usd_24h_change;
        $('ecoXlm').textContent = '$' + p.toFixed(4);
        const el = $('ecoXlmChange'); el.textContent = (c >= 0 ? '+' : '') + c.toFixed(2) + '%'; el.className = c >= 0 ? 'up' : 'down'; }),
  ];
  const res = await Promise.allSettled(jobs);
  $('ecoUpdated').textContent = res.some(r => r.status === 'fulfilled')
    ? 'Updated ' + new Date().toLocaleTimeString('en-GB') + ' · auto-refresh 15s' : 'Network unreachable — retrying';
}
ecoRefresh(); setInterval(ecoRefresh, 15000);
