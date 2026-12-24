//! The structure check over the board exports in `test-vectors/v1/elections`.
//! Nothing here says anything about signatures.

use std::path::{Path, PathBuf};

use quietvote_core::board::{
    check_board_structure_signatures_not_checked as check,
    parse_checkpoint_signatures_not_checked as parse, BoardError,
};
use quietvote_core::encoding::base64_decode;
use serde_json::{json, Value};

const ORIGIN: &str = "quietvote/v1/qy36yq4th5cyvlw4wnzwytpd2m";

fn dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../test-vectors/v1/elections/log-layer-4v")
}

fn board() -> Value {
    serde_json::from_slice(&std::fs::read(dir().join("board.json")).expect("board")).expect("JSON")
}

fn run(board: &Value) -> Result<u64, BoardError> {
    check(board.to_string().as_bytes(), ORIGIN).map(|s| s.size)
}

#[test]
fn every_board_export_is_consistent() {
    let mut paths = vec![dir().join("board.json"), dir().join("adv-board.json")];
    for entry in std::fs::read_dir(dir().join("notices")).expect("notices") {
        let path = entry.expect("entry").path();
        if path.to_string_lossy().ends_with(".board.json") {
            paths.push(path);
        }
    }
    assert_eq!(paths.len(), 13);
    for path in paths {
        let raw = std::fs::read(&path).expect("read");
        let got = check(&raw, ORIGIN).unwrap_or_else(|e| panic!("{path:?}: {e}"));
        assert_eq!(got.unverified_checkpoints.len(), 4, "{path:?}");
        assert!(got.redacted.is_empty());
    }
}

/// Flip the last character-group of a base64url field through its bytes.
fn flip(text: &str) -> String {
    let mut chars: Vec<char> = text.chars().collect();
    let i = chars.len() / 2;
    chars[i] = if chars[i] == 'A' { 'B' } else { 'A' };
    chars.into_iter().collect()
}

#[test]
fn changed_dropped_and_reordered_entries() {
    let mut changed_body = board();
    let body = changed_body["entries"][3]["body_b64u"]
        .as_str()
        .expect("body");
    changed_body["entries"][3]["body_b64u"] = json!(flip(body));
    assert_eq!(run(&changed_body), Err(BoardError::Body));

    // The last header bytes are the unchecked signature: only the root changes.
    let mut changed_header = board();
    let header = changed_header["entries"][3]["header_b64u"]
        .as_str()
        .expect("header");
    let mut chars: Vec<char> = header.chars().collect();
    let i = chars.len() - 10;
    chars[i] = if chars[i] == 'A' { 'B' } else { 'A' };
    changed_header["entries"][3]["header_b64u"] = json!(String::from_iter(chars));
    assert!(matches!(run(&changed_header), Err(BoardError::Tree(_))));

    let mut dropped = board();
    dropped["entries"]
        .as_array_mut()
        .expect("entries")
        .remove(3);
    assert!(matches!(run(&dropped), Err(BoardError::Tree(_))));
    // With tree_size and sequence numbers repaired, the root still differs.
    dropped["tree_size"] = json!(23);
    assert_eq!(run(&dropped), Err(BoardError::Sequence));
    for (i, e) in dropped["entries"]
        .as_array_mut()
        .expect("entries")
        .iter_mut()
        .enumerate()
    {
        e["seq"] = json!(i);
    }
    assert!(matches!(run(&dropped), Err(BoardError::Tree(_))));

    let mut reordered = board();
    reordered["entries"]
        .as_array_mut()
        .expect("entries")
        .swap(2, 3);
    assert_eq!(run(&reordered), Err(BoardError::Sequence));
    reordered["entries"][2]["seq"] = json!(2);
    reordered["entries"][3]["seq"] = json!(3);
    assert!(matches!(run(&reordered), Err(BoardError::Tree(_))));
}

fn note_with(board: &Value, line: usize, value: &str) -> String {
    let note = board["checkpoints"][3].as_str().expect("note");
    let mut lines: Vec<&str> = note.split('\n').collect();
    lines[line] = value;
    lines.join("\n")
}

