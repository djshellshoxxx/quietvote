//! Second guard for the test-only mock. `compile_error!` in src/lib.rs keys on
//! `debug_assertions`, which can be overridden by flags. Cargo's PROFILE variable
//! is set by cargo itself, so this check does not depend on those flags.
//!
//! This is accidental-use protection, not a security boundary: whoever controls the
//! build environment can still build the code. See rust/README.md.
//!
//! Scope (verified): refuses whenever cargo reports PROFILE=release with the feature on. That
//! includes custom profiles that inherit release. Custom profiles that inherit dev (PROFILE=debug),
//! even with optimisation, are NOT refused: keeping the mock out of them is the operator's job.



fn main() {
    println!("cargo:rerun-if-env-changed=PROFILE");
    println!("cargo:rerun-if-changed=build.rs");
    let profile = std::env::var("PROFILE").unwrap_or_default();
    let mock_enabled = std::env::var_os("CARGO_FEATURE_TEST_ONLY_MOCK").is_some();
    if mock_enabled && profile == "release" {
        panic!(
            "quietvote-crypto-mock-testonly: feature `test-only-mock` is test-only and is refused for the release profile"
        );
    }
}
