//! Seeded fuzz target 1: `parse_manifest` on structured-random and byte-random input.
//!
//! Oracle: an independent accept/reject rule (`reference_path_rejects`,
//! `reference_digest_ok`, duplicate check on the ASCII-lowercase path). Any disagreement,
//! panic, or accepted entry that breaks the rules fails the test with the seed and case index.
//! Run with `--nocapture` to see the summary line. Overrides: QV_FUZZ_CASES, QV_FUZZ_SEED.

mod common;

use common::{
    cases_or, fail, random_path, reference_digest_ok, reference_path_rejects, seed_or, Rng, Summary,
};
use quietvote_conformance::parse_manifest;
use serde_json::{json, Map, Value};
use std::collections::HashSet;

const TARGET: &str = "manifest-parse";
const SEED: u64 = 0x5156_0001_0000_0001;
const CASES: usize = 20_000;

const BASE: &[u8] = br#"{"files":[{"path":"a/b.txt","sha256":"0000000000000000000000000000000000000000000000000000000000000000"}]}"#;
const JSONISH: &[u8] = b"{}[]\":,0123456789 .-_/\\ntrufalsepathsha256files\x00\xff\n\t";

fn show(bytes: &[u8]) -> String {
    let s = String::from_utf8_lossy(bytes);
    let cut: String = s.chars().take(300).collect();
    format!("{cut:?} (len {})", bytes.len())
}

fn random_sha(rng: &mut Rng) -> String {
    const HEX: &[u8] = b"0123456789abcdef";
    let valid: String = (0..64).map(|_| *rng.pick(HEX) as char).collect();
    match rng.below(10) {
        0 => valid.to_ascii_uppercase(),
        1 => valid[..63].to_owned(),
        2 => format!("{valid}0"),
        3 => {
            let mut s = valid.clone();
            s.replace_range(..1, "g");
            s
        }
        4 => format!("sha256:{}", &valid[..57]),
        _ => valid,
    }
}

fn random_entry(rng: &mut Rng) -> Value {
    if rng.chance(3) {
        return json!(rng.below(100));
    }
    let mut obj = Map::new();
    if rng.chance(90) {
        obj.insert("path".into(), json!(random_path(rng)));
    } else if rng.chance(50) {
        obj.insert("path".into(), json!(rng.below(9)));
    }
    if rng.chance(90) {
        obj.insert("sha256".into(), json!(random_sha(rng)));
    } else if rng.chance(50) {
        obj.insert("sha256".into(), json!(false));
    }
    if rng.chance(20) {
        obj.insert("note".into(), json!("extra field is ignored"));
    }
    Value::Object(obj)
}

/// Entry as the oracle reads it: `(path, sha)` when both are strings.
fn entry_fields(v: &Value) -> Option<(String, String)> {
    let o = v.as_object()?;
    let p = o.get("path")?.as_str()?;
    let s = o.get("sha256")?.as_str()?;
    Some((p.to_owned(), s.to_owned()))
}

/// Builds a document and the oracle's verdict: `Some(entries)` if it must be accepted.
fn random_document(rng: &mut Rng) -> (Value, Option<Vec<(String, String)>>) {
    match rng.below(100) {
        0..=2 => (rule_top_level_non_object(rng), None),
        3..=7 => {
            let mut o = Map::new();
            o.insert("entries".into(), json!([]));
            (Value::Object(o), None)
        }
        8..=11 => {
            let mut o = Map::new();
            o.insert(
                "files".into(),
                rng.pick(&[json!({}), json!("x"), json!(1)]).clone(),
            );
            (Value::Object(o), None)
        }
        _ => {
            let n = rng.below(7);
            let items: Vec<Value> = (0..n).map(|_| random_entry(rng)).collect();
            let mut expect = Some(Vec::new());
            let mut seen = HashSet::new();
            for item in &items {
                let ok = match entry_fields(item) {
                    Some((p, s)) => {
                        let fine = !reference_path_rejects(&p)
                            && reference_digest_ok(&s)
                            && seen.insert(p.to_ascii_lowercase());
                        if fine {
                            if let Some(list) = expect.as_mut() {
                                list.push((p, s));
                            }
                        }
                        fine
                    }
                    None => false,
                };
                if !ok {
                    expect = None;
                }
            }
            let mut o = Map::new();
            o.insert("files".into(), Value::Array(items));
            if rng.chance(20) {
                o.insert("version".into(), json!(1));
            }
            (Value::Object(o), expect)
        }
    }
}

fn rule_top_level_non_object(rng: &mut Rng) -> Value {
    rng.pick(&[
        json!([]),
        json!(null),
        json!(3),
        json!("files"),
        json!([{"path": "a", "sha256": "0"}]),
    ])
    .clone()
}