#[test]
fn wrong_size_root_and_origin() {
    let mut wrong = board();
    wrong["tree_size"] = json!(23);
    assert!(matches!(run(&wrong), Err(BoardError::Tree(_))));

    for size in ["25", "22"] {
        let mut wrong = board();
        wrong["checkpoints"] = json!([note_with(&wrong, 1, size)]);
        assert!(matches!(run(&wrong), Err(BoardError::Tree(_))), "{size}");
    }
    for size in ["024", "+24", "24 ", "", "-0", "9007199254740992"] {
        let note = note_with(&board(), 1, size);
        assert!(
            matches!(parse(&note, ORIGIN), Err(BoardError::Format(_))),
            "{size:?}"
        );
    }
    let mut no_full = board();
    no_full["checkpoints"].as_array_mut().expect("notes").pop();
    assert!(matches!(run(&no_full), Err(BoardError::Tree(_))));

    let other = "quietvote/v1/aaaaaaaaaaaaaaaaaaaaaaaaaa";
    let raw = board().to_string();
    assert_eq!(check(raw.as_bytes(), other), Err(BoardError::Origin));
    let note = note_with(&board(), 0, other);
    assert_eq!(parse(&note, ORIGIN), Err(BoardError::Origin));
    assert_eq!(parse(&note, "anything"), Err(BoardError::Origin));
}

#[test]
fn extra_fields_are_a_reference_disagreement() {
    for pointer in ["", "/entries/0"] {
        let mut extra = board();
        let target = extra.pointer_mut(pointer).expect("object");
        target["x"] = json!(1);
        assert!(
            matches!(run(&extra), Err(BoardError::ReferencesDisagree(_))),
            "{pointer}"
        );
    }
    let mut missing = board();
    missing.as_object_mut().expect("object").remove("policy");
    assert!(matches!(run(&missing), Err(BoardError::Format(_))));
}

#[test]
fn redaction_must_be_listed_and_is_reported() {
    let mut redacted = board();
    redacted["entries"][3]["body_b64u"] = Value::Null;
    assert!(matches!(run(&redacted), Err(BoardError::Format(_))));
    redacted["redactions"] = json!([{"seq": 3, "redacted_at": 1, "reason": "x"}]);
    let got = check(redacted.to_string().as_bytes(), ORIGIN).expect("listed");
    assert_eq!(got.redacted, [3]);
}

fn signature(name: &str, payload_b64: &str) -> Result<usize, BoardError> {
    let root = "A".repeat(43);
    let note = format!("{ORIGIN}\n0\n{root}=\n\n\u{2014} {name} {payload_b64}\n");
    parse(&note, ORIGIN).map(|c| c.unverified_signature_lines.len())
}

#[test]
fn signature_lines_are_parsed_not_verified() {
    // Eight zero bytes are no signature; the parser still returns the line.
    assert_eq!(signature("w", "AAAAAAAAAAA="), Ok(1));
    for (name, payload) in [("a b", "AAAAAAA="), ("a+b", "AAAAAAA="), ("", "AAAAAAA=")] {
        assert!(
            matches!(signature(name, payload), Err(BoardError::Format(_))),
            "{name}"
        );
    }
    for payload in ["AAAA", "AAAAAAB=", "AAAAAAA", "!!!!!!!!"] {
        assert!(
            matches!(signature("w", payload), Err(BoardError::Format(_))),
            "{payload}"
        );
    }
    // Inputs on which the TypeScript and Python parsers differ.
    for (name, payload) in [
        ("w", "AAAAAA=="),
        ("a\u{FEFF}", "AAAAAAA="),
        ("a\u{85}", "AAAAAAA="),
        ("a\u{1}", "AAAAAAA="),
        (&"a".repeat(256), "AAAAAAA="),
    ] {
        assert!(
            matches!(
                signature(name, payload),
                Err(BoardError::ReferencesDisagree(_))
            ),
            "{name:?}"
        );
    }
}

#[test]
fn base64_is_strict() {
    assert_eq!(base64_decode("Zm8=", false), Ok(b"fo".to_vec()));
    assert_eq!(base64_decode("-_8", true), Ok(vec![0xfb, 0xff]));
    assert_eq!(base64_decode("", false), Ok(Vec::new()));
    for (bad, url) in [
        ("Zm8", false),
        ("Zm9=", false),
        ("Zg===", false),
        ("Z===", false),
        ("Zm8=\n", false),
        ("-_8=", false),
        ("Zm8=", true),
        ("+/8", true),
        ("Z", true),
        ("Zh", true),
    ] {
        assert!(base64_decode(bad, url).is_err(), "{bad:?} {url}");
    }
}

#[test]
fn hostile_exports_do_not_panic() {
    let raw = board().to_string().into_bytes();
    let mut state = 7u64;
    for _ in 0..3000 {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1);
        let mut input = raw.clone();
        let at = (state >> 20) as usize % input.len();
        match state % 3 {
            0 => input[at] = (state >> 40) as u8,
            1 => input.truncate(at),
            _ => {
                input.remove(at);
            }
        }
        let _ = check(&input, ORIGIN);
    }
    for header in ["", "AAE", "AAH_"] {
        let mut bad = board();
        bad["entries"][0]["header_b64u"] = json!(header);
        assert!(matches!(run(&bad), Err(BoardError::Format(_))), "{header}");
    }
}
