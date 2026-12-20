//! Contract tests for the trait definitions. A local stub stands in for a provider;
//! no real provider exists in this workspace.

use quietvote_crypto_api::{CryptoError, HashFunction, SignatureScheme};

struct FixedHash;
impl HashFunction for FixedHash {
    fn output_len(&self) -> usize {
        4
    }
    fn hash(&self, _data: &[u8]) -> Vec<u8> {
        vec![1, 2, 3, 4]
    }
}

struct EmptySigOnly;
impl SignatureScheme for EmptySigOnly {
    type VerifyingKey = ();
    type Signature = Vec<u8>;
    fn verify(&self, _key: &(), _message: &[u8], signature: &Vec<u8>) -> Result<(), CryptoError> {
        if signature.is_empty() {
            Ok(())
        } else {
            Err(CryptoError::Invalid)
        }
    }
}

fn check_hash<H: HashFunction>(h: &H) -> usize {
    h.hash(b"x").len()
}

#[test]
fn hash_output_length_matches_declared_length() {
    assert_eq!(check_hash(&FixedHash), FixedHash.output_len());
}

#[test]
fn verify_accepts_only_valid_signature_and_returns_typed_error() {
    assert_eq!(EmptySigOnly.verify(&(), b"m", &vec![]), Ok(()));
    assert_eq!(
        EmptySigOnly.verify(&(), b"m", &vec![9]),
        Err(CryptoError::Invalid)
    );
}

#[test]
fn crypto_error_display_is_nonempty() {
    for e in [
        CryptoError::Malformed,
        CryptoError::Invalid,
        CryptoError::Unsupported,
    ] {
        assert!(!e.to_string().is_empty());
    }
}