fn structured_case(rng: &mut Rng, seed: u64, case: usize) -> bool {
    let (doc, expect) = random_document(rng);
    let bytes = if rng.chance(50) {
        serde_json::to_vec(&doc)
    } else {
        serde_json::to_vec_pretty(&doc)
    }
    .expect("serialize Value");
    let got = parse_manifest(&bytes);
    match (&got, &expect) {
        (Ok(m), Some(list)) => {
            let actual: Vec<(String, String)> = m
                .entries()
                .iter()
                .map(|e| (e.path.clone(), e.sha256.clone()))
                .collect();
            if &actual != list {
                fail(
                    TARGET,
                    seed,
                    case,
                    &format!(
                        "entries differ: got {actual:?} want {list:?} input {}",
                        show(&bytes)
                    ),
                );
            }
        }
        (Ok(_), None) => fail(
            TARGET,
            seed,
            case,
            &format!("accepted input the oracle rejects: {}", show(&bytes)),
        ),
        (Err(e), Some(_)) => fail(
            TARGET,
            seed,
            case,
            &format!("rejected valid input: {e}; input {}", show(&bytes)),
        ),
        (Err(e), None) => {
            assert!(!e.to_string().is_empty(), "empty error text");
        }
    }
    got.is_ok()
}

fn byte_case(rng: &mut Rng, seed: u64, case: usize) -> bool {
    let bytes: Vec<u8> = if rng.chance(40) {
        (0..rng.below(257)).map(|_| *rng.pick(JSONISH)).collect()
    } else {
        let mut b = BASE.to_vec();
        for _ in 0..1 + rng.below(4) {
            if b.is_empty() {
                b.push(rng.byte());
                continue;
            }
            let i = rng.below(b.len());
            match rng.below(4) {
                0 => b[i] = rng.byte(),
                1 => b.insert(i, rng.byte()),
                2 => {
                    b.remove(i);
                }
                _ => b.truncate(i),
            }
        }
        b
    };
    let first = parse_manifest(&bytes);
    let second = parse_manifest(&bytes);
    if first != second {
        fail(
            TARGET,
            seed,
            case,
            &format!("non-deterministic result for {}", show(&bytes)),
        );
    }
    match &first {
        Ok(m) => {
            let mut seen = HashSet::new();
            for e in m.entries() {
                if reference_path_rejects(&e.path)
                    || !reference_digest_ok(&e.sha256)
                    || !seen.insert(e.path.to_ascii_lowercase())
                {
                    fail(
                        TARGET,
                        seed,
                        case,
                        &format!(
                            "accepted entry {e:?} violates the oracle; input {}",
                            show(&bytes)
                        ),
                    );
                }
            }
        }
        Err(e) => assert!(!e.to_string().is_empty(), "empty error text"),
    }
    first.is_ok()
}

/// Nested arrays as the single entry of "files" must be rejected, never crash. The entry is an
/// array, not an object, so the oracle rejects at any depth; depths past serde_json's recursion
/// limit (128) also exercise that guard.
fn deep_case(rng: &mut Rng, seed: u64, case: usize) -> bool {
    // `depth + 1` levels, so the single entry is always an array (never an empty `files`).
    let levels = 1 + rng.below(400);
    let bytes = format!(
        "{{\"files\":[{}{}]}}",
        "[".repeat(levels),
        "]".repeat(levels)
    )
    .into_bytes();
    if parse_manifest(&bytes).is_ok() {
        fail(
            TARGET,
            seed,
            case,
            &format!("accepted nested input {}", show(&bytes)),
        );
    }
    false
}

/// Runs `cases` seeded cases and returns the summary. Panics on the first failure.
pub fn run(seed: u64, cases: usize) -> Summary {
    let mut rng = Rng::new(seed);
    let (mut accepted, mut rejected) = (0, 0);
    for case in 0..cases {
        let ok = match rng.below(10) {
            0..=5 => structured_case(&mut rng, seed, case),
            6..=8 => byte_case(&mut rng, seed, case),
            _ => deep_case(&mut rng, seed, case),
        };
        if ok {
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
fn fuzz_manifest_parse() {
    let summary = run(seed_or(SEED), cases_or(CASES));
    println!("{}", summary.line());
}

#[test]
fn same_seed_gives_equal_summary() {
    let a = run(SEED, 2_000);
    let b = run(SEED, 2_000);
    assert_eq!(a, b, "two runs with one seed must give equal summaries");
    assert_eq!(a.line(), b.line());
    assert_eq!(a.cases, 2_000);
    assert_eq!(a.accepted + a.rejected, a.cases);
}
