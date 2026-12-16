// Aegis Stream — live Stellar testnet deployment + real transactions.
// Deploys test_usdc (faucet), invoice token, yield adapter, yield_vault,
// programmable_escrow; initializes; mints; funds adapter reserve; creates a
// real stream + DvP; harvests yield; agent-capped claim; atomic settle.
// Secrets are read from your local Stellar CLI identity store, never printed.
// Create identities first: stellar keys generate aegis-deployer --network testnet --fund
// (same for aegis-recipient / aegis-agent). Set STELLAR_CLI if `stellar` is not on PATH.
// Requires @stellar/stellar-sdk (NODE_PATH or run from a dir that has it).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as S from '@stellar/stellar-sdk';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RPC = 'https://soroban-testnet.stellar.org';
const PASS = S.Networks.TESTNET;
const rawServer = new S.rpc.Server(RPC);
const server = new Proxy(rawServer, { get(t, p) {
  const v = t[p];
  if (typeof v !== 'function') return v;
  return async (...a) => {
    let err;
    for (let i = 0; i < 8; i++) {
      try { return await v.apply(t, a); }
      catch (e) { err = e; console.log(`retry ${String(p)} (${i + 1}): ${e.message}`); await new Promise(r => setTimeout(r, 3000)); }
    }
    throw err;
  };
}});
const STATE_FILE = path.join(ROOT, 'deployment.json');
const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : { network: 'testnet', contracts: {}, txs: {}, accounts: {} };
const save = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

import { execFileSync } from 'node:child_process';
function kp(name) {
  const secret = execFileSync(process.env.STELLAR_CLI || 'stellar',
    ['keys', 'secret', name], { encoding: 'utf8' }).trim().split('\n').pop().trim();
  return S.Keypair.fromSecret(secret);
}
const deployer = kp('aegis-deployer'), recipient = kp('aegis-recipient'), agent = kp('aegis-agent');
state.accounts = { deployer: deployer.publicKey(), recipient: recipient.publicKey(), agent: agent.publicKey() };
save();

const addr = a => new S.Address(a).toScVal();
const i128 = n => S.nativeToScVal(BigInt(n), { type: 'i128' });
const u64 = n => S.nativeToScVal(BigInt(n), { type: 'u64' });
const u32 = n => S.nativeToScVal(n, { type: 'u32' });
const str = s => S.nativeToScVal(s, { type: 'string' });
const optAddr = a => a ? addr(a) : S.xdr.ScVal.scvVoid();
const bytes = b => S.xdr.ScVal.scvBytes(b);
const U = n => BigInt(Math.round(n * 1e7)); // USDC units

async function send(op, source, label) {
  for (let attempt = 1; ; attempt++) {
  try {
  const acct = await server.getAccount(source.publicKey());
  let tx = new S.TransactionBuilder(acct, { fee: '1000000', networkPassphrase: PASS })
    .addOperation(op).setTimeout(600).build();
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(`${label} sim: ${sim.error}`);
  tx = S.rpc.assembleTransaction(tx, sim).build();
  tx.sign(source);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(`${label} send: ${JSON.stringify(sent.errorResult)}`);
  let got;
  for (let i = 0; i < 40; i++) {
    got = await server.getTransaction(sent.hash);
    if (got.status !== 'NOT_FOUND') break;
    await new Promise(r => setTimeout(r, 2000));
  }
  if (got.status !== 'SUCCESS') throw new Error(`${label} tx ${sent.hash}: ${got.status}`);
  const ret = got.returnValue ? S.scValToNative(got.returnValue) : null;
  console.log(`${label}: ${sent.hash} -> ${typeof ret === 'bigint' ? ret.toString() : JSON.stringify(ret)}`);
  state.txs[label] = sent.hash; save();
  return { hash: sent.hash, ret };
  } catch (e) {
    if (attempt >= 6 || /sim:/.test(e.message)) throw e;
    console.log(`${label} attempt ${attempt} failed: ${e.message}; rebuilding`);
    await new Promise(r => setTimeout(r, 5000));
  }
  }
}
const invoke = (id, method, args, source, label) =>
  send(S.Operation.invokeContractFunction({ contract: id, function: method, args }), source, label);

async function deploy(wasmName, key) {
  if (state.contracts[key]) { console.log(`${key} exists ${state.contracts[key]}`); return state.contracts[key]; }
  const wasm = fs.readFileSync(path.join(ROOT, 'contracts/target/wasm32v1-none/release', wasmName));
  const up = await send(S.Operation.uploadContractWasm({ wasm }), deployer, `upload_${key}`);
  const wasmHash = Buffer.from(up.ret, 'hex').length === 32 ? Buffer.from(up.ret, 'hex') : crypto.createHash('sha256').update(wasm).digest();
  const created = await send(S.Operation.createCustomContract({
    address: new S.Address(deployer.publicKey()), wasmHash, salt: crypto.randomBytes(32),
  }), deployer, `deploy_${key}`);
  state.contracts[key] = created.ret; save();
  console.log(`${key} = ${created.ret}`);
  return created.ret;
}

const usdc = await deploy('test_usdc.wasm', 'usdc');
const inv = await deploy('test_usdc.wasm', 'invoiceToken');
const adapter = await deploy('mock_yield_adapter.wasm', 'yieldAdapter');
const vault = await deploy('yield_vault.wasm', 'yieldVault');
const escrow = await deploy('programmable_escrow.wasm', 'programmableEscrow');

