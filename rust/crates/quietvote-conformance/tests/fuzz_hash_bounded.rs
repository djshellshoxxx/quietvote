//! Seeded fuzz target 4: bounded digest read at the size limit.
//!
//! `hash_bounded` is private, so it is driven through the public `verify` with
//! `max_file_bytes = limit` and files of size limit-1, limit and limit+1 (plus random sizes).
//! Oracle: `sha2` digest of the bytes written. Expected outcome: size > limit gives
//! `Oversized { size, limit }` with the true size; otherwise `Pass` or `Mismatch`.
//! The limit set includes the 8192-byte read-buffer boundary. Overrides: QV_FUZZ_CASES, QV_FUZZ_SEED.
#![cfg(unix)]

mod common;

use common::{cases_or, fail, seed_or, Rng, Scratch, Summary};
use quietvote_conformance::{parse_manifest, verify, Outcome, VerifyOptions};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;

const TARGET: &str = "hash-bounded";
const SEED: u64 = 0x5156_0004_0000_0004;
// File I/O per case: fewer cases than the 20000 pure-CPU targets.
const CASES: usize = 5_000;

fn digest(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// Limits around the interesting boundaries, plus random small limits.
fn pick_limit(rng: &mut Rng) -> u64 {
    const EDGES: &[u64] = &[0, 1, 2, 255, 8191, 8192, 8193, 16383, 16384, 16385];
    if rng.chance(40) {
        *rng.pick(EDGES)
    } else {
        rng.below(20_001) as u64
    }
}

fn run_in(dir: &Path, seed: u64, cases: usize) -> Summary {
    let mut rng = Rng::new(seed);
    let file = dir.join("f.bin");
    let (mut accepted, mut rejected) = (0, 0);
    for case in 0..cases {
        let limit = pick_limit(&mut rng);
        let size = match rng.below(3) {
            0 => limit.saturating_sub(1),
            1 => limit,
            _ => limit + 1,
        };
        let contents: Vec<u8> = (0..size).map(|_| rng.byte()).collect();
        fs::write(&file, &contents).expect("write fixture");
        let true_digest = digest(&contents);
        let claim = if rng.chance(50) {
            true_digest.clone()
        } else {
            digest(b"not the file")
        };
        let manifest = parse_manifest(
            &serde_json::to_vec(&json!({"files": [{"path": "f.bin", "sha256": claim}]}))
                .expect("serialize"),
        )
        .unwrap_or_else(|e| {
            fail(
                TARGET,
                seed,
                case,
                &format!("fixture manifest rejected: {e}"),
            )
        });

        let opts = VerifyOptions {
            max_file_bytes: limit,
        };
        let reports = verify(dir, &manifest, &opts);
        let want = if size > limit {
            Outcome::Oversized { size, limit }
        } else if claim == true_digest {
            Outcome::Pass
        } else {
            Outcome::Mismatch {
                expected: claim.clone(),
                actual: true_digest.clone(),
            }
        };
        let got = reports.first().map(|r| r.outcome.clone());
        if reports.len() != 1 || got.as_ref() != Some(&want) {
            fail(
                TARGET,
                seed,
                case,
                &format!("limit={limit} size={size}: got {got:?} want {want:?}"),
            );
        }
        if matches!(want, Outcome::Pass) {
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

/// Runs `cases` seeded cases and returns the summary. Panics on the first disagreement.
pub fn run(name: &str, seed: u64, cases: usize) -> Summary {
    let scratch = Scratch::new(name);
    run_in(&scratch.0, seed, cases)
}

#[test]
fn fuzz_hash_bounded_limit_edges() {
    let summary = run("edges", seed_or(SEED), cases_or(CASES));
    println!("{}", summary.line());
}

#[test]
fn same_seed_gives_equal_summary() {
    let a = run("det-a", SEED, 500);
    let b = run("det-b", SEED, 500);
    assert_eq!(a, b, "two runs with one seed must give equal summaries");
    assert_eq!(a.line(), b.line());
    assert!(
        a.accepted > 0 && a.rejected > 0,
        "generator must hit both outcomes"
    );
}
