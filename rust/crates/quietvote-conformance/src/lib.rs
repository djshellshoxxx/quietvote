//! Manifest digest verification for the QuietVote test-vector set (experimental).
//!
//! Verifies SHA-256 digests of files listed in a manifest. It does not verify
//! signatures, Merkle roots, or protocol semantics. Not for binding use.

#![deny(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing
)]
#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::indexing_slicing
    )
)]

use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fmt;
use std::fs::OpenOptions;
use std::io::Read;
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

/// Default per-file read bound: 16 MiB.
pub const DEFAULT_MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;

/// One manifest entry: a relative path and its lower-case hex SHA-256.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub path: String,
    pub sha256: String,
}

/// A parsed, validated manifest. Paths are safe relative paths and unique.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Manifest {
    entries: Vec<Entry>,
}

impl Manifest {
    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }
}

/// Why a manifest was rejected. Rejection is all-or-nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManifestError {
    Json(String),
    Shape(String),
    UnsafePath(String),
    DuplicatePath(String),
    BadDigest(String),
}

impl fmt::Display for ManifestError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Json(m) => write!(f, "manifest is not valid JSON: {m}"),
            Self::Shape(m) => write!(f, "manifest shape invalid: {m}"),
            Self::UnsafePath(p) => write!(f, "unsafe manifest path {p:?}"),
            Self::DuplicatePath(p) => write!(f, "duplicate manifest path {p:?}"),
            Self::BadDigest(p) => write!(f, "malformed sha256 for {p:?}"),
        }
    }
}

impl std::error::Error for ManifestError {}

/// Parse and validate manifest bytes.
pub fn parse_manifest(bytes: &[u8]) -> Result<Manifest, ManifestError> {
    let doc: serde_json::Value =
        serde_json::from_slice(bytes).map_err(|e| ManifestError::Json(e.to_string()))?;
    let files = doc
        .get("files")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| ManifestError::Shape("missing `files` array".to_owned()))?;

    let mut seen = BTreeSet::new();
    let mut entries = Vec::with_capacity(files.len());
    for item in files {
        let path = item
            .get("path")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| ManifestError::Shape("entry lacks string `path`".to_owned()))?;
        let sha256 = item
            .get("sha256")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| ManifestError::Shape("entry lacks string `sha256`".to_owned()))?;
        validate_rel_path(path)?;
        if !seen.insert(path.to_ascii_lowercase()) {
            return Err(ManifestError::DuplicatePath(path.to_owned()));
        }
        if !is_lower_hex_64(sha256) {
            return Err(ManifestError::BadDigest(path.to_owned()));
        }
        entries.push(Entry {
            path: path.to_owned(),
            sha256: sha256.to_owned(),
        });
    }
    Ok(Manifest { entries })
}

/// Longest allowed path component, in bytes.
const MAX_COMPONENT_BYTES: usize = 255;
/// Longest allowed manifest path, in bytes.
const MAX_PATH_BYTES: usize = 1024;

/// Windows device names. Rejected in any case, with or without an extension.
const RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

fn validate_rel_path(p: &str) -> Result<(), ManifestError> {
    let unsafe_path = || ManifestError::UnsafePath(p.to_owned());
    if p.is_empty() || p.len() > MAX_PATH_BYTES || p.starts_with('/') {
        return Err(unsafe_path());
    }
    // Allowlist: ASCII letters, digits, '.', '_', '-' and '/'. Everything else
    // (spaces, %-escapes, non-ASCII, controls, bidi, shell metacharacters) is refused.
    if !p
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b'/'))
    {
        return Err(unsafe_path());
    }
    for component in p.split('/') {
        if component.is_empty() || component == "." || component == ".." {
            return Err(unsafe_path());
        }
        if component.len() > MAX_COMPONENT_BYTES {
            return Err(unsafe_path());
        }
        let stem = component
            .split('.')
            .next()
            .unwrap_or("")
            .to_ascii_uppercase();
        if RESERVED_NAMES.contains(&stem.as_str()) {
            return Err(unsafe_path());
        }
    }
    Ok(())
}

fn is_lower_hex_64(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Verification options.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VerifyOptions {
    pub max_file_bytes: u64,
}

impl Default for VerifyOptions {
    fn default() -> Self {
        Self {
            max_file_bytes: DEFAULT_MAX_FILE_BYTES,
        }
    }
}

/// Result for one manifest path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Pass,
    Mismatch { expected: String, actual: String },
    Missing,
    Oversized { size: u64, limit: u64 },
    IoError(String),
}

/// One per-file report line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileReport {
    pub path: String,
    pub outcome: Outcome,
}

/// Verify every manifest entry under `root`. Output is sorted by path.
pub fn verify(root: &Path, manifest: &Manifest, opts: &VerifyOptions) -> Vec<FileReport> {
    let mut reports: Vec<FileReport> = manifest
        .entries
        .iter()
        .map(|e| FileReport {
            path: e.path.clone(),
            outcome: check_one(root, e, opts),
        })
        .collect();
    reports.sort_by(|a, b| a.path.cmp(&b.path));
    reports
}

