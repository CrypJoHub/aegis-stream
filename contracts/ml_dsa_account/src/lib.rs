#![no_std]
//! Aegis Quantum Mode sample: Soroban contract account whose ONLY
//! authorization is an ML-DSA-65 (FIPS 204) signature, verified in
//! __check_auth via the Protocol 30 CAP-87 host function.
//! No Ed25519 signer, no admin, no upgrade entrypoint: there is no
//! classical bypass. The transaction source/fee payer still signs the
//! envelope with Ed25519 (protocol limitation) but cannot authorize
//! actions for this account.
//! Sample only: no key rotation/recovery/policy yet (see AUDIT).
use soroban_sdk::auth::{Context, CustomAccountInterface};
use soroban_sdk::crypto::Hash;
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Bytes, BytesN, Env, Vec};

pub const PUBLIC_KEY_LEN: usize = 1952;
pub const SIGNATURE_LEN: usize = 3309;

#[contracttype]
pub enum DataKey { Owner }

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error { NotInitialized = 1 }

#[contract]
pub struct MlDsaAccount;

#[contractimpl]
impl MlDsaAccount {
    pub fn __constructor(env: Env, owner: BytesN<PUBLIC_KEY_LEN>) {
        env.storage().instance().set(&DataKey::Owner, &owner);
    }
    pub fn owner(env: Env) -> BytesN<PUBLIC_KEY_LEN> {
        env.storage().instance().get(&DataKey::Owner).unwrap()
    }
}

#[contractimpl]
impl CustomAccountInterface for MlDsaAccount {
    type Signature = BytesN<SIGNATURE_LEN>;
    type Error = Error;
    fn __check_auth(env: Env, signature_payload: Hash<32>, signature: BytesN<SIGNATURE_LEN>, _auth_contexts: Vec<Context>) -> Result<(), Error> {
        let owner: BytesN<PUBLIC_KEY_LEN> = env.storage().instance().get(&DataKey::Owner).ok_or(Error::NotInitialized)?;
        // Empty FIPS 204 context; payload binds network, nonce, expiry, invocation tree.
        env.crypto().ml_dsa_65_verify(&owner, &Bytes::from_array(&env, &signature_payload.to_array()), &signature, &Bytes::new(&env));
        Ok(())
    }
}
