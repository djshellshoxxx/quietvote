//! Drift guards for the documented registries, copied fixtures and typed enums.

use quietvote_types::{CheckId, ErrorCode};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::str::FromStr;

const ERROR_CODES_JSON: &[u8] = include_bytes!("../fixtures/vectors/schema/error-codes.json");
const CHECK_IDS_JSON: &[u8] = include_bytes!("../fixtures/vectors/schema/check-ids.json");
const REGISTRY_TXT: &str = include_str!("../fixtures/registry/qv34-s9.2-error-codes.txt");
const QV34: &str = include_str!("../../../../docs/34-test-vectors-conformance.md");

fn documented_section(section: &str) -> &'static str {
    let heading = format!("\n### {section} ");
    let (_, after_heading) = QV34.split_once(&heading).expect("QV-34 registry heading");
    let (body, _) = after_heading
        .split_once("\n### ")
        .expect("next QV-34 subsection");
    body
}

fn inline_names<'a>(text: &'a str, prefix: &'a str) -> impl Iterator<Item = &'a str> {
    text.split('`')
        .skip(1)
        .step_by(2)
        .filter(move |value| value.starts_with(prefix))
}

fn parse_json(bytes: &[u8]) -> Value {
    serde_json::from_slice(bytes).expect("fixture must be valid JSON")
}

fn json_check_ids() -> Vec<String> {
    parse_json(CHECK_IDS_JSON)["checks"]
        .as_array()
        .expect("checks must be an array")
        .iter()
        .map(|v| v.as_str().expect("check id must be a string").to_owned())
        .collect()
}

fn json_error_map_values() -> Vec<String> {
    parse_json(ERROR_CODES_JSON)["map"]
        .as_object()
        .expect("map must be an object")
        .values()
        .map(|v| v.as_str().expect("map value must be a string").to_owned())
        .collect()
}

fn registry_codes() -> Vec<String> {
    REGISTRY_TXT.lines().map(str::to_owned).collect()
}

fn enum_check_ids() -> Vec<String> {
    CheckId::ALL.iter().map(|c| c.as_str().to_owned()).collect()
}

fn enum_error_codes() -> Vec<String> {
    ErrorCode::ALL
        .iter()
        .map(|c| c.as_str().to_owned())
        .collect()
}

/// Test-only helper. Production code does not call this: it guards agreement between the
/// copied fixture and the `CheckId` enum, nothing more.
///
/// The guard used by the bijection test. Returns (in fixture but not enum, in enum but not fixture).
fn check_id_drift(json_checks: &[String]) -> (BTreeSet<String>, BTreeSet<String>) {
    let json_set: BTreeSet<String> = json_checks.iter().cloned().collect();
    let enum_set: BTreeSet<String> = enum_check_ids().into_iter().collect();
    (
        json_set.difference(&enum_set).cloned().collect(),
        enum_set.difference(&json_set).cloned().collect(),
    )
}

#[test]
fn check_ids_fixture_is_bijective_with_enum() {
    let json = json_check_ids();
    let json_set: BTreeSet<_> = json.iter().cloned().collect();
    assert_eq!(json.len(), json_set.len(), "duplicate check id in fixture");
    let enum_list = enum_check_ids();
    let enum_set: BTreeSet<_> = enum_list.iter().cloned().collect();
    assert_eq!(
        enum_list.len(),
        enum_set.len(),
        "duplicate CheckId::ALL entry"
    );
    let (extra_json, extra_enum) = check_id_drift(&json);
    assert!(
        extra_json.is_empty(),
        "fixture has ids the enum lacks: {extra_json:?}"
    );
    assert!(
        extra_enum.is_empty(),
        "enum has ids the fixture lacks: {extra_enum:?}"
    );
    assert_eq!(json.len(), 14, "fixture check count changed; review drift");
}

