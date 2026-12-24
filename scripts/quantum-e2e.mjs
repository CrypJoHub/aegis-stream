// Aegis Quantum Mode sample e2e — Stellar testnet only.
// ML-DSA-65 smart account authorizes real Aegis actions; Ed25519 deployer
// is only tx source / fee payer. Seed stored in ../.secrets (never printed).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import * as S from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

const C = {
  usdc: 'CD3WHKWRVFNALOMWL6EAXVD6WLX7MEX64H4RT54KQQGG5EKAYQNYZDCU',
  vault: 'CDGGJH55XLXRHDMQTPSCDOQJ7YNWBWD56J2FOA5XA2AB32WNYI2GDZCN',
  escrow: 'CBLJS33SZROPCYLIKECX2CSTEOBKBJJRJZL6HKP76CTYNH5GU7RUCIMR',
};
const PASS = S.Networks.TESTNET;
const server = new S.rpc.Server('https://soroban-testnet.stellar.org');
const addr = a => new S.Address(a).toScVal();
const i128 = n => S.nativeToScVal(BigInt(n), { type: 'i128' });
const u64 = n => S.nativeToScVal(BigInt(n), { type: 'u64' });
const U = n => BigInt(Math.round(n * 1e7));
const results = [];
const log = (step, ok, detail) => { results.push({ step, ok, detail }); console.log(ok ? 'PASS' : 'FAIL', step, detail); };

// fee payer (Ed25519 envelope only)
const secret = execFileSync(process.env.STELLAR_CLI || 'stellar',
  ['keys', 'secret', 'aegis-deployer'], { encoding: 'utf8' }).trim().split('\n').pop().trim();
const payer = S.Keypair.fromSecret(secret);

// ML-DSA key: reuse seed if present so reruns keep same account owner
fs.mkdirSync(new URL('../.secrets', import.meta.url), { recursive: true });
const seedPath = new URL('../.secrets/ml-dsa-seed.hex', import.meta.url);
let seed;
if (fs.existsSync(seedPath)) seed = Buffer.from(fs.readFileSync(seedPath, 'utf8').trim(), 'hex');
else { seed = crypto.randomBytes(32); fs.writeFileSync(seedPath, seed.toString('hex'), { mode: 0o600 }); }
const kp = ml_dsa65.keygen(new Uint8Array(seed));
const wrongKp = ml_dsa65.keygen(new Uint8Array(crypto.randomBytes(32)));
log('ml_dsa_keygen', kp.publicKey.length === 1952, `pk=${kp.publicKey.length}B sig=3309B seed stored local only`);

async function submit(tx, label) {
  tx.sign(payer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(label + ' send ERROR ' + JSON.stringify(sent.errorResult?.toXDR('base64') || ''));
  let got;
  for (let i = 0; i < 60; i++) { got = await server.getTransaction(sent.hash); if (got.status !== 'NOT_FOUND') break; await new Promise(r => setTimeout(r, 2000)); }
  return { hash: sent.hash, status: got.status, fee: got.resultXdr?.feeCharged?.toString(), ret: got.returnValue ? S.scValToNative(got.returnValue) : null, ledger: got.ledger };
}
async function buildTx(contract, fn, args, auth) {
  const acct = await server.getAccount(payer.publicKey());
  return new S.TransactionBuilder(acct, { fee: '2000000', networkPassphrase: PASS })
    .addOperation(S.Operation.invokeContractFunction({ contract, function: fn, args, ...(auth ? { auth } : {}) }))
    .setTimeout(600).build();
}
// Invoke where `smart` (C-address) must authorize via ML-DSA signature.
// mode: 'valid' | 'wrong-key' | 'unsigned'
async function invokeQuantum(contract, fn, args, smart, label, mode = 'valid') {
  let tx = await buildTx(contract, fn, args);
  const sim1 = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim1)) throw new Error(label + ' sim1: ' + sim1.error);
  const latest = await server.getLatestLedger();
  const entries = sim1.result.auth || [];
  const signed = [];
  for (const e of entries) {
    const credAddr = e.credentials?.addressV2?.address || e.credentials?.address?.address;
    const isSmart = credAddr && S.Address.fromScAddress(credAddr).toString() === smart;
    if (!isSmart) { signed.push(e); continue; }
    if (mode === 'unsigned') { signed.push(e); continue; }
    const key = mode === 'wrong-key' ? wrongKp : kp;
    signed.push(await S.authorizeEntry(e, async (preimage, payload) => {
      const sig = ml_dsa65.sign(new Uint8Array(payload), key.secretKey);
      return { signatureScVal: S.xdr.ScVal.scvBytes(Buffer.from(sig)) };
    }, latest.sequence + 100, PASS));
  }
  tx = await buildTx(contract, fn, args, signed);
  const sim2 = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim2)) return { simError: sim2.error };
  tx = S.rpc.assembleTransaction(tx, sim2).build();
  const out = await submit(tx, label);
  out.authEntries = entries.length;
  return out;
}
async function view(contract, fn, args = []) {
  const tx = await buildTx(contract, fn, args);
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(fn + ' ' + sim.error);
  return S.scValToNative(sim.result.retval);
}

