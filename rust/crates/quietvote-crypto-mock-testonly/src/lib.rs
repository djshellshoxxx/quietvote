//! TEST-ONLY MOCK. Not cryptographically secure. Never use for real data.
//!
//! Everything here is behind the `test-only-mock` feature, which is off by default.
//! Enabling it in a release build is a compile error.

#[cfg(all(feature = "test-only-mock", not(debug_assertions)))]
compile_error!(
    "quietvote-crypto-mock-testonly: feature `test-only-mock` is test-only and must not be enabled in release builds"
);

#[cfg(feature = "test-only-mock")]
pub mod insecure_test_only {
    //! NAMED INSECURE ON PURPOSE. Do not reuse outside tests.

    use quietvote_crypto_api::{CryptoError, HashFunction, SignatureScheme};
    use sha2::{Digest, Sha256};

    /// INSECURE TEST-ONLY. SHA-256 from the pinned `sha2` crate; not a custom primitive.
    /// Use only as a test double for deterministic fixtures.
    #[derive(Debug, Default, Clone, Copy)]
    pub struct InsecureTestOnlyMockHash;

    impl HashFunction for InsecureTestOnlyMockHash {
        fn output_len(&self) -> usize {
            32
        }

        fn hash(&self, data: &[u8]) -> Vec<u8> {
            Sha256::digest(data).to_vec()
        }
    }

    /// INSECURE TEST-ONLY, NOT A SIGNATURE SCHEME. Tag = SHA-256(key || message), a plain
    /// concatenation construction that is length-extendable. Test fixtures only.
    #[derive(Debug, Default, Clone, Copy)]
    pub struct InsecureTestOnlyMockScheme;

    /// Produce the mock tag that `InsecureTestOnlyMockScheme` accepts.
    pub fn test_only_sign(key: &[u8], message: &[u8]) -> Vec<u8> {
        let mut input = Vec::with_capacity(key.len() + message.len());
        input.extend_from_slice(key);
        input.extend_from_slice(message);
        InsecureTestOnlyMockHash.hash(&input)
    }

    impl SignatureScheme for InsecureTestOnlyMockScheme {
        type VerifyingKey = Vec<u8>;
        type Signature = Vec<u8>;

        fn verify(
            &self,
            key: &Vec<u8>,
            message: &[u8],
            signature: &Vec<u8>,
        ) -> Result<(), CryptoError> {
            if *signature == test_only_sign(key, message) {
                Ok(())
            } else {
                Err(CryptoError::Invalid)
            }
        }
    }
}
