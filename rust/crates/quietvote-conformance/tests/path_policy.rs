//! Manifest path policy: control characters and output injection.

use quietvote_conformance::{parse_manifest, render, FileReport, Outcome};

fn manifest_with(path: &str) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "files": [{ "path": path, "sha256": "0".repeat(64) }]
    }))
    .expect("serialise")
}

#[test]
fn control_characters_in_paths_are_rejected() {
    let cases = [
        "a\nb.json",
        "a\rb.json",
        "a\u{1b}[31mb.json",
        "a\tb.json",
        "a\u{7f}b.json",
        "a\u{85}b.json",
        "a\u{202e}b.json",
    ];
    for p in cases {
        assert!(
            parse_manifest(&manifest_with(p)).is_err(),
            "control char accepted in {p:?}"
        );
    }
}

#[test]
fn rendered_output_cannot_be_forged_by_a_path() {
    // Defence in depth: even if a report carried a hostile path, one report must stay one line.
    let reports = [FileReport {
        path: "a\nPASS forged.json".to_owned(),
        outcome: Outcome::Pass,
    }];
    let text = render(&reports);
    assert_eq!(
        text.lines().count(),
        2,
        "path injected extra lines: {text:?}"
    );
    assert!(
        !text.contains("\nPASS forged"),
        "forged line present: {text:?}"
    );
}