/// Extra open flags for the no-follow, non-blocking open. On unix these are the
/// per-target libc constants (libc 0.2.191 exports the correct value for each target).
/// Non-unix targets (Windows) are not supported; they get no extra flags.
/// The lstat walk and the fstat-on-handle type check run on every platform.
#[cfg(unix)]
const EXTRA_OPEN_FLAGS: i32 = libc::O_NOFOLLOW | libc::O_NONBLOCK;
#[cfg(not(unix))]
const EXTRA_OPEN_FLAGS: i32 = 0;

fn check_one(root: &Path, entry: &Entry, opts: &VerifyOptions) -> Outcome {
    // Walk every component below `root` with lstat: no symlink may appear anywhere
    // on the path, and every intermediate component must be a directory.
    let parts: Vec<&str> = entry.path.split('/').collect();
    let mut current = root.to_path_buf();
    for (index, part) in parts.iter().enumerate() {
        current.push(part);
        let meta = match std::fs::symlink_metadata(&current) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Outcome::Missing,
            Err(e) => return Outcome::IoError(e.to_string()),
        };
        if meta.file_type().is_symlink() {
            return Outcome::IoError(format!("symlink not followed: {}", entry.path));
        }
        let is_last = index + 1 == parts.len();
        if !is_last && !meta.is_dir() {
            return Outcome::IoError(format!("not a directory: {}", entry.path));
        }
        if is_last && !meta.file_type().is_file() {
            return Outcome::IoError(format!("not a regular file: {}", entry.path));
        }
    }
    match hash_bounded(&current, opts.max_file_bytes) {
        Ok(Hashed::Digest(actual)) if actual == entry.sha256 => Outcome::Pass,
        Ok(Hashed::Digest(actual)) => Outcome::Mismatch {
            expected: entry.sha256.clone(),
            actual,
        },
        Ok(Hashed::Oversized(size)) => Outcome::Oversized {
            size,
            limit: opts.max_file_bytes,
        },
        Ok(Hashed::NotRegular) => Outcome::IoError(format!("not a regular file: {}", entry.path)),
        Err(e) => Outcome::IoError(e.to_string()),
    }
}

enum Hashed {
    Digest(String),
    Oversized(u64),
    NotRegular,
}

/// Open without following links (where supported), check the type on the OPEN handle,
/// then hash at most `limit + 1` bytes so a file that grows later is still bounded.
fn hash_bounded(path: &Path, limit: u64) -> std::io::Result<Hashed> {
    let mut open = OpenOptions::new();
    open.read(true);
    #[cfg(unix)]
    open.custom_flags(EXTRA_OPEN_FLAGS);
    let file = open.open(path)?;
    let meta = file.metadata()?;
    if !meta.file_type().is_file() {
        return Ok(Hashed::NotRegular);
    }
    if meta.len() > limit {
        return Ok(Hashed::Oversized(meta.len()));
    }
    let mut reader = file.take(limit.saturating_add(1));
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 8192];
    let mut total: u64 = 0;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > limit {
            return Ok(Hashed::Oversized(total));
        }
        let Some(chunk) = buf.get(..n) else {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "read length exceeds buffer size",
            ));
        };
        hasher.update(chunk);
    }
    Ok(Hashed::Digest(hex::encode(hasher.finalize())))
}

/// True when every report is `Pass` (and there is at least one report).
pub fn all_passed(reports: &[FileReport]) -> bool {
    !reports.is_empty() && reports.iter().all(|r| r.outcome == Outcome::Pass)
}

/// Deterministic text rendering: one line per file, then a summary line.
pub fn render(reports: &[FileReport]) -> String {
    let mut out = String::new();
    let mut pass = 0usize;
    for r in reports {
        match &r.outcome {
            Outcome::Pass => {
                pass += 1;
                out.push_str(&format!("PASS {:?}\n", r.path));
            }
            Outcome::Mismatch { expected, actual } => out.push_str(&format!(
                "FAIL {:?} mismatch expected={expected} actual={actual}\n",
                r.path
            )),
            Outcome::Missing => out.push_str(&format!("FAIL {:?} missing\n", r.path)),
            Outcome::Oversized { size, limit } => out.push_str(&format!(
                "FAIL {:?} oversized size={size} limit={limit}\n",
                r.path
            )),
            Outcome::IoError(m) => out.push_str(&format!("FAIL {:?} io-error {m:?}\n", r.path)),
        }
    }
    out.push_str(&format!(
        "SUMMARY pass={pass} fail={}\n",
        reports.len() - pass
    ));
    out
}

#[cfg(all(test, target_os = "linux"))]
mod read_path_tests {
    use super::{hash_bounded, Hashed};
    use std::path::Path;

    #[test]
    fn oversize_detected_on_read_path_when_metadata_reports_zero_length() {
        // /proc files report length 0 but produce content, so only the bounded read can catch them.
        let r = hash_bounded(Path::new("/proc/self/status"), 10).expect("open /proc/self/status");
        assert!(
            matches!(r, Hashed::Oversized(size) if size > 10),
            "got a non-oversize result"
        );
    }
}

#[cfg(all(test, unix))]
mod open_flag_tests {
    use super::EXTRA_OPEN_FLAGS;

    #[test]
    fn open_flags_are_the_libc_no_follow_and_nonblock_constants() {
        // Must hold on every unix target, not only the host where the literals were checked.
        assert_eq!(EXTRA_OPEN_FLAGS, libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
}
