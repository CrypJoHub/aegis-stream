use super::*;
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::token::StellarAssetClient;

struct World {
    env: Env,
    escrow: ProgrammableEscrowClient<'static>,
    payer: Address,
    recipient: Address,
    agent: Address,
}

fn setup() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);
    let admin = Address::generate(&env);
    let usdc_admin = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(usdc_admin);
    let vault_id = env.register(yield_vault::YieldVault, ());
    yield_vault::YieldVaultClient::new(&env, &vault_id)
        .initialize(&admin, &usdc.address(), &None, &520);
    let escrow_id = env.register(ProgrammableEscrow, ());
    let escrow = ProgrammableEscrowClient::new(&env, &escrow_id);
    escrow.initialize(&admin, &usdc.address(), &vault_id);
    let payer = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc.address()).mint(&payer, &10_000_0000000);
    World {
        recipient: Address::generate(&env),
        agent: Address::generate(&env),
        env,
        escrow,
        payer,
    }
}

#[test]
fn stream_vests_linearly_and_agent_cap_binds() {
    let w = setup();
    let now = w.env.ledger().timestamp();
    // 3,600 USDC over 1 hour = 1 USDC/sec; agent capped at 100/day.
    let id = w.escrow.create_stream(
        &w.payer,
        &w.recipient,
        &3_600_0000000,
        &now,
        &(now + 3600),
        &100_0000000,
        &Some(w.agent.clone()),
        &(now + 7 * DAY),
    );
    w.env.ledger().set_timestamp(now + 600); // 600 vested
    assert_eq!(w.escrow.claimable(&id), 600_0000000);
    // Agent key can only pull the daily cap, never the full vested amount.
    let paid = w.escrow.claim_by_agent(&id, &w.agent);
    assert_eq!(paid, 100_0000000);
    assert!(w.escrow.try_claim_by_agent(&id, &w.agent).is_err());
    // Recipient themselves can claim the rest.
    assert_eq!(w.escrow.claim(&id), 500_0000000);
}

#[test]
fn dvp_settles_only_with_matching_proof() {
    let w = setup();
    let now = w.env.ledger().timestamp();
    let proof = Bytes::from_slice(&w.env, b"invoice-1042-signed-deliverable");
    let hash = w.env.crypto().sha256(&proof).to_bytes();
    let id = w.escrow.create_dvp(
        &w.payer,
        &w.recipient,
        &2_500_0000000,
        &None,
        &0,
        &hash,
        &(now + DAY),
    );
    let wrong = Bytes::from_slice(&w.env, b"forged");
    assert!(w.escrow.try_settle_dvp(&id, &Some(wrong)).is_err());
    assert_eq!(w.escrow.settle_dvp(&id, &Some(proof)), 2_500_0000000);
    // Double-settle is impossible.
    assert!(w
        .escrow
        .try_settle_dvp(&id, &Some(Bytes::from_slice(&w.env, b"invoice-1042-signed-deliverable")))
        .is_err());
}
