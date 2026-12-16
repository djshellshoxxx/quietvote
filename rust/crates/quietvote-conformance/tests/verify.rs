//! Library-level verification tests: positive, tamper, missing, path safety, bounds, ordering.

use quietvote_conformance::{
    parse_manifest, render, verify, ManifestError, Outcome, VerifyOptions,
};
use std::fs;
use std::path::{Path, PathBuf};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/vectors")
}

fn subset_bytes() -> Vec<u8> {
    fs::read(fixtures().join("MANIFEST.subset.json")).expect("subset manifest present")
}

fn copy_dir(src: &Path, dst: &Path) {
    fs::create_dir_all(dst).expect("mkdir");
    for entry in fs::read_dir(src).expect("read_dir") {
        let entry = entry.expect("dir entry");
        let target = dst.join(entry.file_name());
        if entry.file_type().expect("file type").is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).expect("copy fixture");
        }
    }
}

/// Private scratch copy of the fixtures, removed on drop.
struct ScratchCopy(PathBuf);

impl ScratchCopy {
    fn new(name: &str) -> Self {
        let p =
            std::env::temp_dir().join(format!("qv-conformance-{}-{}", std::process::id(), name));
        let _ = fs::remove_dir_all(&p);
        copy_dir(&fixtures(), &p);
        Self(p)
    }
    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for ScratchCopy {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn manifest_with_paths(paths: &[&str]) -> Vec<u8> {
    let files: Vec<_> = paths
        .iter()
        .map(|p| serde_json::json!({ "path": p, "sha256": "0".repeat(64) }))
        .collect();
    serde_json::to_vec(&serde_json::json!({ "files": files })).expect("serialise")
}

#[test]
fn subset_manifest_verifies_all_pass_against_fixtures() {
    let manifest = parse_manifest(&subset_bytes()).expect("subset manifest parses");
    let reports = verify(&fixtures(), &manifest, &VerifyOptions::default());
    assert_eq!(reports.len(), 5);
    for r in &reports {
        assert_eq!(r.outcome, Outcome::Pass, "{} should pass", r.path);
    }
}

#[test]
fn reports_are_sorted_by_path() {
    let manifest = parse_manifest(&subset_bytes()).expect("parses");
    let reports = verify(&fixtures(), &manifest, &VerifyOptions::default());
    let paths: Vec<_> = reports.iter().map(|r| r.path.clone()).collect();
    let mut sorted = paths.clone();
    sorted.sort();
    assert_eq!(paths, sorted);
}

#[test]
fn rendered_output_is_byte_identical_across_runs() {
    let manifest = parse_manifest(&subset_bytes()).expect("parses");
    let a = render(&verify(&fixtures(), &manifest, &VerifyOptions::default()));
    let b = render(&verify(&fixtures(), &manifest, &VerifyOptions::default()));
    assert_eq!(a, b);
    assert!(a.ends_with("SUMMARY pass=5 fail=0\n"), "got: {a}");
}

#[test]
fn tampered_byte_is_reported_as_mismatch() {
    let scratch = ScratchCopy::new("tamper");
    let target = scratch.path().join("README.md");
    let mut bytes = fs::read(&target).expect("read");
    bytes[0] ^= 0x01;
    fs::write(&target, bytes).expect("write tampered");
    let manifest = parse_manifest(&subset_bytes()).expect("parses");
    let reports = verify(scratch.path(), &manifest, &VerifyOptions::default());
    let readme = reports
        .iter()
        .find(|r| r.path == "README.md")
        .expect("README listed");
    assert!(
        matches!(readme.outcome, Outcome::Mismatch { .. }),
        "got {:?}",
        readme.outcome
    );
    assert_eq!(
        reports
            .iter()
            .filter(|r| r.outcome == Outcome::Pass)
            .count(),
        4
    );
}

#[test]
fn missing_file_is_reported_as_missing() {
    let scratch = ScratchCopy::new("missing");
    fs::remove_file(scratch.path().join("v1/canary/expected-report.json")).expect("remove");
    let manifest = parse_manifest(&subset_bytes()).expect("parses");
    let reports = verify(scratch.path(), &manifest, &VerifyOptions::default());
    let r = reports
        .iter()
        .find(|r| r.path == "v1/canary/expected-report.json")
        .expect("listed");
    assert_eq!(r.outcome, Outcome::Missing);
}

#[test]
fn oversized_file_is_rejected_before_hashing() {
    let manifest = parse_manifest(&subset_bytes()).expect("parses");
    let opts = VerifyOptions {
        max_file_bytes: 100,
    };
    let reports = verify(&fixtures(), &manifest, &opts);
    let r = reports
        .iter()
        .find(|r| r.path == "v1/canary/canary-election.json")
        .expect("listed");
    assert!(
        matches!(r.outcome, Outcome::Oversized { limit: 100, .. }),
        "got {:?}",
        r.outcome
    );
}

#[test]
fn duplicate_path_is_rejected() {
    let bytes = manifest_with_paths(&["README.md", "README.md"]);
    assert!(
        matches!(parse_manifest(&bytes), Err(ManifestError::DuplicatePath(p)) if p == "README.md")
    );
}

#[test]
fn traversal_and_unsafe_paths_are_rejected() {
    let unsafe_paths = [
        "../secret",
        "a/../b",
        "a/./b",
        "/etc/passwd",
        "a//b",
        "",
        "dir\\file",
        "C:\\x",
        "nul\u{0}byte",
        "trailing/",
    ];
    for p in unsafe_paths {
        let bytes = manifest_with_paths(&[p]);
        assert!(
            matches!(parse_manifest(&bytes), Err(ManifestError::UnsafePath(_))),
            "path {p:?} was not rejected as unsafe"
        );
    }
}

#[test]
fn malformed_digest_is_rejected() {
    let upper = serde_json::json!({ "files": [{ "path": "a", "sha256": "A".repeat(64) }] });
    let short = serde_json::json!({ "files": [{ "path": "a", "sha256": "ab" }] });
    for doc in [upper, short] {
        let bytes = serde_json::to_vec(&doc).expect("ser");
        assert!(matches!(
            parse_manifest(&bytes),
            Err(ManifestError::BadDigest(_))
        ));
    }
}

#[test]
fn wrong_shape_is_rejected_without_panic() {
    for raw in [
        &b"[]"[..],
        b"{}",
        b"{\"files\": 3}",
        b"not json",
        b"{\"files\":[{\"path\":1}]}",
    ] {
        assert!(parse_manifest(raw).is_err(), "accepted {raw:?}");
    }
}
