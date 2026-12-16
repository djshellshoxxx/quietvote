//! Runs only with `--features test-only-mock`. Proves the mock is deterministic
//! and that verification rejects tampering. The mock is NOT cryptographically secure.
#![cfg(feature = "test-only-mock")]

use quietvote_crypto_api::{CryptoError, HashFunction, SignatureScheme};
use quietvote_crypto_mock_testonly::insecure_test_only::{
    test_only_sign, InsecureTestOnlyMockHash, InsecureTestOnlyMockScheme,
};

#[test]
fn mock_hash_is_deterministic_and_fixed_length() {
    let h = InsecureTestOnlyMockHash;
    assert_eq!(h.output_len(), 32);
    assert_eq!(h.hash(b"abc"), h.hash(b"abc"));
    assert_eq!(h.hash(b"abc").len(), 32);
}

#[test]
fn mock_hash_changes_when_input_changes() {
    let h = InsecureTestOnlyMockHash;
    assert_ne!(h.hash(b"abc"), h.hash(b"abd"));
}

#[test]
fn mock_verifier_accepts_its_own_signature() {
    let key = b"key".to_vec();
    let sig = test_only_sign(&key, b"msg");
    assert_eq!(
        InsecureTestOnlyMockScheme.verify(&key, b"msg", &sig),
        Ok(())
    );
}

#[test]
fn mock_verifier_rejects_tampered_message_wrong_key_and_bad_signature() {
    let key = b"key".to_vec();
    let sig = test_only_sign(&key, b"msg");
    assert_eq!(
        InsecureTestOnlyMockScheme.verify(&key, b"msh", &sig),
        Err(CryptoError::Invalid)
    );
    assert_eq!(
        InsecureTestOnlyMockScheme.verify(&b"other".to_vec(), b"msg", &sig),
        Err(CryptoError::Invalid)
    );
    assert_eq!(
        InsecureTestOnlyMockScheme.verify(&key, b"msg", &vec![0u8; 32]),
        Err(CryptoError::Invalid)
    );
}
