//! Seeded fuzz target 2: manifest relative-path validator, differential against a reference.
//!
//! The validator is private; it is driven through `parse_manifest` with one entry per manifest,
//! so the digest is always valid and the only possible rejection is `UnsafePath`.
//! Oracle: `reference_path_rejects` (rejects iff any rule is hit). A fixed corner table runs
//! first; then seeded random paths. Overrides: QV_FUZZ_CASES, QV_FUZZ_SEED.

mod common;

use common::{cases_or, fail, random_path, reference_path_rejects, seed_or, Rng, Summary};
use quietvote_conformance::{parse_manifest, ManifestError};
use serde_json::json;

const TARGET: &str = "path-validator";
const SEED: u64 = 0x5156_0002_0000_0002;
const CASES: usize = 20_000;
const SHA: &str = "0000000000000000000000000000000000000000000000000000000000000000";

fn manifest_with_path(p: &str) -> Vec<u8> {
    serde_json::to_vec(&json!({"files": [{"path": p, "sha256": SHA}]})).expect("serialize")
}

/// Checks one path against the oracle and the real parser. Returns true when accepted.
fn check(p: &str, seed: u64, case: usize) -> bool {
    let want_reject = reference_path_rejects(p);
    match parse_manifest(&manifest_with_path(p)) {
        Ok(m) => {
            if want_reject {
                fail(
                    TARGET,
                    seed,
                    case,
                    &format!("accepted {p:?} which the oracle rejects"),
                );
            }
            let e = &m.entries()[0];
            if e.path != p || e.sha256 != SHA {
                fail(
                    TARGET,
                    seed,
                    case,
                    &format!("accepted entry altered: {e:?} for {p:?}"),
                );
            }
            true
        }
        Err(err) => {
            if !want_reject {
                fail(TARGET, seed, case, &format!("rejected valid {p:?}: {err}"));
            }
            match err {
                ManifestError::UnsafePath(q) if q == p => false,
                other => fail(
                    TARGET,
                    seed,
                    case,
                    &format!("wrong error class for {p:?}: {other:?}"),
                ),
            }
        }
    }
}

/// Fixed cases from rust/README.md and the Windows/Unicode rules. Must all hold.
fn corner_table() {
    let rejected: Vec<String> = vec![
        "".into(),
        "/a".into(),
        "a/".into(),
        "a//b".into(),
        "./a".into(),
        "a/../b".into(),
        "..".into(),
        "a\\b".into(),
        "C:/x".into(),
        "C:\\x".into(),
        "a b".into(),
        "a\u{0}b".into(),
        "a\nb".into(),
        "\u{e9}".into(),   // NFC e-acute
        "e\u{301}".into(), // NFD e-acute
        "%2e%2e/x".into(),
        "CON".into(),
        "cOn.x".into(),
        "nul.tar.gz".into(),
        "a/COM9.log".into(),
        "LPT1".into(),
        "x/lpt5.".into(),
        "a".repeat(256),
        format!("{}/b", "a".repeat(256)),
        vec!["a".repeat(255); 5].join("/"), // 1279 bytes, every component legal
    ];
    for p in &rejected {
        assert!(!check(p, SEED, 0), "corner {p:?} must be rejected");
    }
    let accepted: Vec<String> = vec![
        "a".into(),
        "a/b.c-d_e".into(),
        "-leading".into(),
        "COM10".into(),
        "lpt10.txt".into(),
        "CONSOLE".into(),
        [
            "a".repeat(255),
            "a".repeat(255),
            "a".repeat(255),
            "a".repeat(253),
        ]
        .join("/"), // 1021 bytes
    ];
    for p in &accepted {
        assert!(check(p, SEED, 0), "corner {p:?} must be accepted");
    }
    // Exactly 1024 bytes is accepted; one more byte is not.
    // 255*3 + 128 + 127 bytes of components plus 4 separators.
    let max = [
        "a".repeat(255),
        "a".repeat(255),
        "a".repeat(255),
        "a".repeat(128),
        "a".repeat(127),
    ]
    .join("/");
    assert_eq!(max.len(), 1024);
    assert!(check(&max, SEED, 0));
    assert!(!check(&format!("{max}a"), SEED, 0));
}

/// Runs `cases` seeded cases and returns the summary. Panics on the first disagreement.
pub fn run(seed: u64, cases: usize) -> Summary {
    corner_table();
    let mut rng = Rng::new(seed);
    let (mut accepted, mut rejected) = (0, 0);
    for case in 0..cases {
        let p = random_path(&mut rng);
        if check(&p, seed, case) {
            accepted += 1;
        } else {
            rejected += 1;
        }
    }
    Summary {
        target: TARGET,
        seed,
        cases,
        accepted,
        rejected,
    }
}

#[test]
fn fuzz_path_validator() {
    let summary = run(seed_or(SEED), cases_or(CASES));
    println!("{}", summary.line());
}

#[test]
fn same_seed_gives_equal_summary() {
    let a = run(SEED, 2_000);
    let b = run(SEED, 2_000);
    assert_eq!(a, b, "two runs with one seed must give equal summaries");
    assert_eq!(a.line(), b.line());
    assert!(
        a.accepted > 0 && a.rejected > 0,
        "generator must hit both outcomes"
    );
}