if (!state.initialized) {
  await invoke(usdc, 'initialize', [addr(deployer.publicKey()), str('Aegis Testnet USDC'), str('USDC'), u32(7)], deployer, 'init_usdc');
  await invoke(inv, 'initialize', [addr(deployer.publicKey()), str('Aegis Invoice Token'), str('INV'), u32(7)], deployer, 'init_invoice');
  await invoke(adapter, 'initialize', [addr(deployer.publicKey()), addr(usdc)], deployer, 'init_adapter');
  await invoke(vault, 'initialize', [addr(deployer.publicKey()), addr(usdc), optAddr(adapter), u32(520)], deployer, 'init_vault');
  await invoke(adapter, 'set_vault', [addr(vault)], deployer, 'adapter_set_vault');
  await invoke(escrow, 'initialize', [addr(deployer.publicKey()), addr(usdc), addr(vault)], deployer, 'init_escrow');
  state.initialized = true; save();
}
if (!state.funded) {
  await invoke(usdc, 'mint', [addr(deployer.publicKey()), i128(U(50000))], deployer, 'mint_usdc_deployer');
  await invoke(inv, 'mint', [addr(recipient.publicKey()), i128(U(10))], recipient, 'mint_invoice_recipient');
  await invoke(adapter, 'fund', [addr(deployer.publicKey()), i128(U(5000))], deployer, 'fund_adapter_reserve');
  state.funded = true; save();
}

const now = Math.floor(Date.now() / 1000);
if (state.streamId === undefined) {
  const r = await invoke(escrow, 'create_stream', [
    addr(deployer.publicKey()), addr(recipient.publicKey()), i128(U(3600)),
    u64(now - 60), u64(now - 60 + 3600), i128(U(100)), optAddr(agent.publicKey()), u64(now + 7 * 86400),
  ], deployer, 'create_stream_0');
  state.streamId = Number(r.ret); save();
}
const proofText = 'invoice-1042-signed-deliverable';
const proofHash = crypto.createHash('sha256').update(proofText).digest();
if (state.dvpId === undefined) {
  const r = await invoke(escrow, 'create_dvp', [
    addr(deployer.publicKey()), addr(recipient.publicKey()), i128(U(2500)),
    optAddr(inv), i128(U(1)), bytes(proofHash), u64(now + 14 * 86400),
  ], deployer, 'create_dvp_0');
  state.dvpId = Number(r.ret); save();
}
if (!state.harvested) {
  await invoke(vault, 'harvest_from_adapter', [i128(U(61))], deployer, 'harvest_yield_61');
  state.harvested = true; save();
}
// Views (simulation only, no tx)
async function view(id, method, args) {
  const acct = await server.getAccount(deployer.publicKey());
  const tx = new S.TransactionBuilder(acct, { fee: '100', networkPassphrase: PASS })
    .addOperation(S.Operation.invokeContractFunction({ contract: id, function: method, args }))
    .setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(`view ${method}: ${sim.error}`);
  return S.scValToNative(sim.result.retval);
}
console.log('vault total_assets', (await view(vault, 'total_assets', [])).toString());
console.log('vault share_price', (await view(vault, 'share_price', [])).toString());
console.log('stream claimable', (await view(escrow, 'claimable', [u64(state.streamId)])).toString());
console.log('recipient usdc before claim', (await view(usdc, 'balance', [addr(recipient.publicKey())])).toString());

if (!state.agentClaimed) {
  await new Promise(r => setTimeout(r, 15000)); // let more vest
  await invoke(escrow, 'claim_by_agent', [u64(state.streamId), addr(agent.publicKey())], agent, 'claim_by_agent');
  state.agentClaimed = true; save();
}
if (!state.dvpSettled) {
  await invoke(escrow, 'settle_dvp', [u64(state.dvpId), bytes(Buffer.from(proofText))], recipient, 'settle_dvp');
  state.dvpSettled = true; save();
}
if (state.showcaseStreamId === undefined) {
  const t = Math.floor(Date.now() / 1000);
  const r = await invoke(escrow, 'create_stream', [
    addr(deployer.publicKey()), addr(recipient.publicKey()), i128(U(3600)),
    u64(t), u64(t + 3600), i128(U(100)), optAddr(agent.publicKey()), u64(t + 7 * 86400),
  ], deployer, 'create_showcase_stream');
  state.showcaseStreamId = Number(r.ret); save();
  const d = await invoke(escrow, 'create_dvp', [
    addr(deployer.publicKey()), addr(recipient.publicKey()), i128(U(2500)),
    optAddr(inv), i128(U(1)), bytes(proofHash), u64(t + 14 * 86400),
  ], deployer, 'create_showcase_dvp');
  state.showcaseDvpId = Number(d.ret); save();
}
console.log('recipient usdc after', (await view(usdc, 'balance', [addr(recipient.publicKey())])).toString());
console.log('payer invoice balance', (await view(inv, 'balance', [addr(deployer.publicKey())])).toString());
console.log('vault total_assets after', (await view(vault, 'total_assets', [])).toString());
state.explorer = 'https://stellar.expert/explorer/testnet';
save();
console.log(JSON.stringify(state, null, 2));
