//! Aegis Stream — Contract 2: Programmable Escrow
//!
//! One settlement rail, two release modes. All locked USDC is deposited into
//! the YieldVault as shares, so idle balances earn while they wait.
//!
//! 1. LINEAR STREAM: per-second vesting to a human contractor or an
//!    autonomous AI agent. The recipient claims accrued funds anytime.
//!    An optional *agent session key* may claim on the agent's behalf, hard-
//!    capped per UTC day and expiring — a hot key that can never drain more
//!    than one day's budget, even if compromised.
//!
//! 2. ATOMIC DvP (milestone / invoice): funds release only when, in the SAME
//!    Soroban transaction, either (a) the tokenized deliverable/invoice token
//!    transfers recipient -> payer, or (b) a cryptographic proof whose
//!    SHA-256 matches the committed hash is submitted. If the deliverable
//!    leg fails, the payment leg reverts with it. Delivery-versus-Payment,
//!    atomic by construction.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, Bytes,
    BytesN, Env,
};

const DAY: u64 = 86_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotFound = 2,
    InvalidAmount = 3,
    InvalidWindow = 4,
    NothingToClaim = 5,
    DailyCapExceeded = 6,
    SessionKeyExpired = 7,
    Unauthorized = 8,
    AlreadySettled = 9,
    ProofMismatch = 10,
    DeadlinePassed = 11,
    DeadlineNotReached = 12,
    StreamCancelled = 13,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum StreamStatus {
    Active,
    Cancelled,
    Completed,
}

#[contracttype]
#[derive(Clone)]
pub struct Stream {
    pub payer: Address,
    pub recipient: Address,
    pub total: i128,          // principal locked (USDC stroops)
    pub vault_shares: i128,   // shares held in YieldVault for this stream
    pub start: u64,
    pub end: u64,
    pub claimed: i128,        // principal claimed so far
    pub daily_cap: i128,      // 0 = uncapped (human); >0 caps agent-key claims/day
    pub agent_key: Option<Address>,
    pub agent_key_expiry: u64,
    pub cap_day: u64,         // UTC day index of cap accounting
    pub claimed_today: i128,
    pub status: StreamStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DvpStatus {
    Locked,
    Settled,
    Refunded,
}

#[contracttype]
#[derive(Clone)]
pub struct DvpEscrow {
    pub payer: Address,
    pub recipient: Address,
    pub amount: i128,
    pub vault_shares: i128,
    pub deliverable_token: Option<Address>, // tokenized invoice/deliverable
    pub deliverable_amount: i128,
    pub proof_hash: BytesN<32>, // SHA-256 commitment (zero = token mode only)
    pub deadline: u64,
    pub status: DvpStatus,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    Usdc,
    Vault,
    NextStream,
    NextDvp,
    Stream(u64),
    Dvp(u64),
}

#[contract]
pub struct ProgrammableEscrow;

#[contractimpl]
impl ProgrammableEscrow {
    pub fn initialize(env: Env, admin: Address, usdc: Address, vault: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Usdc, &usdc);
        s.set(&DataKey::Vault, &vault);
        s.set(&DataKey::NextStream, &0u64);
        s.set(&DataKey::NextDvp, &0u64);
        Ok(())
    }

    // ================= MODE 1: LINEAR STREAM =================

    /// Lock `total` USDC into the yield vault; it vests linearly start..end.
    pub fn create_stream(
        env: Env,
        payer: Address,
        recipient: Address,
        total: i128,
        start: u64,
        end: u64,
        daily_cap: i128,
        agent_key: Option<Address>,
        agent_key_expiry: u64,
    ) -> Result<u64, Error> {
        if total <= 0 || daily_cap < 0 {
            return Err(Error::InvalidAmount);
        }
        if end <= start {
            return Err(Error::InvalidWindow);
        }
        payer.require_auth();
        let shares = Self::lock_into_vault(&env, &payer, total);
        let id = Self::next_id(&env, &DataKey::NextStream);
        let stream = Stream {
            payer: payer.clone(),
            recipient,
            total,
            vault_shares: shares,
            start,
            end,
            claimed: 0,
            daily_cap,
            agent_key,
            agent_key_expiry,
            cap_day: env.ledger().timestamp() / DAY,
            claimed_today: 0,
            status: StreamStatus::Active,
        };
        env.storage().persistent().set(&DataKey::Stream(id), &stream);
        env.events()
            .publish((symbol_short!("stream"), id), (payer, total));
        Ok(id)
    }

