//! Binary tests: exit codes and deterministic stdout for `qv-conformance verify`.

use std::path::Path;
use std::process::{Command, Output};

fn fixtures() -> String {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("fixtures/vectors")
        .display()
        .to_string()
}

fn subset() -> String {
    format!("{}/MANIFEST.subset.json", fixtures())
}

fn run(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_qv-conformance"))
        .args(args)
        .output()
        .expect("spawn binary")
}

#[test]
fn verify_fixtures_exits_zero_with_pass_lines() {
    let out = run(&["verify", "--manifest", &subset(), "--root", &fixtures()]);
    let stdout = String::from_utf8(out.stdout).expect("utf8");
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(stdout.contains("PASS \"README.md\"\n"));
    assert!(stdout.ends_with("SUMMARY pass=5 fail=0\n"));
}

#[test]
fn output_is_identical_across_two_runs() {
    let a = run(&["verify", "--manifest", &subset(), "--root", &fixtures()]);
    let b = run(&["verify", "--manifest", &subset(), "--root", &fixtures()]);
    assert_eq!(a.stdout, b.stdout);
}

#[test]
fn missing_root_file_exits_one() {
    let root = std::env::temp_dir().join(format!("qv-cli-empty-{}", std::process::id()));
    std::fs::create_dir_all(&root).expect("mkdir");
    let out = run(&[
        "verify",
        "--manifest",
        &subset(),
        "--root",
        &root.display().to_string(),
    ]);
    let _ = std::fs::remove_dir_all(&root);
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stdout).contains("FAIL \"README.md\""));
}

#[test]
fn bad_arguments_exit_two() {
    assert_eq!(run(&[]).status.code(), Some(2));
    assert_eq!(run(&["verify"]).status.code(), Some(2));
    assert_eq!(
        run(&["verify", "--manifest", &subset()]).status.code(),
        Some(2)
    );
    assert_eq!(run(&["bogus"]).status.code(), Some(2));
}

#[test]
fn unsafe_manifest_exits_two_and_is_not_verified() {
    let path = std::env::temp_dir().join(format!("qv-cli-traversal-{}.json", std::process::id()));
    std::fs::write(&path, br#"{"files":[{"path":"../escape","sha256":"00"}]}"#).expect("write");
    let out = run(&[
        "verify",
        "--manifest",
        &path.display().to_string(),
        "--root",
        &fixtures(),
    ]);
    let _ = std::fs::remove_file(&path);
    assert_eq!(out.status.code(), Some(2));
    assert!(out.stdout.is_empty());
}

#[test]
fn oversized_manifest_is_refused_before_parsing() {
    // A valid manifest larger than the configured manifest bound must be refused with exit 2.
    let path = std::env::temp_dir().join(format!("qv-cli-bigmanifest-{}.json", std::process::id()));
    std::fs::write(&path, std::fs::read(subset()).expect("subset")).expect("write");
    let out = run(&[
        "verify",
        "--manifest",
        &path.display().to_string(),
        "--root",
        &fixtures(),
        "--max-manifest-bytes",
        "64",
    ]);
    let _ = std::fs::remove_file(&path);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert_eq!(out.status.code(), Some(2));
    assert!(out.stdout.is_empty());
    assert!(stderr.contains("manifest too large"), "stderr: {stderr}");
}
