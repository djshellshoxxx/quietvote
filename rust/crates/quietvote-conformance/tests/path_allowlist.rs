//! Manifest path allowlist: charset, lengths, case-folded duplicates, reserved names.

use quietvote_conformance::parse_manifest;

fn one(path: &str) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "files": [{ "path": path, "sha256": "0".repeat(64) }]
    }))
    .expect("serialise")
}

fn two(a: &str, b: &str) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "files": [
            { "path": a, "sha256": "0".repeat(64) },
            { "path": b, "sha256": "0".repeat(64) }
        ]
    }))
    .expect("serialise")
}

#[test]
fn ordinary_paths_are_accepted() {
    for p in [
        "ok.json",
        "v1/canary/canary-election.json",
        "a_b/c.d-e.json",
        "README.md",
    ] {
        assert!(
            parse_manifest(&one(p)).is_ok(),
            "rejected ordinary path {p:?}"
        );
    }
}

#[test]
fn characters_outside_the_allowlist_are_rejected() {
    let cases = [
        " ok.json",         // leading space
        "ok.json ",         // trailing space
        "%2e%2e/secret",    // percent-encoded traversal
        "caf\u{e9}.json",   // NFC e-acute
        "cafe\u{301}.json", // NFD combining acute
        "ok;rm.json",       // shell metachar
        "ok*.json",         // glob char
        "ok?.json",
        "ok'.json",
        "ok\"x.json",
    ];
    for p in cases {
        assert!(parse_manifest(&one(p)).is_err(), "accepted {p:?}");
    }
}

#[test]
fn component_and_total_length_limits() {
    let long_component = "a".repeat(256);
    assert!(
        parse_manifest(&one(&long_component)).is_err(),
        "256-byte component accepted"
    );
    let max_component = "a".repeat(255);
    assert!(
        parse_manifest(&one(&max_component)).is_ok(),
        "255-byte component rejected"
    );
    let long_total = "ab/".repeat(400); // > 1024 bytes total
    assert!(
        parse_manifest(&one(&long_total)).is_err(),
        ">1024-byte path accepted"
    );
}

#[test]
fn case_folded_duplicates_are_rejected() {
    assert!(
        parse_manifest(&two("OK.json", "ok.json")).is_err(),
        "case-variant duplicate accepted"
    );
    assert!(
        parse_manifest(&two("A/b.json", "a/B.JSON")).is_err(),
        "case-variant duplicate accepted"
    );
}

#[test]
fn windows_reserved_names_are_rejected_in_any_case_and_extension() {
    let cases = [
        "CON",
        "con.json",
        "PRN.txt",
        "aux",
        "NUL.json",
        "COM1",
        "com9.json",
        "LPT1.txt",
        "lpt9",
        "dir/CON.json",
    ];
    for p in cases {
        assert!(
            parse_manifest(&one(p)).is_err(),
            "reserved name accepted: {p:?}"
        );
    }
    assert!(
        parse_manifest(&one("CONSOLE.json")).is_ok(),
        "non-reserved CONSOLE rejected"
    );
}
