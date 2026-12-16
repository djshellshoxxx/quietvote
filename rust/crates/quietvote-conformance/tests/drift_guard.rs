//! Drift guards: typed enums in `quietvote-types` must match the copied fixtures.

use quietvote_types::{CheckId, ErrorCode};
use serde_json::Value;
use std::collections::BTreeSet;
use std::str::FromStr;

const ERROR_CODES_JSON: &[u8] = include_bytes!("../fixtures/vectors/schema/error-codes.json");
const CHECK_IDS_JSON: &[u8] = include_bytes!("../fixtures/vectors/schema/check-ids.json");
const REGISTRY_TXT: &str = include_str!("../fixtures/registry/qv34-s9.2-error-codes.txt");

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
    assert_eq!(json_set, enum_set);
    assert_eq!(json.len(), 14, "fixture check count changed; review drift");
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
fn drift_detector_flags_an_injected_extra_json_entry() {
    // Negative control: the comparison must notice a new code the enum lacks.
    let mut doc = parse_json(CHECK_IDS_JSON);
    doc["checks"]
        .as_array_mut()
        .expect("checks array")
        .push(Value::String("chk.injected.drift".to_owned()));
    let injected: BTreeSet<String> = doc["checks"]
        .as_array()
        .expect("checks array")
        .iter()
        .map(|v| v.as_str().expect("string").to_owned())
        .collect();
    let enum_set: BTreeSet<_> = enum_check_ids().into_iter().collect();
    assert_ne!(injected, enum_set);
}
