// Stellar testnet wiring: Freighter connect + Horizon status + Soroban calls.
// Contract IDs come from env after scripts/deploy-testnet.sh runs.
// Contracts are live on Stellar testnet (see deployment.json).
export const NETWORK = {
  horizon: 'https://horizon-testnet.stellar.org',
  rpc: 'https://soroban-testnet.stellar.org',
  passphrase: 'Test SDF Network ; September 2015',
};
export const CONTRACTS = {
  vault: process.env.NEXT_PUBLIC_VAULT_ID || 'CDGGJH55XLXRHDMQTPSCDOQJ7YNWBWD56J2FOA5XA2AB32WNYI2GDZCN',
  escrow: process.env.NEXT_PUBLIC_ESCROW_ID || 'CBLJS33SZROPCYLIKECX2CSTEOBKBJJRJZL6HKP76CTYNH5GU7RUCIMR',
  usdc: process.env.NEXT_PUBLIC_USDC_SAC || 'CD3WHKWRVFNALOMWL6EAXVD6WLX7MEX64H4RT54KQQGG5EKAYQNYZDCU',
  invoiceToken: 'CAUYYVGKB6TAN57UAKJNG2V2QAYV2LQFWB6WZZJZIZSI4SD73O46BWA5',
  yieldAdapter: 'CC2JT5I7DCZGUGR6TJASZL2V2MLVZLBZE4NRVVYYIBNZLGVE2NQWX2HR',
};
export const deployed = () => Boolean(CONTRACTS.vault && CONTRACTS.escrow);

export async function connectFreighter() {
  const freighter = await import('@stellar/freighter-api');
  const access = await freighter.requestAccess();
  if (access.error) throw new Error(access.error);
  return access.address;
}

export async function latestLedger() {
  const r = await fetch(`${NETWORK.horizon}/ledgers?order=desc&limit=1`);
  const j = await r.json();
  return j._embedded.records[0];
}

// Soroban invocation builder (used once contracts are deployed).
// fn examples: create_stream, claim, claim_by_agent, create_dvp, settle_dvp
export async function invokeEscrow({ source, fn, args, sign }) {
  if (!deployed()) throw new Error('Contract IDs missing');
  const sdk = await import('@stellar/stellar-sdk');
  const server = new sdk.rpc.Server(NETWORK.rpc);
  const account = await server.getAccount(source);
  const contract = new sdk.Contract(CONTRACTS.escrow);
  let tx = new sdk.TransactionBuilder(account, {
    fee: sdk.BASE_FEE, networkPassphrase: NETWORK.passphrase,
  }).addOperation(contract.call(fn, ...args)).setTimeout(60).build();
  tx = await server.prepareTransaction(tx);
  const signed = await sign(tx.toXDR());
  const sent = await server.sendTransaction(sdk.TransactionBuilder.fromXDR(signed, NETWORK.passphrase));
  return sent.hash;
}
