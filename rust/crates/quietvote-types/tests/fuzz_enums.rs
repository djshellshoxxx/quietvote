//! Seeded fuzz target 3: `ErrorCode::from_str` and `CheckId::from_str`.
//!
//! Oracle: the documented wire-name tables below, written out by hand (24 ERR_* codes from
//! QV-34 s9.2 and 14 chk.* checks from s9.1). A string is accepted iff it is exactly one of
//! them. Also checked: every variant round-trips through Display and FromStr, `ALL` matches the
//! documented tables, and the error text never carries a raw control character.
//! Overrides: QV_FUZZ_CASES (1..=5_000_000), QV_FUZZ_SEED (u64).

use quietvote_types::{CheckId, ErrorCode};
use std::collections::BTreeSet;
use std::str::FromStr;

const TARGET: &str = "wire-enums";
const SEED: u64 = 0x5156_0003_0000_0003;
const CASES: usize = 20_000;

const DOC_ERR: &[&str] = &[
    "ERR_POINT_ENCODING",
    "ERR_SCALAR_RANGE",
    "ERR_LENGTH",
    "ERR_DOMAIN_UNKNOWN",
    "ERR_SIG_INVALID",
    "ERR_PROOF_INVALID",
    "ERR_PROOF_STATEMENT",
    "ERR_NOT_IN_ROLL",
    "ERR_MERKLE_PROOF",
    "ERR_EQUIVOCATION",
    "ERR_TREE_REGRESS",
    "ERR_SHARE_INVALID",
    "ERR_THRESHOLD",
    "ERR_DUP_INDEX",
    "ERR_TALLY_OVERFLOW",
    "ERR_TALLY_NONINTEGER",
    "ERR_RULES",
    "ERR_MANIFEST_FIELD",
    "ERR_BIDI_CONTROL",
    "ERR_LANG_TAG",
    "ERR_CANON",
    "ERR_ELECTION_BINDING",
    "ERR_SPOILED_AND_CAST",
    "ERR_UNSUPPORTED_VERSION",
];

const DOC_CHECK: &[&str] = &[
    "chk.manifest.hash",
    "chk.manifest.sig",
    "chk.keys.trustees",
    "chk.board.append_only",
    "chk.board.witness",
    "chk.ballots.valid",
    "chk.ballots.latest",
    "chk.tally.aggregate",
    "chk.tally.decrypt",
    "chk.result.rules",
    "chk.benaloh.spoiled",
    "chk.receipts.sample",
    "chk.encoding.canonical",
    "chk.time.window",
];

/// SplitMix64, inline: this crate has no tests/common helper.
struct Rng(u64);

impl Rng {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next_u64() % n as u64) as usize
    }

    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }
}

const FUZZ_ALPHABET: &[char] = &[
    'E',
    'R',
    'C',
    'H',
    'K',
    'a',
    'b',
    'h',
    'k',
    'z',
    'A',
    'Z',
    '0',
    '9',
    '.',
    '_',
    ' ',
    '\n',
    '\t',
    '\0',
    '\u{7f}',
    '\u{e9}',
    '\u{202e}',
    '\u{1f642}',
    '-',
    '/',
];

/// Random string: a mutated wire name, or random characters from `FUZZ_ALPHABET`.
fn random_input(rng: &mut Rng, names: &[&str]) -> String {
    if rng.chance(50) {
        let mut chars: Vec<char> = names[rng.below(names.len())].chars().collect();
        match rng.below(6) {
            0 if !chars.is_empty() => {
                let i = rng.below(chars.len());
                chars[i] = FUZZ_ALPHABET[rng.below(FUZZ_ALPHABET.len())];
            }
            1 if !chars.is_empty() => {
                let i = rng.below(chars.len());
                chars.remove(i);
            }
            2 => chars.push(FUZZ_ALPHABET[rng.below(FUZZ_ALPHABET.len())]),
            3 => {
                let i = rng.below(chars.len() + 1);
                chars.insert(i, FUZZ_ALPHABET[rng.below(FUZZ_ALPHABET.len())]);
            }
            4 => chars = chars.iter().map(|c| c.to_ascii_lowercase()).collect(),
            _ => {
                // Whitespace or NUL around an exact name.
                chars.insert(0, if rng.chance(50) { ' ' } else { '\0' });
            }
        }
        chars.into_iter().collect()
    } else {
        let len = rng.below(25);
        (0..len)
            .map(|_| FUZZ_ALPHABET[rng.below(FUZZ_ALPHABET.len())])
            .collect()
    }
}

/// Stable summary line, same format as the conformance fuzz targets.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Summary {
    pub target: &'static str,
    pub seed: u64,
    pub cases: usize,
    pub accepted: usize,
    pub rejected: usize,
}

impl Summary {
    pub fn line(&self) -> String {
        format!(
            "fuzz {} seed={} cases={} accepted={} rejected={}",
            self.target, self.seed, self.cases, self.accepted, self.rejected
        )
    }
}

fn fail(seed: u64, case: usize, detail: &str) -> ! {
    panic!("fuzz {TARGET} seed={seed} case={case}: {detail}");
}