#[test]
fn copied_registries_match_qv34() {
    let checks: Vec<_> = documented_section("9.1")
        .lines()
        .filter(|line| line.trim_start().starts_with('|'))
        .flat_map(|line| inline_names(line, "chk."))
        .collect();
    assert_eq!(checks, json_check_ids());

    let mut documented: Vec<_> = inline_names(documented_section("9.2"), "ERR_").collect();
    documented.sort_unstable();
    let mut copied = registry_codes();
    copied.sort_unstable();
    assert_eq!(documented, copied);
}

#[test]
fn error_code_enum_matches_qv34_registry_exactly() {
    let reg = registry_codes();
    let reg_set: BTreeSet<_> = reg.iter().cloned().collect();
    assert_eq!(reg.len(), reg_set.len(), "duplicate registry line");
    let enum_list = enum_error_codes();
    let enum_set: BTreeSet<_> = enum_list.iter().cloned().collect();
    assert_eq!(
        enum_list.len(),
        enum_set.len(),
        "duplicate ErrorCode::ALL entry"
    );
    assert_eq!(reg_set, enum_set);
    assert_eq!(reg.len(), 24);
}

#[test]
fn every_error_code_json_map_value_is_a_known_variant() {
    let known: BTreeSet<_> = enum_error_codes().into_iter().collect();
    for value in json_error_map_values() {
        assert!(
            known.contains(&value),
            "fixture maps to unknown code {value}"
        );
    }
}

#[test]
fn check_id_roundtrip_display_and_fromstr() {
    for id in CheckId::ALL {
        let s = id.as_str();
        assert_eq!(CheckId::from_str(s).expect("known id parses"), *id);
        assert_eq!(id.to_string(), s);
    }
}

#[test]
fn error_code_roundtrip_display_and_fromstr() {
    for code in ErrorCode::ALL {
        let s = code.as_str();
        assert_eq!(ErrorCode::from_str(s).expect("known code parses"), *code);
        assert_eq!(code.to_string(), s);
    }
}

#[test]
fn unknown_strings_are_typed_errors_not_panics() {
    let bad = [
        "",
        "ERR_NOPE",
        "err_length",
        " ERR_LENGTH",
        "ERR_LENGTH ",
        "\u{0}",
    ];
    for s in bad {
        assert!(ErrorCode::from_str(s).is_err(), "ErrorCode accepted {s:?}");
        assert!(CheckId::from_str(s).is_err(), "CheckId accepted {s:?}");
    }
    // Cross-type confusion must be rejected too.
    assert!(ErrorCode::from_str("chk.manifest.hash").is_err());
    assert!(CheckId::from_str("ERR_LENGTH").is_err());
    assert!(CheckId::from_str("chk.nope").is_err());
}

#[test]
fn drift_guard_flags_an_injected_fixture_entry() {
    let mut json = json_check_ids();
    json.push("chk.injected.drift".to_owned());
    let (extra_json, extra_enum) = check_id_drift(&json);
    assert_eq!(
        extra_json.into_iter().collect::<Vec<_>>(),
        vec!["chk.injected.drift".to_owned()]
    );
    assert!(extra_enum.is_empty());
}

#[test]
fn drift_guard_flags_a_removed_fixture_entry() {
    let json: Vec<String> = json_check_ids()
        .into_iter()
        .filter(|c| c != "chk.time.window")
        .collect();
    let (extra_json, extra_enum) = check_id_drift(&json);
    assert!(extra_json.is_empty());
    assert_eq!(
        extra_enum.into_iter().collect::<Vec<_>>(),
        vec!["chk.time.window".to_owned()]
    );
}

#[test]
fn registry_fixture_sha256_is_pinned() {
    // Pinned digest of the hand-extracted QV-34 s9.2 list. Source: docs/34-test-vectors-conformance.md
    // section 9.2 (heading at line 337), which the source doc calls an "excerpt". Update deliberately.
    let digest = Sha256::digest(REGISTRY_TXT.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(
        hex,
        "5f0df762a92b01b076df2b0f40fcdbb3c37115dcd7fafeb431ffeb131405c8bf"
    );
}
