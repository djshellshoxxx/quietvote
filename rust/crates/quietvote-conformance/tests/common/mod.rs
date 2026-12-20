//! Shared helpers for the seeded fuzz targets (`tests/fuzz_*.rs`).
//!
//! Test-only. Deterministic: no clock, no OS randomness, no external RNG crate.
//! Env overrides: `QV_FUZZ_CASES` (usize, 1..=5_000_000) and `QV_FUZZ_SEED` (u64).
//! Each test binary uses a subset of these helpers, hence `allow(dead_code)`.
#![allow(dead_code)]

/// SplitMix64. Small, fast, fully determined by its seed.
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed)
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Value in `0..n`. Panics if `n == 0`. Modulo bias is irrelevant for fuzzing.
    pub fn below(&mut self, n: usize) -> usize {
        assert!(n > 0, "below(0)");
        (self.next_u64() % n as u64) as usize
    }

    /// True with probability `percent / 100`.
    pub fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }

    pub fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len())]
    }

    pub fn byte(&mut self) -> u8 {
        self.next_u64() as u8
    }
}

/// Case count: `QV_FUZZ_CASES` if set (1..=5_000_000), else `default`.
pub fn cases_or(default: usize) -> usize {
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
        Err(std::env::VarError::NotPresent) => default,
        Err(e) => panic!("QV_FUZZ_CASES unreadable: {e}"),
    }
}

/// Seed: `QV_FUZZ_SEED` if set (u64), else `default`.
pub fn seed_or(default: u64) -> u64 {
    match std::env::var("QV_FUZZ_SEED") {
        Ok(v) => v
            .trim()
            .parse()
            .unwrap_or_else(|_| panic!("QV_FUZZ_SEED must be a u64, got {v:?}")),
        Err(std::env::VarError::NotPresent) => default,
        Err(e) => panic!("QV_FUZZ_SEED unreadable: {e}"),
    }
}

/// Result of one fuzz target run. `line()` is the stable summary format.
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

/// Abort the current target with the target name, seed, case index and the input.
pub fn fail(target: &str, seed: u64, case: usize, detail: &str) -> ! {
    panic!("fuzz {target} seed={seed} case={case}: {detail}");
}

/// Unique scratch directory under `std::env::temp_dir()`, removed on drop.
pub struct Scratch(pub std::path::PathBuf);

impl Scratch {
    pub fn new(name: &str) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let p =
            std::env::temp_dir().join(format!("qv-fuzz-{}-{}-{}", std::process::id(), name, nanos));
        std::fs::create_dir_all(&p).expect("create scratch dir");
        Self(p)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Reserved Windows device stems, as the validator must see them (after the first '.').
pub fn reserved_stems() -> Vec<String> {
    let mut v: Vec<String> = ["CON", "PRN", "AUX", "NUL"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    for i in 1..=9 {
        v.push(format!("COM{i}"));
        v.push(format!("LPT{i}"));
    }
    v
}

/// Reference oracle for manifest paths: rejects iff ANY rule is hit.
///
/// Rules (rust/README.md, "Manifest paths"): byte length 1..=1024; no leading '/';
/// only ASCII alnum, '.', '_', '-', '/'; no empty, "." or ".." component;
/// component at most 255 bytes; the stem before the first '.' is not a reserved
/// device name, compared ASCII-case-insensitively.
pub fn reference_path_rejects(p: &str) -> bool {
    if p.is_empty() || p.len() > 1024 || p.starts_with('/') {
        return true;
    }
    if p.chars()
        .any(|c| !(c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/')))
    {
        return true;
    }
    let reserved = reserved_stems();
    p.split('/').any(|comp| {
        if comp.is_empty() || comp == "." || comp == ".." || comp.len() > 255 {
            return true;
        }
        let stem = comp.split('.').next().unwrap_or("").to_ascii_uppercase();
        reserved.contains(&stem)
    })
}

/// Reference oracle for a SHA-256 digest field: exactly 64 lower-case hex characters.
pub fn reference_digest_ok(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))
}

const COMPONENT_POOL: &[&str] = &[
    "",
    ".",
    "..",
    "...",
    ".hidden",
    "CON",
    "con.txt",
    "Aux.tar.gz",
    "NUL",
    "nul.",
    "COM1",
    "com9.bin",
    "COM10",
    "LPT0",
    "lpt9x",
    "prn.",
    "CONSOLE",
    "x%2e",
    "\\",
    "C:",
    "..\\x",
    "\t",
    "\u{0}",
    "\u{7f}",
    "\u{202e}",
    "a b",
    "\u{e9}",
    "e\u{301}",
    "\u{c4}",
    "\u{4e2d}",
    "\u{1f642}",
    "-",
    "--",
    "x.y.z.w",
];

const VALID_CHARS: &[u8] = b"abcXYZ019._-";

fn valid_component(rng: &mut Rng) -> String {
    let len = 1 + rng.below(8);
    (0..len).map(|_| *rng.pick(VALID_CHARS) as char).collect()
}

/// Random manifest path. Mixes valid components, hostile components and length boundaries.
pub fn random_path(rng: &mut Rng) -> String {
    match rng.below(20) {
        0 => {
            // Total length near the 1024-byte limit.
            let mut p = String::from("d/");
            let target = 1015 + rng.below(20);
            while p.len() < target {
                p.push(*rng.pick(VALID_CHARS) as char);
            }
            p
        }
        1 => {
            // One component near the 255-byte limit.
            "a".repeat(250 + rng.below(12))
        }
        2 => {
            // Raw ASCII, controls included.
            let len = rng.below(13);
            (0..len).map(|_| (rng.below(128) as u8) as char).collect()
        }
        _ => {
            let mut p = String::new();
            if rng.chance(5) {
                p.push('/');
            }
            let comps = 1 + rng.below(5);
            for i in 0..comps {
                if i > 0 {
                    p.push('/');
                    if rng.chance(3) {
                        p.push('/');
                    }
                }
                if rng.chance(70) {
                    p.push_str(&valid_component(rng));
                } else {
                    p.push_str(rng.pick(COMPONENT_POOL));
                }
            }
            p
        }
    }
}
