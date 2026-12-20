//! `qv-conformance verify --manifest <file> --root <dir> [--max-file-bytes <n>]`
//!
//! Exit codes: 0 all files pass; 1 at least one file failed; 2 usage or manifest error.

use quietvote_conformance::{
    all_passed, parse_manifest, render, verify, VerifyOptions, DEFAULT_MAX_FILE_BYTES,
};
use std::io::Read;
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "usage: qv-conformance verify --manifest <file> --root <dir> \
[--max-file-bytes <n>] [--max-manifest-bytes <n>]";

/// Default manifest read bound: 16 MiB.
const DEFAULT_MAX_MANIFEST_BYTES: u64 = DEFAULT_MAX_FILE_BYTES;

/// Read at most `limit` bytes; a larger manifest is refused before parsing.
///
/// On unix the open refuses symlinks (O_NOFOLLOW) and does not block on a FIFO (O_NONBLOCK);
/// the type is then checked on the open handle, so a non-regular manifest is refused.
fn read_manifest_bounded(path: &std::path::Path, limit: u64) -> Result<Vec<u8>, String> {
    let mut open = std::fs::OpenOptions::new();
    open.read(true);
    #[cfg(unix)]
    open.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let file = open
        .open(path)
        .map_err(|e| format!("cannot read manifest: {e}"))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("cannot read manifest: {e}"))?;
    if !meta.file_type().is_file() {
        return Err("manifest is not a regular file".to_owned());
    }
    let mut buf = Vec::new();
    file.take(limit.saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(|e| format!("cannot read manifest: {e}"))?;
    if buf.len() as u64 > limit {
        return Err(format!("manifest too large (limit {limit} bytes)"));
    }
    Ok(buf)
}

fn run(args: &[String]) -> Result<ExitCode, String> {
    if args.first().map(String::as_str) != Some("verify") {
        return Err("expected subcommand `verify`".to_owned());
    }
    let mut manifest: Option<PathBuf> = None;
    let mut root: Option<PathBuf> = None;
    let mut opts = VerifyOptions::default();
    let mut max_manifest = DEFAULT_MAX_MANIFEST_BYTES;
    let mut it = args[1..].iter();
    while let Some(flag) = it.next() {
        let value = it.next().ok_or_else(|| format!("{flag} needs a value"))?;
        match flag.as_str() {
            "--manifest" => manifest = Some(PathBuf::from(value)),
            "--root" => root = Some(PathBuf::from(value)),
            "--max-file-bytes" => {
                opts.max_file_bytes = value
                    .parse()
                    .map_err(|_| format!("bad --max-file-bytes {value:?}"))?;
            }
            "--max-manifest-bytes" => {
                max_manifest = value
                    .parse()
                    .map_err(|_| format!("bad --max-manifest-bytes {value:?}"))?;
            }
            other => return Err(format!("unknown flag {other:?}")),
        }
    }
    let manifest = manifest.ok_or("--manifest is required")?;
    let root = root.ok_or("--root is required")?;
    let bytes = read_manifest_bounded(&manifest, max_manifest)?;
    let parsed = parse_manifest(&bytes).map_err(|e| e.to_string())?;
    let reports = verify(&root, &parsed, &opts);
    print!("{}", render(&reports));
    Ok(if all_passed(&reports) {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(1)
    })
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(code) => code,
        Err(msg) => {
            eprintln!("error: {msg}\n{USAGE}");
            ExitCode::from(2)
        }
    }
}
