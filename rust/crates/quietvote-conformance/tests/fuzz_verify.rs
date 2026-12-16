//! Seeded fuzz target 5: `verify` library entry on small random manifests.
//!
//! The root holds a fixed tree of odd entries: regular files, a directory, a regular file used as
//! an intermediate component, symlinks (file and directory), a 255-byte name, a deep path, and
//! names with dots and digits. Random manifests reference these and nonexistent paths.
//! Every case must return one report per entry, in path order, and must match a reference
//! lstat-walk oracle. Nothing may panic. Overrides: QV_FUZZ_CASES, QV_FUZZ_SEED.
#![cfg(unix)]

mod common;

use common::{cases_or, fail, seed_or, Rng, Scratch, Summary};
use quietvote_conformance::{
    parse_manifest, verify, Outcome, VerifyOptions, DEFAULT_MAX_FILE_BYTES,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

const TARGET: &str = "verify-entry";
const SEED: u64 = 0x5156_0005_0000_0005;
// Each case touches the file system; fewer cases than the pure-CPU targets.
const CASES: usize = 4_000;

fn build_tree(root: &Path) -> Vec<String> {
    fs::create_dir_all(root.join("dir")).expect("mkdir dir");
    fs::create_dir_all(root.join("adir/sub")).expect("mkdir adir");
    fs::create_dir_all(root.join("deep/a/b/c/d/e/f/g/h/i/j")).expect("mkdir deep");
    fs::write(root.join("ok.bin"), b"hello\n").expect("write ok.bin");
    fs::write(root.join("big.bin"), vec![b'x'; 5000]).expect("write big.bin");
    fs::write(root.join("dir/inner.txt"), b"inner").expect("write inner");
    fs::write(root.join("plain.txt"), b"plain").expect("write plain");
    fs::write(root.join("UPPER.TXT"), b"upper").expect("write upper");
    fs::write(root.join("odd.name-with.dots.v1.2.txt"), b"odd").expect("write odd");
    let long = "a".repeat(255);
    fs::write(root.join(&long), b"long name").expect("write 255-byte name");
    fs::write(root.join("deep/a/b/c/d/e/f/g/h/i/j/k.txt"), b"deep").expect("write deep");
    std::os::unix::fs::symlink("ok.bin", root.join("link")).expect("symlink file");
    std::os::unix::fs::symlink("dir", root.join("dirlink")).expect("symlink dir");

    vec![
        "ok.bin".into(),
        "big.bin".into(),
        "UPPER.TXT".into(),
        "dir/inner.txt".into(),
        "dir".into(),
        "adir".into(),
        "adir/sub".into(),
        "plain.txt/x".into(),
        "link".into(),
        "link/x".into(),
        "dirlink".into(),
        "dirlink/inner.txt".into(),
        "missing.bin".into(),
        "nodir/x.bin".into(),
        "odd.name-with.dots.v1.2.txt".into(),
        long,
        "deep/a/b/c/d/e/f/g/h/i/j/k.txt".into(),
        "deep/a/b".into(),
    ]
}

/// Reference: lstat-walk the path, then read the file, as the spec in rust/README.md describes.
#[derive(Debug, PartialEq, Eq)]
enum Expect {
    Missing,
    IoError,
    Oversized(u64),
    Digest(String),
}

fn reference(root: &Path, rel: &str, limit: u64) -> Expect {
    let parts: Vec<&str> = rel.split('/').collect();
    let mut cur = root.to_path_buf();
    for (i, part) in parts.iter().enumerate() {
        cur.push(part);
        let meta = match fs::symlink_metadata(&cur) {
            Ok(m) => m,
            Err(e) if e.kind() == ErrorKind::NotFound => return Expect::Missing,
            Err(_) => return Expect::IoError,
        };
        if meta.file_type().is_symlink() {
            return Expect::IoError;
        }
        let last = i + 1 == parts.len();
        if (!last && !meta.is_dir()) || (last && !meta.is_file()) {
            return Expect::IoError;
        }
    }
    let bytes = fs::read(&cur).expect("reference read");
    if bytes.len() as u64 > limit {
        return Expect::Oversized(bytes.len() as u64);
    }
    Expect::Digest(hex::encode(Sha256::digest(&bytes)))
}

fn run_in(root: &Path, pool: &[String], seed: u64, cases: usize) -> Summary {
    let mut rng = Rng::new(seed);
    let limits = [0u64, 6, 4999, 5000, 5001, DEFAULT_MAX_FILE_BYTES];
    let (mut accepted, mut rejected) = (0, 0);
    for case in 0..cases {
        let count = 1 + rng.below(5);
        let mut chosen = BTreeSet::new();
        while chosen.len() < count {
            chosen.insert(rng.below(pool.len()));
        }
        let limit = *rng.pick(&limits);
        let claims: Vec<(String, String)> = chosen
            .iter()
            .map(|&i| {
                let claim = if rng.chance(50) {
                    hex::encode(Sha256::digest(b"hello\n"))
                } else {
                    hex::encode(Sha256::digest(rng.next_u64().to_le_bytes()))
                };
                (pool[i].clone(), claim)
            })
            .collect();
        let entries: Vec<_> = claims
            .iter()
            .map(|(p, s)| json!({"path": p, "sha256": s}))
            .collect();
        let bytes = serde_json::to_vec(&json!({ "files": entries })).expect("serialize");
        let manifest = parse_manifest(&bytes)
            .unwrap_or_else(|e| fail(TARGET, seed, case, &format!("manifest rejected: {e}")));

        let reports = verify(
            root,
            &manifest,
            &VerifyOptions {
                max_file_bytes: limit,
            },
        );

        let mut sorted: Vec<&String> = claims.iter().map(|(p, _)| p).collect();
        sorted.sort();
        let got_paths: Vec<&String> = reports.iter().map(|r| &r.path).collect();
        if got_paths != sorted {
            fail(
                TARGET,
                seed,
                case,
                &format!("report paths {got_paths:?} != sorted {sorted:?}"),
            );
        }

        for report in &reports {
            let claim = &claims
                .iter()
                .find(|(p, _)| *p == report.path)
                .expect("report path is in manifest")
                .1;
            let want = reference(root, &report.path, limit);
            let ok = match (&report.outcome, &want) {
                (Outcome::Missing, Expect::Missing) => true,
                (Outcome::IoError(_), Expect::IoError) => true,
                (Outcome::Oversized { size, limit: l }, Expect::Oversized(w)) => {
                    size == w && *l == limit
                }
                (Outcome::Pass, Expect::Digest(d)) => d == claim,
                (Outcome::Mismatch { expected, actual }, Expect::Digest(d)) => {
                    expected == claim && actual == d && d != claim
                }
                _ => false,
            };
            if !ok {
                fail(
                    TARGET,
                    seed,
                    case,
                    &format!(
                        "path {:?} limit {limit}: got {:?}, reference {:?}",
                        report.path, report.outcome, want
                    ),
                );
            }
            if matches!(report.outcome, Outcome::Pass) {
                accepted += 1;
            } else {
                rejected += 1;
            }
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

/// Runs `cases` seeded cases in a fresh tree and returns the summary. Counts are per entry.
pub fn run(name: &str, seed: u64, cases: usize) -> Summary {
    let scratch = Scratch::new(name);
    let pool = build_tree(&scratch.0);
    run_in(&scratch.0, &pool, seed, cases)
}

#[test]
fn fuzz_verify_entry() {
    let summary = run("verify", seed_or(SEED), cases_or(CASES));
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
