//! Symlinks, FIFOs and other non-regular files must never produce PASS and must never hang.
#![cfg(unix)]

use quietvote_conformance::{parse_manifest, verify, Outcome, VerifyOptions};
use sha2::{Digest, Sha256};
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc;
use std::time::Duration;

/// Synthetic layout under the OS temp dir: `<base>/root` (verified root) and `<base>/outside`.
struct Layout {
    base: PathBuf,
}

impl Layout {
    fn new(name: &str) -> Self {
        let base = std::env::temp_dir().join(format!("qv-special-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("root")).expect("mkdir root");
        fs::create_dir_all(base.join("outside")).expect("mkdir outside");
        fs::write(base.join("root/ok.json"), b"ok-content").expect("write ok");
        fs::write(base.join("outside/secret.json"), b"secret-content").expect("write secret");
        Self { base }
    }
    fn root(&self) -> PathBuf {
        self.base.join("root")
    }
    fn outside(&self) -> PathBuf {
        self.base.join("outside")
    }
}

impl Drop for Layout {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}

fn digest_of(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// Verify a manifest whose entries all carry the digest of `content`, with a hard timeout.
fn outcome_for(root: PathBuf, path: &str, content: &[u8]) -> Outcome {
    let doc = serde_json::json!({ "files": [{ "path": path, "sha256": digest_of(content) }] });
    let manifest = parse_manifest(&serde_json::to_vec(&doc).expect("ser")).expect("parses");
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let reports = verify(&root, &manifest, &VerifyOptions::default());
        let _ = tx.send(reports);
    });
    let reports = rx
        .recv_timeout(Duration::from_secs(10))
        .expect("verification must not hang");
    reports.into_iter().next().expect("one report").outcome
}

#[test]
fn control_regular_file_passes() {
    let l = Layout::new("control");
    assert_eq!(
        outcome_for(l.root(), "ok.json", b"ok-content"),
        Outcome::Pass
    );
}

#[test]
fn file_symlink_to_outside_secret_is_not_pass() {
    let l = Layout::new("filelink");
    symlink(l.outside().join("secret.json"), l.root().join("link.json")).expect("symlink");
    let o = outcome_for(l.root(), "link.json", b"secret-content");
    assert_ne!(o, Outcome::Pass, "symlink to outside file was followed");
    assert!(
        matches!(o, Outcome::IoError(ref m) if m.contains("symlink")),
        "got {o:?}"
    );
}

#[test]
fn file_symlink_inside_root_is_not_pass() {
    let l = Layout::new("inlink");
    symlink(l.root().join("ok.json"), l.root().join("inlink.json")).expect("symlink");
    let o = outcome_for(l.root(), "inlink.json", b"ok-content");
    assert_ne!(o, Outcome::Pass, "symlink inside root was followed");
}

#[test]
fn directory_symlink_to_outside_dir_is_not_pass() {
    let l = Layout::new("dirlink");
    symlink(l.outside(), l.root().join("dirlink")).expect("symlink");
    let o = outcome_for(l.root(), "dirlink/secret.json", b"secret-content");
    assert_ne!(
        o,
        Outcome::Pass,
        "traversal through directory symlink was followed"
    );
    assert!(
        matches!(o, Outcome::IoError(ref m) if m.contains("symlink")),
        "got {o:?}"
    );
}

#[test]
fn symlink_to_device_is_rejected_without_hang() {
    let l = Layout::new("devlink");
    symlink("/dev/zero", l.root().join("zero.json")).expect("symlink");
    let o = outcome_for(l.root(), "zero.json", b"x");
    assert_ne!(o, Outcome::Pass);
}

#[test]
fn fifo_is_rejected_without_hang() {
    let l = Layout::new("fifo");
    let fifo = l.root().join("pipe.json");
    let status = Command::new("mkfifo")
        .arg(&fifo)
        .status()
        .expect("run mkfifo");
    assert!(status.success());
    let o = outcome_for(l.root(), "pipe.json", b"x");
    assert!(
        matches!(o, Outcome::IoError(ref m) if m.contains("not a regular file")),
        "got {o:?}"
    );
    assert!(Path::new(&fifo).exists());
}
