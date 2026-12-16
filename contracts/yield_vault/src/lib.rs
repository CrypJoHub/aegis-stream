//! Aegis Stream — Contract 1: Yield Vault
//!
//! USDC deposits mint vault shares (ERC-4626-style accounting, Soroban-native).
//! Idle escrow/stream balances sit here as shares; as yield is harvested the
//! share price rises, so unwithdrawn funds earn while they wait to be paid.
//!
//! Yield source is pluggable:
//!  - testnet: `mock_yield_adapter` (admin-funded reserve, deterministic APY)
//!  - mainnet: a Blend pool adapter implementing the same `harvest` surface
//!    (supply USDC to Blend, redeem bTokens, forward the delta here).
//! The vault itself never custodies anything except the underlying USDC and
//! only ever mints/burns shares against real transfers.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, Env,
};

const SCALE: i128 = 10_000_000; // 1e7, matches Stellar asset precision

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    InsufficientShares = 4,
    Unauthorized = 5,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    Usdc,
    Adapter,      // Option<Address> yield adapter (mock on testnet, Blend on mainnet)
    ApyBps,       // advertised APY, basis points (display / adapter target)
    TotalAssets,  // i128 underlying accounted to shareholders
    TotalShares,  // i128 shares outstanding
    Shares(Address),
}

#[contract]
pub struct YieldVault;

#[contractimpl]
impl YieldVault {
    pub fn initialize(
        env: Env,
        admin: Address,
        usdc: Address,
        adapter: Option<Address>,
        apy_bps: u32,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Usdc, &usdc);
        s.set(&DataKey::Adapter, &adapter);
        s.set(&DataKey::ApyBps, &apy_bps);
        s.set(&DataKey::TotalAssets, &0i128);
        s.set(&DataKey::TotalShares, &0i128);
        Ok(())
    }

    /// Deposit USDC, receive shares at the current share price.
    pub fn deposit(env: Env, from: Address, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        from.require_auth();
        let shares = Self::convert_to_shares(env.clone(), amount);
        Self::usdc(&env).transfer(&from, &env.current_contract_address(), &amount);
        Self::mint(&env, &from, shares);
        Self::add_assets(&env, amount);
        env.events()
            .publish((symbol_short!("deposit"), from), (amount, shares));
        Ok(shares)
    }

    /// Burn shares, receive underlying (principal + accrued yield) to `to`.
    /// Caller must own the shares; `to` may differ (escrow pays recipient).
    pub fn withdraw(env: Env, owner: Address, to: Address, shares: i128) -> Result<i128, Error> {
        if shares <= 0 {
            return Err(Error::InvalidAmount);
        }
        owner.require_auth();
        if Self::shares_of(env.clone(), owner.clone()) < shares {
            return Err(Error::InsufficientShares);
        }
        let assets = Self::convert_to_assets(env.clone(), shares);
        Self::burn(&env, &owner, shares);
        Self::add_assets(&env, -assets);
        Self::usdc(&env).transfer(&env.current_contract_address(), &to, &assets);
        env.events()
            .publish((symbol_short!("withdraw"), owner), (shares, assets));
        Ok(assets)
    }

    /// Harvest yield from the adapter/reserve into the vault. Every existing
    /// share becomes worth more underlying — this is how idle escrow earns.
    /// Testnet: funded by the mock adapter reserve. Mainnet: Blend redemption.
    pub fn harvest_yield(env: Env, funder: Address, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        funder.require_auth();
        Self::usdc(&env).transfer(&funder, &env.current_contract_address(), &amount);
        Self::add_assets(&env, amount);
        env.events()
            .publish((symbol_short!("harvest"), funder), amount);
        Ok(Self::share_price(env))
    }

    /// Pull yield from the configured adapter (testnet reserve / mainnet
    /// Blend) and credit it to shareholders: share price rises atomically.
    pub fn harvest_from_adapter(env: Env, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        Self::require_admin(&env)?;
        let adapter: Option<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Adapter)
            .unwrap_or(None);
        let adapter = adapter.ok_or(Error::NotInitialized)?;
        AdapterClient::new(&env, &adapter).harvest(&amount);
        Self::add_assets(&env, amount);
        env.events()
            .publish((symbol_short!("harvest"), adapter), amount);
        Ok(Self::share_price(env))
    }

    pub fn set_apy(env: Env, apy_bps: u32) -> Result<(), Error> {
        Self::require_admin(&env)?;
        env.storage().instance().set(&DataKey::ApyBps, &apy_bps);
        Ok(())
    }

    // ---- views ----
    pub fn total_assets(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::TotalAssets)
            .unwrap_or(0)
    }
    pub fn total_shares(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::TotalShares)
            .unwrap_or(0)
    }
    pub fn shares_of(env: Env, owner: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Shares(owner))
            .unwrap_or(0)
    }
    pub fn apy_bps(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::ApyBps).unwrap_or(0)
    }
    /// Underlying per share, scaled by 1e7. Starts at 1.0, only rises with yield.
    pub fn share_price(env: Env) -> i128 {
        let (a, s) = (Self::total_assets(env.clone()), Self::total_shares(env));
        if s == 0 {
            SCALE
        } else {
            a * SCALE / s
        }
    }
    pub fn convert_to_shares(env: Env, assets: i128) -> i128 {
        let (a, s) = (Self::total_assets(env.clone()), Self::total_shares(env));
        if s == 0 || a == 0 {
            assets
        } else {
            assets * s / a
        }
    }
    pub fn convert_to_assets(env: Env, shares: i128) -> i128 {
        let (a, s) = (Self::total_assets(env.clone()), Self::total_shares(env));
        if s == 0 {
            shares
        } else {
            shares * a / s
        }
    }
    pub fn balance_assets(env: Env, owner: Address) -> i128 {
        let sh = Self::shares_of(env.clone(), owner);
        Self::convert_to_assets(env, sh)
    }

    // ---- internals ----
    fn usdc(env: &Env) -> token::Client {
        let addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::Usdc)
            .expect("not initialized");
        token::Client::new(env, &addr)
    }
    fn require_admin(env: &Env) -> Result<(), Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)?;
        admin.require_auth();
        Ok(())
    }
    fn mint(env: &Env, to: &Address, shares: i128) {
        let key = DataKey::Shares(to.clone());
        let bal: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        env.storage().persistent().set(&key, &(bal + shares));
        let total = Self::total_shares(env.clone()) + shares;
        env.storage().instance().set(&DataKey::TotalShares, &total);
    }
    fn burn(env: &Env, from: &Address, shares: i128) {
        let key = DataKey::Shares(from.clone());
        let bal: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        env.storage().persistent().set(&key, &(bal - shares));
        let total = Self::total_shares(env.clone()) - shares;
        env.storage().instance().set(&DataKey::TotalShares, &total);
    }
    fn add_assets(env: &Env, delta: i128) {
        let total = Self::total_assets(env.clone()) + delta;
        env.storage().instance().set(&DataKey::TotalAssets, &total);
    }
}

#[soroban_sdk::contractclient(name = "AdapterClient")]
pub trait AdapterInterface {
    fn harvest(env: Env, amount: i128);
}

#[cfg(test)]
mod test;
