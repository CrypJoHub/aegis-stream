// Aegis Stream daily testnet transactions (Stellar testnet only).
// Fresh wallets -> friendbot -> USDC/INV faucet -> vault deposit ->
// stream create + capped agent claim + recipient claim -> DvP create/settle.
// Keeper harvest is separate (yield-keeper.mjs, idempotent per day).
// Appends tx hashes to ../daily-tx-log.md. Run:
// NODE_PATH=~/workspace/tools/aegis-js/node_modules node scripts/daily-transactions.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as S from '@stellar/stellar-sdk';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const deployment = JSON.parse(fs.readFileSync(path.join(ROOT, 'deployment.json'), 'utf8'));
const C = { usdc: deployment.contracts.usdc, inv: deployment.contracts.invoiceToken,
  adapter: deployment.contracts.yieldAdapter, vault: deployment.contracts.yieldVault,
  escrow: deployment.contracts.programmableEscrow };
const PASS = S.Networks.TESTNET;
const raw = new S.rpc.Server('https://soroban-testnet.stellar.org');
const server = new Proxy(raw, { get(t, p) { const v = t[p]; if (typeof v !== 'function') return v;
  return async (...a) => { let e; for (let i = 0; i < 8; i++) { try { return await v.apply(t, a); }
    catch (x) { e = x; await new Promise(r => setTimeout(r, 3000)); } } throw e; }; } });
const addr = a => new S.Address(a).toScVal();
const i128 = n => S.nativeToScVal(BigInt(n), { type: 'i128' });
const u64 = n => S.nativeToScVal(BigInt(n), { type: 'u64' });
const opt = a => a ? addr(a) : S.xdr.ScVal.scvVoid();
const bytes = b => S.xdr.ScVal.scvBytes(b);
const U = n => BigInt(Math.round(n * 1e7));
const results = [];
function log(step, ok, detail) { results.push({ step, ok, detail }); console.log(ok ? 'PASS' : 'FAIL', step, detail); }

async function invoke(id, method, args, wallet, label) {
  const acct = await server.getAccount(wallet.publicKey());
  let tx = new S.TransactionBuilder(acct, { fee: '1000000', networkPassphrase: PASS })
    .addOperation(S.Operation.invokeContractFunction({ contract: id, function: method, args }))
    .setTimeout(600).build();
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(label + ' sim: ' + sim.error);
  tx = S.rpc.assembleTransaction(tx, sim).build();
  tx.sign(wallet);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(label + ' send ERROR');
  let got; for (let i = 0; i < 60; i++) { got = await server.getTransaction(sent.hash);
    if (got.status !== 'NOT_FOUND') break; await new Promise(r => setTimeout(r, 2000)); }
  if (got.status !== 'SUCCESS') throw new Error(label + ' ' + got.status + ' ' + sent.hash);
  const ret = got.returnValue ? S.scValToNative(got.returnValue) : null;
  log(label, true, sent.hash + ' ledger ' + got.ledger + ' -> ' +
    (typeof ret === 'bigint' ? ret.toString() : JSON.stringify(ret)));
  return { hash: sent.hash, ledger: got.ledger, ret };
}
async function view(id, method, args, src) {
  const acct = await server.getAccount(src);
  const tx = new S.TransactionBuilder(acct, { fee: '100', networkPassphrase: PASS })
    .addOperation(S.Operation.invokeContractFunction({ contract: id, function: method, args }))
    .setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(method + ' ' + sim.error);
  return S.scValToNative(sim.result.retval);
}
async function friendbot(kp, name) {
  for (let i = 0; i < 6; i++) {
    try { const r = await fetch('https://friendbot.stellar.org/?addr=' + kp.publicKey());
      const j = await r.json().catch(() => ({}));
      if (r.ok) { log('friendbot_' + name, true, kp.publicKey() + ' tx ' + (j.hash || '')); return j.hash || ''; }
      console.log('friendbot retry', name, r.status);
    } catch (e) { console.log('friendbot retry', name, e.message); }
    await new Promise(r => setTimeout(r, 4000));
  } throw new Error('friendbot ' + name);
}

const payer = S.Keypair.random(), recipient = S.Keypair.random(), agent = S.Keypair.random();
console.log('payer', payer.publicKey(), '\nrecipient', recipient.publicKey(), '\nagent', agent.publicKey());
await friendbot(payer, 'payer'); await friendbot(recipient, 'recipient'); await friendbot(agent, 'agent');

