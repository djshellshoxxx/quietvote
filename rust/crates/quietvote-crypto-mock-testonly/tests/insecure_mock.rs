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

#[test]
fn mock_hash_is_sha256_known_answer() {
    // FIPS 180-2 Appendix B.1 test vector for "abc". The mock is sha2-backed; it is still
    // labelled insecure because keyed use and tag construction are test-only.
    let expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    let got: String = InsecureTestOnlyMockHash
        .hash(b"abc")
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    assert_eq!(got, expected);
}
