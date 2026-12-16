//! `qv-conformance verify --manifest <file> --root <dir> [--max-file-bytes <n>]`
//!
//! Exit codes: 0 all files pass; 1 at least one file failed; 2 usage or manifest error.

use quietvote_conformance::{all_passed, parse_manifest, render, verify, VerifyOptions};
use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str =
    "usage: qv-conformance verify --manifest <file> --root <dir> [--max-file-bytes <n>]";

fn run(args: &[String]) -> Result<ExitCode, String> {
    if args.first().map(String::as_str) != Some("verify") {
        return Err("expected subcommand `verify`".to_owned());
    }
    let mut manifest: Option<PathBuf> = None;
    let mut root: Option<PathBuf> = None;
    let mut opts = VerifyOptions::default();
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
            other => return Err(format!("unknown flag {other:?}")),
        }
    }
    let manifest = manifest.ok_or("--manifest is required")?;
    let root = root.ok_or("--root is required")?;
    let bytes = std::fs::read(&manifest).map_err(|e| format!("cannot read manifest: {e}"))?;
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