    /// Rotate / revoke the agent session key and its daily cap. Payer only.
    pub fn set_agent_key(
        env: Env,
        id: u64,
        agent_key: Option<Address>,
        daily_cap: i128,
        expiry: u64,
    ) -> Result<(), Error> {
        let mut st = Self::get_stream(env.clone(), id)?;
        st.payer.require_auth();
        st.agent_key = agent_key;
        st.daily_cap = daily_cap;
        st.agent_key_expiry = expiry;
        env.storage().persistent().set(&DataKey::Stream(id), &st);
        Ok(())
    }

    /// Principal vested at `now` (linear, clamped to [0, total]).
    pub fn vested(env: Env, id: u64) -> Result<i128, Error> {
        let st = Self::get_stream(env.clone(), id)?;
        Ok(Self::vested_at(&st, env.ledger().timestamp()))
    }

    /// Claimable now: vested-but-unclaimed principal. Yield on the whole
    /// remaining balance is paid pro-rata on top at claim time.
    pub fn claimable(env: Env, id: u64) -> Result<i128, Error> {
        let st = Self::get_stream(env.clone(), id)?;
        let v = Self::vested_at(&st, env.ledger().timestamp());
        Ok((v - st.claimed).max(0))
    }

    /// Recipient claims accrued funds (principal + its share of vault yield).
    pub fn claim(env: Env, id: u64) -> Result<i128, Error> {
        let st = Self::get_stream(env.clone(), id)?;
        st.recipient.require_auth();
        Self::do_claim(&env, id, false)
    }

    /// Agent session key claims for the agent — daily cap + expiry enforced.
    pub fn claim_by_agent(env: Env, id: u64, agent_key: Address) -> Result<i128, Error> {
        let st = Self::get_stream(env.clone(), id)?;
        if st.agent_key.as_ref() != Some(&agent_key) {
            return Err(Error::Unauthorized);
        }
        agent_key.require_auth();
        if env.ledger().timestamp() > st.agent_key_expiry {
            return Err(Error::SessionKeyExpired);
        }
        Self::do_claim(&env, id, true)
    }

    /// Payer cancels: unvested principal returns; vested stays claimable.
    pub fn cancel_stream(env: Env, id: u64) -> Result<i128, Error> {
        let mut st = Self::get_stream(env.clone(), id)?;
        st.payer.require_auth();
        if st.status != StreamStatus::Active {
            return Err(Error::StreamCancelled);
        }
        let now = env.ledger().timestamp();
        let vested = Self::vested_at(&st, now);
        let unvested = st.total - vested;
        st.status = StreamStatus::Cancelled;
        st.end = now.min(st.end);
        st.total = vested; // freeze vesting at cancellation point
        let refund_shares = Self::shares_for_principal(&env, &st, unvested);
        st.vault_shares -= refund_shares;
        env.storage().persistent().set(&DataKey::Stream(id), &st);
        let paid = Self::redeem(&env, &st.payer, refund_shares);
        env.events()
            .publish((symbol_short!("cancel"), id), paid);
        Ok(paid)
    }

    // ================= MODE 2: ATOMIC DvP =================

