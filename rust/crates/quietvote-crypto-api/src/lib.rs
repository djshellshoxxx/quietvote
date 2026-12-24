//! Trait definitions only. This crate contains NO cryptographic providers.
//!
//! Not a secure implementation. Implementing these traits with a real primitive is
//! a separate, reviewed step; using these traits does not make a system secure.

#![deny(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing
)]
#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::indexing_slicing
    )
)]

use std::fmt;

/// Typed failure for cryptographic operations.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CryptoError {
    /// Input could not be decoded into the expected form.
    Malformed,
    /// Input was well-formed but did not verify.
    Invalid,
    /// The requested operation is not provided by this implementation.
    Unsupported,
}

impl fmt::Display for CryptoError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed => f.write_str("malformed input"),
            Self::Invalid => f.write_str("verification failed"),
            Self::Unsupported => f.write_str("operation not supported"),
        }
    }
}

impl std::error::Error for CryptoError {}

/// A hash function with a fixed, declared output length.
pub trait HashFunction {
    /// Output length in bytes. `hash` must always return exactly this many bytes.
    fn output_len(&self) -> usize;

    /// Hash `data`.
    fn hash(&self, data: &[u8]) -> Vec<u8>;
}

/// A signature scheme, verification side only.
pub trait SignatureScheme {
    type VerifyingKey;
    type Signature;

    /// Returns `Ok(())` only for a valid signature over `message` under `key`.
    fn verify(
        &self,
        key: &Self::VerifyingKey,
        message: &[u8],
        signature: &Self::Signature,
    ) -> Result<(), CryptoError>;
}
