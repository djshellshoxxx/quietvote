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

    /// NOT A HASH FUNCTION. Deterministic FNV-1a lanes for test fixtures only.
    #[derive(Debug, Default, Clone, Copy)]
    pub struct InsecureTestOnlyMockHash;

    impl HashFunction for InsecureTestOnlyMockHash {
        fn output_len(&self) -> usize {
            32
        }

        fn hash(&self, data: &[u8]) -> Vec<u8> {
            let mut out = [0u8; 32];
            for (lane_index, lane) in out.chunks_mut(8).enumerate() {
                let mut h: u64 = 0xcbf2_9ce4_8422_2325 ^ (lane_index as u64);
                for b in data {
                    h ^= u64::from(*b);
                    h = h.wrapping_mul(0x0000_0100_0000_01b3);
                }
                lane.copy_from_slice(&h.to_le_bytes());
            }
            out.to_vec()
        }
    }

    /// NOT A SIGNATURE SCHEME. Tag = mock hash of (key || message), for test fixtures only.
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