    /// Lock funds for a milestone/invoice. Release requires, atomically:
    /// deliverable-token transfer to payer and/or matching SHA-256 proof.
    pub fn create_dvp(
        env: Env,
        payer: Address,
        recipient: Address,
        amount: i128,
        deliverable_token: Option<Address>,
        deliverable_amount: i128,
        proof_hash: BytesN<32>,
        deadline: u64,
    ) -> Result<u64, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if deadline <= env.ledger().timestamp() {
            return Err(Error::InvalidWindow);
        }
        payer.require_auth();
        let shares = Self::lock_into_vault(&env, &payer, amount);
        let id = Self::next_id(&env, &DataKey::NextDvp);
        let dvp = DvpEscrow {
            payer: payer.clone(),
            recipient,
            amount,
            vault_shares: shares,
            deliverable_token,
            deliverable_amount,
            proof_hash,
            deadline,
            status: DvpStatus::Locked,
        };
        env.storage().persistent().set(&DataKey::Dvp(id), &dvp);
        env.events().publish((symbol_short!("dvp"), id), (payer, amount));
        Ok(id)
    }

    /// ATOMIC SETTLE. One transaction, both legs or neither:
    ///  leg 1 — deliverable/invoice token: recipient -> payer
    ///  leg 2 — escrowed USDC (+ vault yield): vault -> recipient
    /// Optional `proof` must hash to the committed proof_hash when set.
    pub fn settle_dvp(env: Env, id: u64, proof: Option<Bytes>) -> Result<i128, Error> {
        let mut dvp = Self::get_dvp(env.clone(), id)?;
        if dvp.status != DvpStatus::Locked {
            return Err(Error::AlreadySettled);
        }
        if env.ledger().timestamp() > dvp.deadline {
            return Err(Error::DeadlinePassed);
        }
        dvp.recipient.require_auth();

        // Proof leg (cryptographic deliverable: signed invoice hash, API proof…)
        let zero = BytesN::from_array(&env, &[0u8; 32]);
        if dvp.proof_hash != zero {
            let p = proof.ok_or(Error::ProofMismatch)?;
            if env.crypto().sha256(&p).to_bytes() != dvp.proof_hash {
                return Err(Error::ProofMismatch);
            }
        }
        // Delivery leg — if this transfer fails, the whole tx reverts and
        // the payment leg below never happens. That is the atomicity.
        if let Some(token_addr) = &dvp.deliverable_token {
            token::Client::new(&env, token_addr).transfer(
                &dvp.recipient,
                &dvp.payer,
                &dvp.deliverable_amount,
            );
        }
        // Payment leg.
        dvp.status = DvpStatus::Settled;
        let shares = dvp.vault_shares;
        dvp.vault_shares = 0;
        env.storage().persistent().set(&DataKey::Dvp(id), &dvp);
        let paid = Self::redeem(&env, &dvp.recipient, shares);
        env.events()
            .publish((symbol_short!("settled"), id), paid);
        Ok(paid)
    }

    /// Payer reclaims after deadline if never settled (principal + yield).
    pub fn refund_dvp(env: Env, id: u64) -> Result<i128, Error> {
        let mut dvp = Self::get_dvp(env.clone(), id)?;
        dvp.payer.require_auth();
        if dvp.status != DvpStatus::Locked {
            return Err(Error::AlreadySettled);
        }
        if env.ledger().timestamp() <= dvp.deadline {
            return Err(Error::DeadlineNotReached);
        }
        dvp.status = DvpStatus::Refunded;
        let shares = dvp.vault_shares;
        dvp.vault_shares = 0;
        env.storage().persistent().set(&DataKey::Dvp(id), &dvp);
        Ok(Self::redeem(&env, &dvp.payer, shares))
    }

    // ---- views ----
    pub fn get_stream(env: Env, id: u64) -> Result<Stream, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Stream(id))
            .ok_or(Error::NotFound)
    }
    pub fn get_dvp(env: Env, id: u64) -> Result<DvpEscrow, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Dvp(id))
            .ok_or(Error::NotFound)
    }

    // ---- internals ----
    fn vested_at(st: &Stream, now: u64) -> i128 {
        if now <= st.start {
            0
        } else if now >= st.end {
            st.total
        } else {
            st.total * (now - st.start) as i128 / (st.end - st.start) as i128
        }
    }

    fn do_claim(env: &Env, id: u64, by_agent: bool) -> Result<i128, Error> {
        let mut st = Self::get_stream(env.clone(), id)?;
        let now = env.ledger().timestamp();
        let due = Self::vested_at(&st, now) - st.claimed;
        if due <= 0 {
            return Err(Error::NothingToClaim);
        }
        let mut amount = due;
        if by_agent && st.daily_cap > 0 {
            let today = now / DAY;
            if st.cap_day != today {
                st.cap_day = today;
                st.claimed_today = 0;
            }
            let remaining = st.daily_cap - st.claimed_today;
            if remaining <= 0 {
                return Err(Error::DailyCapExceeded);
            }
            amount = amount.min(remaining); // partial claim up to cap, never over
            st.claimed_today += amount;
        }
        let shares = Self::shares_for_principal(env, &st, amount);
        st.claimed += amount;
        st.vault_shares -= shares;
        if st.claimed >= st.total {
            st.status = StreamStatus::Completed;
        }
        env.storage().persistent().set(&DataKey::Stream(id), &st);
        // Redeeming appreciated shares pays principal + accrued yield.
        let paid = Self::redeem(env, &st.recipient, shares);
        env.events()
            .publish((symbol_short!("claim"), id), (amount, paid));
        Ok(paid)
    }

    /// Shares representing `principal` of this stream's remaining balance.
    fn shares_for_principal(_env: &Env, st: &Stream, principal: i128) -> i128 {
        let remaining_principal = (st.total - st.claimed).max(1);
        if principal >= remaining_principal {
            st.vault_shares
        } else {
            st.vault_shares * principal / remaining_principal
        }
    }

    /// payer -> escrow -> vault. Returns vault shares minted to escrow.
    fn lock_into_vault(env: &Env, payer: &Address, amount: i128) -> i128 {
        let me = env.current_contract_address();
        Self::usdc(env).transfer(payer, &me, &amount);
        // Authorize the vault to pull from this contract in the sub-call.
        env.authorize_as_current_contract(soroban_sdk::vec![
            env,
            soroban_sdk::auth::InvokerContractAuthEntry::Contract(
                soroban_sdk::auth::SubContractInvocation {
                    context: soroban_sdk::auth::ContractContext {
                        contract: Self::usdc_addr(env),
                        fn_name: symbol_short!("transfer"),
                        args: (me.clone(), Self::vault_addr(env), amount).into_val(env),
                    },
                    sub_invocations: soroban_sdk::vec![env],
                },
            ),
        ]);
        Self::vault(env).deposit(&me, &amount)
    }

    fn redeem(env: &Env, to: &Address, shares: i128) -> i128 {
        if shares <= 0 {
            return 0;
        }
        // Vault transfers its own balance to `to`; escrow (share owner) is the
        // direct invoker, so its authorization is implicit in the call tree.
        let me = env.current_contract_address();
        Self::vault(env).withdraw(&me, to, &shares)
    }

    fn next_id(env: &Env, key: &DataKey) -> u64 {
        let id: u64 = env.storage().instance().get(key).unwrap_or(0);
        env.storage().instance().set(key, &(id + 1));
        id
    }
    fn usdc_addr(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Usdc).unwrap()
    }
    fn vault_addr(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Vault).unwrap()
    }
    fn usdc(env: &Env) -> token::Client {
        token::Client::new(env, &Self::usdc_addr(env))
    }
    fn vault(env: &Env) -> VaultClient {
        VaultClient::new(env, &Self::vault_addr(env))
    }
}

// Minimal client interface for the YieldVault (avoids a crate dependency cycle).
#[soroban_sdk::contractclient(name = "VaultClient")]
pub trait VaultInterface {
    fn deposit(env: Env, from: Address, amount: i128) -> i128;
    fn withdraw(env: Env, owner: Address, to: Address, shares: i128) -> i128;
    fn convert_to_assets(env: Env, shares: i128) -> i128;
    fn share_price(env: Env) -> i128;
}

use soroban_sdk::IntoVal;

#[cfg(test)]
mod test;
