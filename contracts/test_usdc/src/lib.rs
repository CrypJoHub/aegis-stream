//! Aegis testnet USDC — SEP-41 style token with a public faucet mint.
//! Testnet only: anyone may mint up to the per-call cap so judges and users
//! can fund escrows without KYC, a card, or waiting on a manual faucet.
//! This is NOT Circle USDC and has no value. Mainnet Aegis uses Circle USDC
//! (its Stellar Asset Contract) behind the exact same transfer interface.
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, symbol_short, Address, Env, String};

const FAUCET_CAP: i128 = 100_000 * 10_000_000; // 100k tokens per mint call

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error { AlreadyInitialized = 1, InvalidAmount = 2, InsufficientBalance = 3, InsufficientAllowance = 4 }

#[contracttype]
#[derive(Clone)]
pub enum DataKey { Admin, Name, Symbol, Decimals, TotalSupply, Balance(Address), Allowance(Address, Address) }

#[contract]
pub struct TestUsdc;

#[contractimpl]
impl TestUsdc {
    pub fn initialize(env: Env, admin: Address, name: String, symbol: String, decimals: u32) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) { return Err(Error::AlreadyInitialized); }
        admin.require_auth();
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin); s.set(&DataKey::Name, &name);
        s.set(&DataKey::Symbol, &symbol); s.set(&DataKey::Decimals, &decimals);
        s.set(&DataKey::TotalSupply, &0i128);
        Ok(())
    }
    /// Public testnet faucet. Capped per call; no value, testnet only.
    pub fn mint(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        if amount <= 0 || amount > FAUCET_CAP { return Err(Error::InvalidAmount); }
        to.require_auth();
        Self::credit(&env, &to, amount);
        let total = Self::total_supply(env.clone()) + amount;
        env.storage().instance().set(&DataKey::TotalSupply, &total);
        env.events().publish((symbol_short!("mint"), to), amount);
        Ok(())
    }
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) -> Result<(), Error> {
        if amount < 0 { return Err(Error::InvalidAmount); }
        from.require_auth();
        Self::debit(&env, &from, amount)?;
        Self::credit(&env, &to, amount);
        env.events().publish((symbol_short!("transfer"), from, to), amount);
        Ok(())
    }
    pub fn approve(env: Env, from: Address, spender: Address, amount: i128, _expiration_ledger: u32) -> Result<(), Error> {
        if amount < 0 { return Err(Error::InvalidAmount); }
        from.require_auth();
        env.storage().persistent().set(&DataKey::Allowance(from, spender), &amount);
        Ok(())
    }
    pub fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        env.storage().persistent().get(&DataKey::Allowance(from, spender)).unwrap_or(0)
    }
    pub fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) -> Result<(), Error> {
        if amount < 0 { return Err(Error::InvalidAmount); }
        spender.require_auth();
        let allowed = Self::allowance(env.clone(), from.clone(), spender.clone());
        if allowed < amount { return Err(Error::InsufficientAllowance); }
        env.storage().persistent().set(&DataKey::Allowance(from.clone(), spender), &(allowed - amount));
        Self::debit(&env, &from, amount)?;
        Self::credit(&env, &to, amount);
        Ok(())
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&DataKey::Balance(id)).unwrap_or(0)
    }
    pub fn total_supply(env: Env) -> i128 { env.storage().instance().get(&DataKey::TotalSupply).unwrap_or(0) }
    pub fn decimals(env: Env) -> u32 { env.storage().instance().get(&DataKey::Decimals).unwrap_or(7) }
    pub fn name(env: Env) -> String { env.storage().instance().get(&DataKey::Name).unwrap_or(String::from_str(&env, "Aegis Testnet USDC")) }
    pub fn symbol(env: Env) -> String { env.storage().instance().get(&DataKey::Symbol).unwrap_or(String::from_str(&env, "USDC")) }

    fn credit(env: &Env, to: &Address, amount: i128) {
        let k = DataKey::Balance(to.clone());
        let b: i128 = env.storage().persistent().get(&k).unwrap_or(0);
        env.storage().persistent().set(&k, &(b + amount));
    }
    fn debit(env: &Env, from: &Address, amount: i128) -> Result<(), Error> {
        let k = DataKey::Balance(from.clone());
        let b: i128 = env.storage().persistent().get(&k).unwrap_or(0);
        if b < amount { return Err(Error::InsufficientBalance); }
        env.storage().persistent().set(&k, &(b - amount));
        Ok(())
    }
}
