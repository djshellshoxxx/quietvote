//! The manifest itself must be a regular file that is not reached through a symlink.
#![cfg(unix)]

use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};

fn bin() -> &'static str {
    env!("CARGO_BIN_EXE_qv-conformance")
}

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/vectors")
}

/// Run the binary, killing it if it has not exited within `secs`. None means it hung.
fn run_bounded(args: &[String], secs: u64) -> Option<Output> {
    let mut child = Command::new(bin())
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn qv-conformance");
    let deadline = Instant::now() + Duration::from_secs(secs);
    loop {
        if child.try_wait().expect("try_wait").is_some() {
            return Some(child.wait_with_output().expect("collect output"));
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        sleep(Duration::from_millis(50));
    }
}

fn verify_args(manifest: &Path) -> Vec<String> {
    vec![
        "verify".to_owned(),
        "--manifest".to_owned(),
        manifest.display().to_string(),
        "--root".to_owned(),
        fixtures().display().to_string(),
    ]
}

#[test]
fn fifo_manifest_is_refused_without_hanging() {
    let fifo = std::env::temp_dir().join(format!("qv-manifest-fifo-{}", std::process::id()));
    let _ = std::fs::remove_file(&fifo);
    match Command::new("mkfifo").arg(&fifo).status() {
        Ok(s) if s.success() => {}
        _ => {
            eprintln!("skipping: mkfifo unavailable");
            return;
        }
    }
    let out = run_bounded(&verify_args(&fifo), 5);
    let _ = std::fs::remove_file(&fifo);
    let out = out.expect("qv-conformance hung on a FIFO manifest");
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert_eq!(out.status.code(), Some(2), "stderr: {stderr}");
    assert!(
        stderr.contains("manifest is not a regular file"),
        "stderr: {stderr}"
    );
    assert!(out.stdout.is_empty());
}

#[test]
fn symlink_manifest_is_refused() {
    let link = std::env::temp_dir().join(format!("qv-manifest-link-{}.json", std::process::id()));
    let _ = std::fs::remove_file(&link);
    std::os::unix::fs::symlink(fixtures().join("MANIFEST.subset.json"), &link).expect("symlink");
    let out = run_bounded(&verify_args(&link), 5);
    let _ = std::fs::remove_file(&link);
    let out = out.expect("qv-conformance hung on a symlink manifest");
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert_eq!(out.status.code(), Some(2), "stderr: {stderr}");
    assert!(out.stdout.is_empty(), "verified through a symlink manifest");
}
