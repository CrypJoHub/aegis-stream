# Aegis Stream

**Yield-bearing programmable escrow & payment streaming on Soroban.**
One settlement rail where human contractors *and* autonomous AI agents get
paid from yield-generating USDC vaults, with atomic Delivery-versus-Payment
(DvP) settlement for tokenized deliverables/invoices.

> Idle escrow should earn while it waits.

Built for **Stellar Hacks: Full Orbit** ($10,000, deadline 29 Dec 2026 21:00 WAT).

**Live site:** https://sluice-payfi.vercel.app (Stellar testnet, Freighter)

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

### Site · multi-page, Freighter
The live site is multi-page — **Home / Stream / Escrow / Vault**:

- **Home** — introduces the protocol, live vault panel (APY, share price,
  rate, agent cap from chain), how it works, who it pays, and live Stellar
  network data (mainnet pulse, XLM, USDC in circulation, testnet ledger —
  from Horizon/CoinGecko) below.
- **Stream** — create a linear stream; live claim panel with claimable
  principal + yield, agent cap meter, **Claim** / **Claim as agent (capped)**.
- **Escrow** — create an atomic DvP escrow; settle panel with proof
  commitment and delivery-leg toggle, **Atomic Settle**.
- **Vault** — live APY / share price / total assets / adapter reserve,
  testnet faucet buttons, and all five deployed contract addresses with
  explorer links.

Black/white type (Fraunces + Public Sans, IBM Plex Mono for data),
Coin Current logo, Iconly-style icons and spring micro-interactions.
No demo mode: figures come from Soroban RPC / Horizon, and every
create/claim/settle is a real Freighter-signed testnet transaction.
`frontend/` holds an earlier Next.js + Freighter variant of the dashboard.

## Run it

Live site (static multi-page bundle, Freighter signing, Soroban RPC reads/writes):
```bash
cd preview && python3 -m http.server 8124   # http://127.0.0.1:8124
# source: preview/src/app-live.js  (esbuild bundle -> preview/app.js)
```

Next.js app:
```bash
cd frontend && npm install && npm run dev
```

Contracts (needs Rust + Stellar CLI):
```bash
rustup target add wasm32v1-none
cd contracts && cargo test          # vault yield + stream cap + DvP proof tests
node ../scripts/deploy-testnet.mjs   # deploys + initializes + real txs, writes deployment.json
```

## Live on Stellar testnet (16 Dec 2026)

No demo mode. The site reads/writes these deployed Soroban contracts;
connect Freighter (testnet), tap **Get 10,000 testnet USDC** (real faucet
mint tx), then create/claim/settle for real.

| Contract | ID |
|---|---|
| Testnet USDC (faucet token) | `CD3WHKWRVFNALOMWL6EAXVD6WLX7MEX64H4RT54KQQGG5EKAYQNYZDCU` |
| Invoice token (INV) | `CAUYYVGKB6TAN57UAKJNG2V2QAYV2LQFWB6WZZJZIZSI4SD73O46BWA5` |
| Yield adapter (reserve) | `CC2JT5I7DCZGUGR6TJASZL2V2MLVZLBZE4NRVVYYIBNZLGVE2NQWX2HR` |
| Yield vault | `CDGGJH55XLXRHDMQTPSCDOQJ7YNWBWD56J2FOA5XA2AB32WNYI2GDZCN` |
| Programmable escrow | `CBLJS33SZROPCYLIKECX2CSTEOBKBJJRJZL6HKP76CTYNH5GU7RUCIMR` |

Real transactions (stellar.expert/explorer/testnet/tx/…):
- Create stream #0: `a46de76d0c40f88585f3c8b44c689afccf97bc1eb8e42c0e9bc9d11ee978f01a`
- Create DvP #0: `985335981d1b99ded39e38e8bb8931d2cbfe51fb269a4c75898664ebe880bacb`
- Harvest yield (share price 1.0000000 → 1.0100000): `b400dc6ab72c303ffb24a38fa0e24dbb9b4856a32452930662626d9322338b7a`
- Agent-capped claim (paid 95.95 = 95 principal + yield): `eae8644c7db6ad4bb024d7e1ed92c482ce2d2be26d6aa24c1fdc8ccc50c11d38`
- Atomic DvP settle (paid 2,525 = 2,500 + yield; 1 INV → payer): `9292813006283bebdecfa15872b5febbf471329f22ad167a76f7fd5f6ee02600`
- Showcase stream #1: `13d6f9bfe5c083deab908dd9aa5f1b8d348ba56bc7aeb0a3681a1d02c8cdd04f` · DvP #1: `a94e1e5dc615f37e74baad687d4bbb40d335be12b55914509a331b624455a8af`

Full record: `deployment.json`. Unit tests: 3/3 pass (`cargo test`,
soroban-sdk 30, protocol 30).

Honest limits:
- Testnet USDC is an Aegis faucet token (SEP-41, public mint), **not Circle
  USDC** and worth nothing. Mainnet uses Circle USDC's SAC behind the same
  transfer interface.
- Testnet yield is paid from a funded on-chain reserve adapter, not Blend.
  Mainnet swaps in a Blend adapter behind the same harvest surface.
- No mainnet funds. Not audited.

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
frontend/                       Next.js + Freighter dashboard variant
preview/                        live multi-page site: index/stream/escrow/vault
                                (+ style/motion CSS, logo.svg, fonts/, src/app-live.js)
scripts/deploy-testnet.mjs      live testnet deploy + real transactions
docs/                           site screenshots (home/stream/escrow/vault)
```
