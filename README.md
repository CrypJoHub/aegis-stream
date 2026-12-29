# Aegis Stream

**Yield-bearing programmable escrow & payment streaming on Soroban.**
One settlement rail where human contractors *and* autonomous AI agents get
paid from yield-generating USDC vaults, with atomic Delivery-versus-Payment
(DvP) settlement for tokenized deliverables/invoices.

> Idle escrow should earn while it waits.

Built for **Stellar Hacks: Full Orbit** ($10,000, deadline 29 Dec 2026 21:00 WAT).

**Live: https://aegis-stream.vercel.app** — Home / Stream / Escrow / Vault,
running against the Stellar testnet contracts below. No demo mode, no mock
balances: connect Freighter on Testnet and transact for real.

## The problem

Escrowed and streaming money sits idle. A contractor paid over a month, an
agent with a streaming budget, a milestone locked until delivery — in every
case the payer's USDC earns nothing while locked, and settlement of
"deliverable vs payment" is two separate, trust-me steps.

## The protocol — two release modes, one vault

### Contract 1 · `yield_vault` (Rust/Soroban)
USDC deposits mint vault shares (4626-style accounting). Yield harvested into
the vault raises the share price, so every idle balance earns pro-rata.
- Testnet: `mock_yield_adapter` (admin-funded reserve, deterministic).
- Mainnet: swap in a Blend pool adapter behind the same `harvest` surface.
- **Yield keeper**: `scripts/yield-keeper.mjs` runs daily, harvesting one
  day of target-APY yield (`total_assets × APY / 365`) from the adapter
  into the vault, so the share price rises automatically. Idempotent per
  day; first keeper harvest 18 Dec 2026 (2-day catch-up, share price
  1.0100000 → 1.0102877); harvest 27 Dec 2026 took share price
  1.0121604 → 1.0123046 (tx `6917acd3a198ee4056b28d387a5e602f29b8da1cd6dafbccbc5d7f234b55cdae`);
  latest keeper share price 1.0127374 (29 Dec 2026).

### Contract 2 · `programmable_escrow` (Rust/Soroban)
All locked USDC is deposited into the vault as shares.

1. **Linear Stream** — per-second vesting to a contractor or AI agent;
   claim accrued principal + yield anytime. Optional **agent session key**
   with a hard **daily spend cap** + expiry (`claim_by_agent`): a compromised
   hot key can never drain more than one day's budget. Payer can rotate/revoke
   the key and cancel (unvested refunds, vested stays claimable).
2. **Atomic DvP (milestone/invoice)** — funds release only when, in the *same*
   Soroban transaction, the tokenized deliverable/invoice transfers to the
   payer and/or a proof matching the committed SHA-256 is submitted. If the
   delivery leg fails, the payment leg reverts with it. Refund after deadline.

### Frontend · multi-page + Freighter
Four pages, each wired to the deployed contracts:
- **Home** — the product in one screen, live vault/stream figures, and live
  Stellar network data from Horizon (mainnet pulse, Circle USDC circulation,
  testnet ledger), refreshed in the browser.
- **Stream** — create a per-second stream, watch claimable principal + yield
  tick, **Claim** or **Claim as agent (capped)** against the daily cap meter.
- **Escrow** — create an atomic DvP escrow and **Atomic Settle** it against a
  tokenized invoice / SHA-256 proof.
- **Vault** — live Target APY, share price, total assets and adapter reserve
  read from Soroban RPC, the testnet USDC/INV faucets, and every contract ID
  linked to the explorer.

## Run it

Live site: **https://aegis-stream.vercel.app**

Locally (static bundle, Freighter signing, Soroban RPC reads/writes):
```bash
cd preview && python3 -m http.server 8124   # http://127.0.0.1:8124
# source: preview/src/app-live.js  (esbuild bundle -> preview/app.js)
```

Contracts (needs Rust + Stellar CLI):
```bash
rustup target add wasm32v1-none
cd contracts && cargo test          # vault yield + stream cap + DvP proof tests
node ../scripts/deploy-testnet.mjs   # deploys + initializes + real txs, writes deployment.json
```

## Live on Stellar testnet (16 Dec 2026)

No demo mode. The dashboard reads/writes these deployed Soroban contracts;
connect Freighter (testnet), tap **Get 10,000 testnet USDC** (real faucet
mint tx), then create/claim/settle for real.

