#!/usr/bin/env bash
# Aegis Stream — deploy to Stellar testnet (free, Friendbot-funded).
# Prereqs: Rust + wasm32 target + Stellar CLI (https://developers.stellar.org/docs/tools/cli)
#   rustup target add wasm32v1-none
#   cargo install --locked stellar-cli   # or download a release binary
set -euo pipefail
cd "$(dirname "$0")/../contracts"

NETWORK=testnet
IDENTITY=${IDENTITY:-aegis-deployer}
stellar keys generate "$IDENTITY" --network "$NETWORK" --fund || true
ADMIN=$(stellar keys address "$IDENTITY")

# Testnet USDC: use the Stellar Asset Contract for a test issuer you control,
# or pass USDC_SAC=<contract id>. Never use mainnet USDC here.
USDC_SAC=${USDC_SAC:?Set USDC_SAC to the testnet USDC SAC contract id}

stellar contract build
WASM=target/wasm32v1-none/release

VAULT=$(stellar contract deploy --wasm "$WASM/yield_vault.wasm" --source "$IDENTITY" --network "$NETWORK")
ADAPTER=$(stellar contract deploy --wasm "$WASM/mock_yield_adapter.wasm" --source "$IDENTITY" --network "$NETWORK")
ESCROW=$(stellar contract deploy --wasm "$WASM/programmable_escrow.wasm" --source "$IDENTITY" --network "$NETWORK")

stellar contract invoke --id "$ADAPTER" --source "$IDENTITY" --network "$NETWORK" -- initialize --admin "$ADMIN" --usdc "$USDC_SAC"
stellar contract invoke --id "$VAULT" --source "$IDENTITY" --network "$NETWORK" -- initialize --admin "$ADMIN" --usdc "$USDC_SAC" --adapter "$ADAPTER" --apy_bps 520
stellar contract invoke --id "$ESCROW" --source "$IDENTITY" --network "$NETWORK" -- initialize --admin "$ADMIN" --usdc "$USDC_SAC" --vault "$VAULT"

echo "VAULT=$VAULT"
echo "ADAPTER=$ADAPTER"
echo "ESCROW=$ESCROW"
echo "Put these in frontend/.env.local as NEXT_PUBLIC_VAULT_ID etc."