await invoke(C.usdc, 'mint', [addr(payer.publicKey()), i128(U(10000))], payer, 'FAUCET_USDC_payer');
await invoke(C.inv, 'mint', [addr(recipient.publicKey()), i128(U(10))], recipient, 'FAUCET_INV_recipient');

// Direct vault deposit (500 USDC) and verify shares
const dep = await invoke(C.vault, 'deposit', [addr(payer.publicKey()), i128(U(500))], payer, 'VAULT_DEPOSIT_500');
const shares = await view(C.vault, 'shares_of', [addr(payer.publicKey())], payer.publicKey());
log('vault_shares', BigInt(shares) > 0n, 'shares=' + shares);

// Stream: 360 over 36s, agent cap 10/day
const now = Math.floor(Date.now() / 1000);
const cs = await invoke(C.escrow, 'create_stream',
  [addr(payer.publicKey()), addr(recipient.publicKey()), i128(U(360)), u64(now), u64(now + 36),
   i128(U(10)), opt(agent.publicKey()), u64(now + 7 * 86400)], payer, 'CREATE_STREAM');
const sid = cs.ret;
await new Promise(r => setTimeout(r, 12000));
const claimable = await view(C.escrow, 'claimable', [u64(sid)], payer.publicKey());
log('claimable_after_12s', claimable > 0n, claimable.toString());
const before = await view(C.usdc, 'balance', [addr(recipient.publicKey())], payer.publicKey());
await invoke(C.escrow, 'claim_by_agent', [u64(sid), addr(agent.publicKey())], agent, 'CLAIM_BY_AGENT');
const afterA = await view(C.usdc, 'balance', [addr(recipient.publicKey())], payer.publicKey());
log('agent_cap_binds', afterA - before <= U(10) + U(1) && afterA > before,
  'paid $' + (Number(afterA - before) / 1e7).toFixed(4) + ' (cap $10 + yield)');
await new Promise(r => setTimeout(r, 30000));
await invoke(C.escrow, 'claim', [u64(sid)], recipient, 'CLAIM_recipient');
const st = await view(C.escrow, 'get_stream', [u64(sid)], payer.publicKey());
log('stream_fully_claimed', BigInt(st.claimed) === U(360), 'claimed=' + st.claimed);

// DvP: 500 USDC vs 1 INV, proof hash
const proof = 'daily-invoice-' + Date.now();
const hash = crypto.createHash('sha256').update(proof).digest();
const cd = await invoke(C.escrow, 'create_dvp',
  [addr(payer.publicKey()), addr(recipient.publicKey()), i128(U(500)), opt(C.inv), i128(U(1)),
   bytes(hash), u64(now + 14 * 86400)], payer, 'CREATE_DVP');
const did = cd.ret;
const payerInvBefore = await view(C.inv, 'balance', [addr(payer.publicKey())], payer.publicKey());
const recBefore = await view(C.usdc, 'balance', [addr(recipient.publicKey())], payer.publicKey());
await invoke(C.escrow, 'settle_dvp', [u64(did), bytes(Buffer.from(proof))], recipient, 'DVP_SETTLED');
const payerInvAfter = await view(C.inv, 'balance', [addr(payer.publicKey())], payer.publicKey());
const recAfter = await view(C.usdc, 'balance', [addr(recipient.publicKey())], payer.publicKey());
log('dvp_atomic', payerInvAfter - payerInvBefore === U(1) && recAfter - recBefore >= U(500) - 10n,
  'INV +' + (Number(payerInvAfter - payerInvBefore) / 1e7) +
  ' recipient +$' + (Number(recAfter - recBefore) / 1e7).toFixed(4));

const failed = results.filter(r => !r.ok);
console.log('\nSUMMARY stream#' + sid + ' dvp#' + did + ' ' +
  results.filter(r => r.ok).length + '/' + results.length + ' pass');
const entry = '\n## ' + new Date().toISOString() + ' (testnet)\n' +
  '- payer ' + payer.publicKey() + '\n- recipient ' + recipient.publicKey() +
  '\n- agent ' + agent.publicKey() + '\n- stream #' + sid + ' dvp #' + did + '\n' +
  results.map(r => '- ' + (r.ok ? 'PASS' : 'FAIL') + ' ' + r.step + ' ' + r.detail).join('\n') + '\n';
fs.appendFileSync(path.join(ROOT, 'daily-tx-log.md'), entry);
if (failed.length) process.exit(1);