| Contract | ID |
|---|---|
| Testnet USDC (faucet token) | `CD3WHKWRVFNALOMWL6EAXVD6WLX7MEX64H4RT54KQQGG5EKAYQNYZDCU` |
| Invoice token (INV) | `CAUYYVGKB6TAN57UAKJNG2V2QAYV2LQFWB6WZZJZIZSI4SD73O46BWA5` |
| Yield adapter (reserve) | `CC2JT5I7DCZGUGR6TJASZL2V2MLVZLBZE4NRVVYYIBNZLGVE2NQWX2HR` |
| Yield vault | `CDGGJH55XLXRHDMQTPSCDOQJ7YNWBWD56J2FOA5XA2AB32WNYI2GDZCN` |
| Programmable escrow | `CBLJS33SZROPCYLIKECX2CSTEOBKBJJRJZL6HKP76CTYNH5GU7RUCIMR` |

Real transactions — view on the Stellar Lab transaction dashboard
(testnet, https://lab.stellar.org/transaction/dashboard) or the raw
Horizon record at https://horizon-testnet.stellar.org/transactions/<hash>.
Contract pages: https://lab.stellar.org/r/testnet/contract/<contract-id>
- Create stream #0: `a46de76d0c40f88585f3c8b44c689afccf97bc1eb8e42c0e9bc9d11ee978f01a`
- Create DvP #0: `985335981d1b99ded39e38e8bb8931d2cbfe51fb269a4c75898664ebe880bacb`
- Harvest yield (share price 1.0000000 → 1.0100000): `b400dc6ab72c303ffb24a38fa0e24dbb9b4856a32452930662626d9322338b7a`
- Agent-capped claim (paid 95.95 = 95 principal + yield): `eae8644c7db6ad4bb024d7e1ed92c482ce2d2be26d6aa24c1fdc8ccc50c11d38`
- Atomic DvP settle (paid 2,525 = 2,500 + yield; 1 INV → payer): `9292813006283bebdecfa15872b5febbf471329f22ad167a76f7fd5f6ee02600`
- Showcase stream #1: `13d6f9bfe5c083deab908dd9aa5f1b8d348ba56bc7aeb0a3681a1d02c8cdd04f` · DvP #1: `a94e1e5dc615f37e74baad687d4bbb40d335be12b55914509a331b624455a8af`

Full record: `deployment.json`. Unit tests: 3/3 pass (`cargo test`,
soroban-sdk 30, protocol 30). Vault accounting verified against custody
16 Dec 2026: `total_assets` $9,640.05 exactly equals the USDC balance held
by the vault contract; share price 1.0100000, Target APY 5.20%.

Honest limits:
- Testnet USDC is an Aegis faucet token (SEP-41, public mint), **not Circle
  USDC** and worth nothing. Mainnet uses Circle USDC's SAC behind the same
  transfer interface.
- Testnet yield is paid from a funded on-chain reserve adapter, not Blend.
  Mainnet swaps in a Blend adapter behind the same harvest surface.
- No mainnet funds. Not audited.

## Quantum Mode — ML-DSA post-quantum authorization (24 Dec 2026)

![Aegis Quantum Mode](docs/quantum-banner.webp)

Aegis actions can be authorized by an **ML-DSA-65 smart account** (NIST
FIPS 204) instead of an Ed25519 key. Protocol 30 / CAP-87 added ML-DSA
verification host functions to Soroban; `contracts/ml_dsa_account` is a
minimal contract account whose `__check_auth` verifies a stored 1,952-byte
ML-DSA-65 public key. It has **no Ed25519 signer, admin or upgrade
entrypoint** — the classic G-address that submits the transaction only pays
fees and cannot authorize the smart account's actions.

Proven on Stellar testnet against the live Aegis contracts above (existing
contracts accepted the C-address payer unchanged, no clone):

- Smart account: `CB5Z6RDFZ4JK6F4XPPSFUFPGIRTQ6CJGRQR5XVMNA3C3JGDHAUA4FH6W`
- Deploy: `0af64321200b0469be7caa78b4d366c183c55a80dc8ea65c56bf3cf3b4738577`
- Mint 1,000 test USDC to the smart account, ML-DSA authorized:
  `e986de7724b68ae7ff29658907ef3cc17988e11276fb00683aa7bd4e9b6f83a8`
  (fee 16,455 stroops)
- **Create stream #20** — payer = smart account, 360 test USDC locked into
  the escrow/vault, ML-DSA authorized:
  `1995aea1c350a910adec91771b4b74ada7ea404ba90418fe3348c028a3c20f86`
  (fee 87,764 stroops vs 77,010 Ed25519 baseline, +14%)
- Latest repeat runs: 26 Dec regular 16/16 (stream #28, DvP #21) + Quantum
  stream #29; 27 Dec regular 16/16 (stream #31:
  `8df800cd3354a4b9f3faecf6a60046ef3607d6513f0753cc5901543998df07e9`,
  atomic DvP #23 settled:
  `83646ef97ed9141922362db34086a30004fe1389ae7947b98f50ed17e0719efd`)
  + Quantum stream #32, payer = ML-DSA smart account:
  `c3ab209e5db39ce9dd0aa8eb71ebab2c485664e2d463f11751c5ff92907130e5`.
  Wrong-key and Ed25519-alone rejected again, balance unchanged.
  Final runs: 28 Dec regular 16/16 (stream #33, DvP #24) + Quantum stream
  #34, wrong-key and Ed25519-alone rejected; 29 Dec final regular run 16/16
  (stream #36 fully claimed, atomic DvP #26 settled), keeper share price
  1.0127374.

- Negative tests: wrong ML-DSA key rejected `Error(Auth, InvalidAction)`;
  Ed25519 fee payer alone (unsigned auth entry) rejected the same way,
  balance unchanged.

The homepage carries a Quantum Mode panel (toggle, ML-DSA key create/import
with backup warning, local sign test, proven-transaction links). An **ⓘ info
button** beside **Import seed (64 hex chars)** explains the seed in the UI
(tap on mobile, hover/focus on desktop) so it is not mistaken for a wallet
secret. In-browser smart-account deploy/fund/action is staged; the proven
flow runs via `node scripts/quantum-e2e.mjs` (seed in `.secrets/`, never
commit; `SMART_ACCOUNT` env reuses an account). Full record:
`quantum-deployment.json`.

### What is the Quantum seed?

The seed is your **ML-DSA private key seed**: 32 bytes, written as 64 hex
characters.

- **Create ML-DSA key** generates a new seed in your browser. This page
  never sends the seed anywhere.
- Back it up somewhere private. Anyone with the seed controls the Quantum
  account, and there is no recovery yet: lost seed = lost account.
- **Import key** restores the same ML-DSA key later by pasting that seed.
- It is **not** your Freighter/Stellar secret key and **not** a recovery
  phrase. Do not paste your Freighter secret key or recovery phrase into
  the Quantum seed field.
- Never share the seed with anyone, and never paste a seed someone gives
  you.

Honest limits:
- Authorization is post-quantum; the transaction envelope, source and fee
  payer still sign with Ed25519, and classic recipient/issuer accounts
  remain Ed25519 until Stellar classic accounts gain post-quantum signers.
- No key rotation, recovery, policy, spend limits or multisig yet — lost
  seed = lost account. Production needs rotation authorized by the current
  ML-DSA key and a recovery set that itself requires ML-DSA.
- Unaudited sample contract and JS signing library (@noble/post-quantum).
- Larger keys/signatures (1,952B public key, 3,309B signature) mean higher
  fees and storage.
- Keeper/admin actions are not quantum-authorized yet.

## Why Stellar / why now

2026 Stellar: stablecoins + RWAs at scale, agents got wallets (x402/MPP),
Blend live for yield. Aegis Stream is the missing middle: the escrow/streaming rail
that pays humans and agents from the same yield-bearing vault and settles
tokenized work atomically.

## Layout
```
contracts/yield_vault/          Contract 1 — USDC vault shares
contracts/programmable_escrow/  Contract 2 — streams, agent caps, atomic DvP
contracts/mock_yield_adapter/   testnet yield reserve (Blend on mainnet)
contracts/test_usdc/            testnet USDC faucet token (SEP-41)
contracts/ml_dsa_account/       Quantum Mode ML-DSA-65 smart account (__check_auth)
preview/                        live multi-page site: index/stream/escrow/vault
                                (+ style/motion CSS, logo.svg, fonts/, src/app-live.js)
frontend/                       earlier Next.js + Freighter dashboard variant
scripts/deploy-testnet.mjs      live testnet deploy + real transactions
scripts/e2e-test.mjs            end-to-end testnet test (fresh Friendbot wallets)
scripts/quantum-e2e.mjs         Quantum Mode proof: ML-DSA mint/stream + negative tests
docs/                           site screenshots (home/stream/escrow/vault)
```
