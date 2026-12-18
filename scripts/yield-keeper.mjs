// Aegis Stream yield keeper (Stellar testnet).
// Daily: harvest one day of target-APY yield from the reserve adapter into
// the vault, so the share price rises automatically instead of waiting for
// a manual harvest. Amount = total_assets * apy_bps/10000 / 365, capped by
// the adapter reserve. Idempotent per UTC day via keeper-state.json
// (--force overrides, --days N harvests N days for catch-up).
// Signs with the local Stellar CLI identity `aegis-deployer` (vault admin);
// the secret is read from the CLI store and never printed.
// Run: NODE_PATH=~/workspace/tools/aegis-js/node_modules node scripts/yield-keeper.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as S from '@stellar/stellar-sdk';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RPC = 'https://soroban-testnet.stellar.org';
const PASS = S.Networks.TESTNET;
const server = new S.rpc.Server(RPC);
const deployment = JSON.parse(fs.readFileSync(path.join(ROOT, 'deployment.json'), 'utf8'));
const VAULT = deployment.contracts.yieldVault;
const ADAPTER = deployment.contracts.yieldAdapter;
const STATE_FILE = path.join(ROOT, 'keeper-state.json');
const LOG_FILE = path.join(ROOT, 'keeper-log.md');

const args = process.argv.slice(2);
const force = args.includes('--force');
const daysIdx = args.indexOf('--days');
const days = daysIdx >= 0 ? Math.max(1, parseInt(args[daysIdx + 1], 10) || 1) : 1;

const secret = execFileSync(`${process.env.HOME}/workspace/tools/stellar-cli/stellar`,
  ['keys', 'secret', 'aegis-deployer'], { encoding: 'utf8' }).trim().split('\n').pop().trim();
const keeper = S.Keypair.fromSecret(secret);
const i128 = n => S.nativeToScVal(BigInt(n), { type: 'i128' });
const fmt = units => (Number(units) / 1e7).toFixed(7);

async function view(id, method) {
  const acct = await server.getAccount(keeper.publicKey());
  const tx = new S.TransactionBuilder(acct, { fee: '100', networkPassphrase: PASS })
    .addOperation(S.Operation.invokeContractFunction({ contract: id, function: method, args: [] }))
    .setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (S.rpc.Api.isSimulationError(sim)) throw new Error(`view ${method}: ${sim.error}`);
  return S.scValToNative(sim.result.retval);
}

const today = new Date().toISOString().slice(0, 10);
const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {};
if (state.lastHarvestDay === today && !force) {
  console.log(`already harvested today (${today}, tx ${state.lastTx}); skipping (use --force to override)`);
  process.exit(0);
}

const totalAssets = BigInt(await view(VAULT, 'total_assets'));
const apyBps = BigInt(await view(VAULT, 'apy_bps'));
const priceBefore = BigInt(await view(VAULT, 'share_price'));
const reserve = BigInt(await view(ADAPTER, 'reserve'));
let amount = (totalAssets * apyBps * BigInt(days)) / 10000n / 365n;
if (amount > reserve) amount = reserve;
console.log(`vault assets ${fmt(totalAssets)} APY ${Number(apyBps) / 100}% reserve ${fmt(reserve)}`);
console.log(`share price before ${fmt(priceBefore)}; harvesting ${days} day(s) = ${fmt(amount)} testnet USDC`);
if (amount <= 0n) { console.log('nothing to harvest'); process.exit(0); }

const acct = await server.getAccount(keeper.publicKey());
let tx = new S.TransactionBuilder(acct, { fee: '1000000', networkPassphrase: PASS })
  .addOperation(S.Operation.invokeContractFunction({
    contract: VAULT, function: 'harvest_from_adapter', args: [i128(amount)],
  })).setTimeout(600).build();
const sim = await server.simulateTransaction(tx);
if (S.rpc.Api.isSimulationError(sim)) throw new Error(`harvest sim: ${sim.error}`);
tx = S.rpc.assembleTransaction(tx, sim).build();
tx.sign(keeper);
const sent = await server.sendTransaction(tx);
if (sent.status === 'ERROR') throw new Error(`harvest send: ${JSON.stringify(sent.errorResult)}`);
let got;
for (let i = 0; i < 40; i++) {
  got = await server.getTransaction(sent.hash);
  if (got.status !== 'NOT_FOUND') break;
  await new Promise(r => setTimeout(r, 2000));
}
if (got.status !== 'SUCCESS') throw new Error(`harvest tx ${sent.hash}: ${got.status}`);
const priceAfter = BigInt(await view(VAULT, 'share_price'));
const assetsAfter = BigInt(await view(VAULT, 'total_assets'));
console.log(`harvest tx ${sent.hash} SUCCESS ledger ${got.ledger}`);
console.log(`share price ${fmt(priceBefore)} -> ${fmt(priceAfter)}; total assets ${fmt(assetsAfter)}`);

fs.writeFileSync(STATE_FILE, JSON.stringify({
  lastHarvestDay: today, lastTx: sent.hash, lastAmount: fmt(amount), days,
  sharePriceBefore: fmt(priceBefore), sharePriceAfter: fmt(priceAfter),
  at: new Date().toISOString(),
}, null, 2));
fs.appendFileSync(LOG_FILE,
  `- ${new Date().toISOString()} harvest ${fmt(amount)} (${days}d) tx ${sent.hash} share price ${fmt(priceBefore)} -> ${fmt(priceAfter)}\n`);
