//! Pure-hash ballot, receipt and manifest digest helpers (QV-16 s5.4, s5.6, s5.8, s5.11, s5.12).
//!
//! **No cryptographic protocol is implemented here**: no ristretto255 encryption,
//! no Ed25519 signing or key validation, and no zero-knowledge proof generation
//! or verification. Full encrypted ballot construction and verification remain
//! unsupported (`ERR_UNSUPPORTED_OP`).

use crate::encoding::{hex_encode, u64_be};
use crate::framed::{self, Kind};
use crate::qvjson::{self, Value};
use crate::CoreError;

fn h256_array(label: &str, fields: &[&[u8]]) -> Result<[u8; 32], CoreError> {
    let out = framed::tagged_hash(label, Kind::H256, fields)?;
    out.digest
        .try_into()
        .map_err(|_| CoreError::Schema("unexpected H256 digest length"))
}

fn h512_array(label: &str, fields: &[&[u8]]) -> Result<[u8; 64], CoreError> {
    let out = framed::tagged_hash(label, Kind::H512, fields)?;
    out.digest
        .try_into()
        .map_err(|_| CoreError::Schema("unexpected H512 digest length"))
}

/// QV-16 s5.11: `voter_nonce_key = H256("voter-nonce-key"; ed25519_seed_32)`.
pub fn voter_nonce_key(seed: &[u8; 32]) -> Result<[u8; 32], CoreError> {
    h256_array("voter-nonce-key", &[seed])
}

/// QV-16 s5.11: `xi = H512("ballot-seed"; ctx, voter_nonce_key, rho, u64_be(attempt), selvec_digest)`.
pub fn derive_xi(
    ctx: &[u8; 32],
    voter_nonce_key: &[u8; 32],
    rho: &[u8; 32],
    attempt: u64,
    selvec_digest: &[u8; 32],
) -> Result<[u8; 64], CoreError> {
    let attempt_be = u64_be(attempt);
    h512_array(
        "ballot-seed",
        &[ctx, voter_nonce_key, rho, &attempt_be, selvec_digest],
    )
}

/// QV-16 s5.4 / s5.9.1: `H256("selvec"; ctx, bit_0, bit_1, ...)` where each bit is a separate 1-byte field `0x00`/`0x01`.
pub fn selvec_digest(ctx: &[u8; 32], bits: &[bool]) -> Result<[u8; 32], CoreError> {
    const ZERO: &[u8] = &[0u8];
    const ONE: &[u8] = &[1u8];
    let mut fields: Vec<&[u8]> = Vec::with_capacity(bits.len().saturating_add(1));
    fields.push(ctx);
    for &bit in bits {
        fields.push(if bit { ONE } else { ZERO });
    }
    h256_array("selvec", &fields)
}

/// QV-16 s5.4 / s5.8: Phase-1 roll binder `H256("binder-roll"; ctx, voter_pk)`.
///
/// Does **not** validate that `voter_pk` is a canonical full-order Ed25519 key.
pub fn binder_roll(ctx: &[u8; 32], voter_pk: &[u8; 32]) -> Result<[u8; 32], CoreError> {
    h256_array("binder-roll", &[ctx, voter_pk])
}

/// QV-16 s5.4 / s5.12: ballot tracking code `H256("ballot-code"; ctx, JCS(ballot_body))`.
pub fn ballot_code(ctx: &[u8; 32], body: &Value) -> Result<[u8; 32], CoreError> {
    let jcs = qvjson::canonicalize(body)?;
    h256_array("ballot-code", &[ctx, jcs.as_bytes()])
}

/// QV-16 s5.4 / s5.12: digest signed when casting a ballot `H256("sig-cast"; ctx, ballot_code)`.
pub fn sig_cast_msg(ctx: &[u8; 32], ballot_code: &[u8; 32]) -> Result<[u8; 32], CoreError> {
    h256_array("sig-cast", &[ctx, ballot_code])
}

/// QV-16 s5.4 / s5.12: digest signed when spoiling a ballot `H256("sig-spoil"; ctx, ballot_code, reveal_digest)`.
pub fn sig_spoil_msg(
    ctx: &[u8; 32],
    ballot_code: &[u8; 32],
    reveal_digest: &[u8; 32],
) -> Result<[u8; 32], CoreError> {
    h256_array("sig-spoil", &[ctx, ballot_code, reveal_digest])
}

/// QV-16 s5.4 / s5.13: spoil reveal commitment `H256("reveal"; ctx, JCS(reveal))`.
pub fn reveal_digest(ctx: &[u8; 32], reveal: &Value) -> Result<[u8; 32], CoreError> {
    let jcs = qvjson::canonicalize(reveal)?;
    h256_array("reveal", &[ctx, jcs.as_bytes()])
}

/// QV-16 s5.4 / s5.5: signed record digest `H256("sig-record"; scope_hash, record_type, JCS(record_body))`.
///
/// `record_type` must be a non-empty ASCII string.
pub fn sig_record_msg(
    scope_hash: &[u8; 32],
    record_type: &str,
    body: &Value,
) -> Result<[u8; 32], CoreError> {
    if record_type.is_empty() || !record_type.is_ascii() {
        return Err(CoreError::Schema("record_type must be non-empty ASCII"));
    }
    let jcs = qvjson::canonicalize(body)?;
    h256_array(
        "sig-record",
        &[scope_hash, record_type.as_bytes(), jcs.as_bytes()],
    )
}

/// Short display prefix of the election context: the first 8 bytes of `ctx` as 16 lower-case hex characters.
pub fn ctx_prefix(ctx: &[u8; 32]) -> String {
    let [b0, b1, b2, b3, b4, b5, b6, b7, ..] = *ctx;
    hex_encode(&[b0, b1, b2, b3, b4, b5, b6, b7])
}

/// Canonicalizes a manifest body and computes `H256("manifest"; JCS(manifest))`.
///
/// **WARNING — keys and schema are NOT validated:** this helper does NOT verify
/// Ed25519 signing keys (trustees, coordinator, log, witnesses), manifest schema
/// or semantic rules, or signatures. It must NOT be used as `manifest.validate_hash`.
pub fn manifest_hash_unvalidated_keys(manifest: &Value) -> Result<(Vec<u8>, [u8; 32]), CoreError> {
    let jcs = qvjson::canonicalize(manifest)?.into_bytes();
    let digest = h256_array("manifest", &[&jcs])?;
    Ok((jcs, digest))
}
