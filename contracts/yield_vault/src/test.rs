use super::*;
use soroban_sdk::testutils::Address as _;
use soroban_sdk::token::{StellarAssetClient, TokenClient};

fn setup() -> (Env, YieldVaultClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let usdc_admin = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(usdc_admin.clone());
    let vault_id = env.register(YieldVault, ());
    let vault = YieldVaultClient::new(&env, &vault_id);
    vault.initialize(&admin, &usdc.address(), &None, &520);
    (env, vault, usdc.address(), usdc_admin)
}

#[test]
fn deposit_harvest_withdraw_pays_yield() {
    let (env, vault, usdc_addr, usdc_admin) = setup();
    let alice = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc_addr).mint(&alice, &1_000_0000000);
    StellarAssetClient::new(&env, &usdc_addr).mint(&usdc_admin, &100_0000000);

    let shares = vault.deposit(&alice, &1_000_0000000);
    assert_eq!(shares, 1_000_0000000);
    assert_eq!(vault.share_price(), 10_000_000);

    // 100 USDC yield harvested -> share price 1.10
    vault.harvest_yield(&usdc_admin, &100_0000000);
    assert_eq!(vault.share_price(), 11_000_000);
    assert_eq!(vault.balance_assets(&alice), 1_100_0000000);

    let paid = vault.withdraw(&alice, &alice, &shares);
    assert_eq!(paid, 1_100_0000000);
    assert_eq!(TokenClient::new(&env, &usdc_addr).balance(&alice), 1_100_0000000);
}
