//! Testnet yield adapter (reserve-funded).
//! Holds a reserve of testnet USDC and releases it to the vault on harvest,
//! standing in for a Blend pool redemption. Mainnet swaps this for a Blend
//! adapter with the same surface. Only the vault may trigger a harvest, so
//! every release is credited to vault shareholders in the same transaction.

#![no_std]
use soroban_sdk::{contract, contractimpl, symbol_short, token, Address, Env};

#[contract]
pub struct MockYieldAdapter;

#[contractimpl]
impl MockYieldAdapter {
    pub fn initialize(env: Env, admin: Address, usdc: Address) {
        if env.storage().instance().has(&symbol_short!("admin")) { panic!("already initialized"); }
        admin.require_auth();
        env.storage().instance().set(&symbol_short!("admin"), &admin);
        env.storage().instance().set(&symbol_short!("usdc"), &usdc);
    }
    pub fn set_vault(env: Env, vault: Address) {
        let admin: Address = env.storage().instance().get(&symbol_short!("admin")).unwrap();
        admin.require_auth();
        env.storage().instance().set(&symbol_short!("vault"), &vault);
    }
    pub fn fund(env: Env, from: Address, amount: i128) {
        from.require_auth();
        Self::usdc(&env).transfer(&from, &env.current_contract_address(), &amount);
    }
    /// Release reserve yield to the vault. Vault-only: the vault credits
    /// shareholders (share price rises) in the same transaction.
    pub fn harvest(env: Env, amount: i128) {
        let vault: Address = env.storage().instance().get(&symbol_short!("vault")).unwrap();
        vault.require_auth();
        Self::usdc(&env).transfer(&env.current_contract_address(), &vault, &amount);
    }
    pub fn reserve(env: Env) -> i128 {
        Self::usdc(&env).balance(&env.current_contract_address())
    }
    fn usdc(env: &Env) -> token::Client<'_> {
        let a: Address = env.storage().instance().get(&symbol_short!("usdc")).unwrap();
        token::Client::new(env, &a)
    }
}