/// The error text is built with Debug formatting, so no control character may appear in it.
fn check_error_text(seed: u64, case: usize, kind: &str, text: &str) {
    if text.chars().any(char::is_control) {
        fail(
            seed,
            case,
            &format!("{kind} error text has a control char: {text:?}"),
        );
    }
}

/// Runs `cases` seeded cases and returns the summary. Panics on the first disagreement.
pub fn run(seed: u64, cases: usize) -> Summary {
    // Table checks: independent of the random stream.
    assert_eq!(ErrorCode::ALL.len(), DOC_ERR.len(), "ErrorCode::ALL size");
    assert_eq!(CheckId::ALL.len(), DOC_CHECK.len(), "CheckId::ALL size");
    let err_set: BTreeSet<&str> = ErrorCode::ALL.iter().map(|v| v.as_str()).collect();
    let check_set: BTreeSet<&str> = CheckId::ALL.iter().map(|v| v.as_str()).collect();
    assert_eq!(
        err_set,
        DOC_ERR.iter().copied().collect(),
        "ErrorCode table drift"
    );
    assert_eq!(
        check_set,
        DOC_CHECK.iter().copied().collect(),
        "CheckId table drift"
    );
    for v in ErrorCode::ALL {
        assert_eq!(
            ErrorCode::from_str(&v.to_string()),
            Ok(*v),
            "round trip {v:?}"
        );
    }
    for v in CheckId::ALL {
        assert_eq!(
            CheckId::from_str(&v.to_string()),
            Ok(*v),
            "round trip {v:?}"
        );
    }

    let mut rng = Rng(seed);
    let (mut accepted, mut rejected) = (0, 0);
    for case in 0..cases {
        // Both enums, one random string each, plus a random round trip.
        let s = random_input(&mut rng, DOC_ERR);
        match ErrorCode::from_str(&s) {
            Ok(v) => {
                if !DOC_ERR.contains(&s.as_str()) {
                    fail(seed, case, &format!("ErrorCode accepted non-wire {s:?}"));
                }
                if v.as_str() != s {
                    fail(seed, case, &format!("ErrorCode {s:?} parsed to {v:?}"));
                }
                accepted += 1;
            }
            Err(e) => {
                if DOC_ERR.contains(&s.as_str()) {
                    fail(seed, case, &format!("ErrorCode rejected wire name {s:?}"));
                }
                if e.kind() != "ErrorCode" || e.input() != s {
                    fail(
                        seed,
                        case,
                        &format!("ErrorCode error fields wrong for {s:?}: {e:?}"),
                    );
                }
                check_error_text(seed, case, "ErrorCode", &e.to_string());
                rejected += 1;
            }
        }

        let s = random_input(&mut rng, DOC_CHECK);
        match CheckId::from_str(&s) {
            Ok(v) => {
                if !DOC_CHECK.contains(&s.as_str()) {
                    fail(seed, case, &format!("CheckId accepted non-wire {s:?}"));
                }
                if v.as_str() != s {
                    fail(seed, case, &format!("CheckId {s:?} parsed to {v:?}"));
                }
                accepted += 1;
            }
            Err(e) => {
                if DOC_CHECK.contains(&s.as_str()) {
                    fail(seed, case, &format!("CheckId rejected wire name {s:?}"));
                }
                if e.kind() != "CheckId" || e.input() != s {
                    fail(
                        seed,
                        case,
                        &format!("CheckId error fields wrong for {s:?}: {e:?}"),
                    );
                }
                check_error_text(seed, case, "CheckId", &e.to_string());
                rejected += 1;
            }
        }

        let ev = ErrorCode::ALL[rng.below(ErrorCode::ALL.len())];
        if ErrorCode::from_str(&ev.to_string()) != Ok(ev) {
            fail(seed, case, &format!("round trip failed for {ev:?}"));
        }
        let cv = CheckId::ALL[rng.below(CheckId::ALL.len())];
        if CheckId::from_str(&cv.to_string()) != Ok(cv) {
            fail(seed, case, &format!("round trip failed for {cv:?}"));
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

fn seed_or_default() -> u64 {
    match std::env::var("QV_FUZZ_SEED") {
        Ok(v) => v
            .trim()
            .parse()
            .unwrap_or_else(|_| panic!("QV_FUZZ_SEED must be a u64, got {v:?}")),
        Err(_) => SEED,
    }
}

fn cases_or_default() -> usize {
    match std::env::var("QV_FUZZ_CASES") {
        Ok(v) => {
            let n: usize = v
                .trim()
                .parse()
                .unwrap_or_else(|_| panic!("QV_FUZZ_CASES must be a usize, got {v:?}"));
            assert!(
                (1..=5_000_000).contains(&n),
                "QV_FUZZ_CASES out of range 1..=5000000: {n}"
            );
            n
        }
        Err(_) => CASES,
    }
}

#[test]
fn fuzz_wire_enums() {
    let summary = run(seed_or_default(), cases_or_default());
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