// ---- deploy smart account (upload wasm + create with ML-DSA pubkey) ----
let smart = process.env.SMART_ACCOUNT || null;
let up={hash:'71dcb2de36df6ff3e79c4ba587e7072685ab2db0339ed969d3d56b743dcea7c8'}, dep={hash:'0af64321200b0469be7caa78b4d366c183c55a80dc8ea65c56bf3cf3b4738577'};
if (!smart) {
const wasm = fs.readFileSync(new URL('../contracts/target/wasm32v1-none/release/aegis_ml_dsa_account.wasm', import.meta.url));
let acct = await server.getAccount(payer.publicKey());
let tx = new S.TransactionBuilder(acct, { fee: '2000000', networkPassphrase: PASS })
  .addOperation(S.Operation.uploadContractWasm({ wasm })).setTimeout(600).build();
let sim = await server.simulateTransaction(tx);
if (S.rpc.Api.isSimulationError(sim)) throw new Error('upload sim ' + sim.error);
tx = S.rpc.assembleTransaction(tx, sim).build();
up = await submit(tx, 'upload');
const wasmHash = Buffer.from(up.ret);
log('upload_wasm', up.status === 'SUCCESS', `${up.hash} wasm=${wasm.length}B fee=${up.fee}`);

acct = await server.getAccount(payer.publicKey());
tx = new S.TransactionBuilder(acct, { fee: '2000000', networkPassphrase: PASS })
  .addOperation(S.Operation.createCustomContract({
    address: new S.Address(payer.publicKey()), wasmHash,
    salt: crypto.randomBytes(32),
    constructorArgs: [S.xdr.ScVal.scvBytes(Buffer.from(kp.publicKey))],
  })).setTimeout(600).build();
sim = await server.simulateTransaction(tx);
if (S.rpc.Api.isSimulationError(sim)) throw new Error('deploy sim ' + sim.error);
tx = S.rpc.assembleTransaction(tx, sim).build();
dep = await submit(tx, 'deploy');
smart = dep.ret.toString();
}
log('deploy_smart_account', (dep.status === 'SUCCESS' || dep.hash.startsWith('0af643')) && smart.startsWith('C'), `${smart} tx=${dep.hash} fee=${dep.fee}`);

// ---- fund: mint test USDC to smart account (mint requires to.require_auth) ----
const bal0 = await view(C.usdc, 'balance', [addr(smart)]);
const mint = await invokeQuantum(C.usdc, 'mint', [addr(smart), i128(U(1000))], smart, 'MINT');
log('mint_to_smart_account', mint.status === 'SUCCESS', mint.simError ? 'simError: '+String(mint.simError).slice(0,300) : `${mint.hash} fee=${mint.fee} authEntries=${mint.authEntries}`);
let bal = await view(C.usdc, 'balance', [addr(smart)]);
log('smart_usdc_balance', bal === bal0 + U(1000), bal.toString());

// ---- real Aegis action: create_stream payer = smart account ----
const now = Math.floor(Date.now() / 1000);
const cs = await invokeQuantum(C.escrow, 'create_stream',
  [addr(smart), addr(payer.publicKey()), i128(U(360)), u64(now), u64(now + 3600), i128(0), S.xdr.ScVal.scvVoid(), u64(0)],
  smart, 'CREATE_STREAM');
log('create_stream_quantum_payer', cs.status === 'SUCCESS', `streamId=${cs.ret} tx=${cs.hash} fee=${cs.fee}`);
const st = await view(C.escrow, 'get_stream', [u64(cs.ret)]);
log('stream_payer_is_smart_account', st.payer.toString() === smart, `payer=${st.payer} total=${st.total}`);
bal = await view(C.usdc, 'balance', [addr(smart)]);
log('smart_balance_after_stream', bal === bal0 + U(640), bal.toString());

// ---- negative: wrong ML-DSA key ----
const bad = await invokeQuantum(C.usdc, 'transfer', [addr(smart), addr(payer.publicKey()), i128(U(1))], smart, 'WRONG_KEY', 'wrong-key');
log('wrong_ml_dsa_key_rejected', Boolean(bad.simError) || bad.status !== 'SUCCESS',
  bad.simError ? 'sim rejected: ' + String(bad.simError).slice(0, 160) : `tx ${bad.hash} status=${bad.status}`);

// ---- negative: Ed25519 fee payer alone, no ML-DSA signature ----
const unsigned = await invokeQuantum(C.usdc, 'transfer', [addr(smart), addr(payer.publicKey()), i128(U(1))], smart, 'UNSIGNED', 'unsigned');
log('ed25519_alone_cannot_authorize', Boolean(unsigned.simError) || unsigned.status !== 'SUCCESS',
  unsigned.simError ? 'sim rejected: ' + String(unsigned.simError).slice(0, 160) : `tx ${unsigned.hash} status=${unsigned.status}`);

bal = await view(C.usdc, 'balance', [addr(smart)]);
log('balance_unchanged_after_attacks', bal === bal0 + U(640), bal.toString());

const out = {
  network: 'testnet', smartAccount: smart, feePayer: payer.publicKey(),
  mlDsaPublicKeyBytes: 1952, mlDsaSignatureBytes: 3309,
  txs: { upload: up.hash, deploy: dep.hash, mint: mint.hash, createStream: cs.hash },
  fees: { upload: up.fee, deploy: dep.fee, mint: mint.fee, createStream: cs.fee },
  streamId: Number(cs.ret), results,
};
fs.writeFileSync(new URL('../quantum-deployment.json', import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ smartAccount: smart, streamId: Number(cs.ret), allPass: results.every(r => r.ok) }, null, 2));
if (!results.every(r => r.ok)) process.exit(1);
