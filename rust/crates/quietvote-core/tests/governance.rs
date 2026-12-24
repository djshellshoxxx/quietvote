//! Pure hash-only governance rule-history structural validation tests.
//!
//! Nothing here verifies Ed25519 signatures or prime-subgroup key validity.
//! The three crypto-only negative cases (`small-order-identity`,
//! `small-order-steward`, `signature-flipped`) are explicitly asserted to be
//! unchecked by the unsigned structure verifier.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use quietvote_core::encoding::{hex_decode, hex_encode};
use quietvote_core::governance::{
    self, verify_rule_history_signatures_not_checked, GovernanceError, RuleHistoryPins,
};
use quietvote_core::qvjson;
use serde_json::Value;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn hex32(s: &str) -> [u8; 32] {
    hex_decode(s).expect("hex").try_into().expect("32 bytes")
}

#[test]
fn genesis_hashes_match_governance_vectors() {
    let raw = std::fs::read(root().join("conformance/governance/v1/cases.json"))
        .expect("governance cases.json");
    let doc: Value = serde_json::from_slice(&raw).expect("JSON");
    let genesis_case = &doc["cases"][0];
    assert_eq!(genesis_case["id"], "genesis");

    let body_json = genesis_case["input"]["rules"][0]["body"].to_string();
    let body = qvjson::parse(body_json.as_bytes()).expect("body QV-JSON");
    let identity_key = hex32(
        genesis_case["trust"]["identityKey"]
            .as_str()
            .expect("identityKey"),
    );

    let gid = governance::group_id_unchecked_key(&identity_key).expect("group_id");
    assert_eq!(
        hex_encode(&gid),
        genesis_case["input"]["rules"][0]["body"]["group_id"]
            .as_str()
            .expect("group_id")
    );

    let rh = governance::rules_hash_from_body(&body).expect("rules_hash");
    assert_eq!(
        hex_encode(&rh),
        doc["hashes"]["genesis_rules_hash"]
            .as_str()
            .expect("genesis_rules_hash")
    );

    let sd = governance::signature_digest_from_body(&body, &gid).expect("signature_digest");
    assert_eq!(
        hex_encode(&sd),
        doc["hashes"]["genesis_signature_digest"]
            .as_str()
            .expect("genesis_signature_digest")
    );
}

#[test]
fn all_64_governance_conformance_cases_match_structural_boundary() {
    let raw = std::fs::read(root().join("conformance/governance/v1/cases.json"))
        .expect("governance cases.json");
    let doc: Value = serde_json::from_slice(&raw).expect("JSON");
    let cases = doc["cases"].as_array().expect("cases");
    assert_eq!(cases.len(), 64);

    let mut valid_count = 0usize;
    let mut exact_rejected_count = 0usize;
    let mut crypto_differing = BTreeSet::new();
    let mut crypto_unchecked = BTreeSet::new();

    for case in cases {
        let id = case["id"].as_str().expect("id");
        let status = case["status"].as_str().expect("status");
        let pins = RuleHistoryPins {
            identity_key: hex32(case["trust"]["identityKey"].as_str().expect("id key")),
            genesis_rules_hash: hex32(
                case["trust"]["genesisRulesHash"]
                    .as_str()
                    .expect("genesis hash"),
            ),
        };
        let input_bytes = case["input"].to_string().into_bytes();
        let res = verify_rule_history_signatures_not_checked(&input_bytes, &pins);

        if status == "VERIFIED" || status == "INCOMPLETE" {
            let history = res.unwrap_or_else(|e| panic!("{id}: expected structural ok, got {e}"));
            assert!(!history.versions.is_empty(), "{id}");
            assert_eq!(history.identity_key, pins.identity_key, "{id}");
            assert_eq!(
                history.versions[0].rules_hash, pins.genesis_rules_hash,
                "{id}"
            );
            for (idx, ver) in history.versions.iter().enumerate() {
                assert_eq!(ver.version, (idx + 1) as u64, "{id}");
                if idx > 0 {
                    assert_eq!(
                        ver.prev_rules_hash,
                        Some(history.versions[idx - 1].rules_hash),
                        "{id}"
                    );
                }
            }
            valid_count += 1;
        } else {
            assert_eq!(status, "INVALID", "{id}");
            let want_code = case["code"].as_str().expect("code");
            match res {
                Err(err) if err.wire_code() == want_code => {
                    exact_rejected_count += 1;
                }
                Err(err) => {
                    // Without Ed25519 subgroup checks, small-order-steward passes body
                    // schema and is rejected later by signer-set membership (E_RULES_SIG).
                    assert_eq!(
                        id, "small-order-steward",
                        "{id}: got {err:?}, want {want_code}"
                    );
                    assert_eq!(err.wire_code(), "E_RULES_SIG");
                    crypto_differing.insert(id.to_owned());
                }
                Ok(_) => {
                    // Without Ed25519 signature verification, signature-flipped is not rejected.
                    crypto_unchecked.insert(id.to_owned());
                }
            }
        }
    }

    assert_eq!(valid_count, 6);
    assert_eq!(exact_rejected_count, 56);
    assert_eq!(
        crypto_differing,
        BTreeSet::from(["small-order-steward".to_owned()])
    );
    assert_eq!(
        crypto_unchecked,
        BTreeSet::from(["signature-flipped".to_owned()])
    );
}

#[test]
fn protocol_governance_fixtures_valid_and_invalid() {
    let base = root().join("protocol/fixtures/governance-rules");
    let genesis_cases: Value = serde_json::from_slice(
        &std::fs::read(root().join("conformance/governance/v1/cases.json")).expect("cases"),
    )
    .expect("JSON");
    let pins = RuleHistoryPins {
        identity_key: hex32(
            genesis_cases["cases"][0]["trust"]["identityKey"]
                .as_str()
                .expect("key"),
        ),
        genesis_rules_hash: hex32(
            genesis_cases["hashes"]["genesis_rules_hash"]
                .as_str()
                .expect("hash"),
        ),
    };

    let mut valid_checked = 0usize;
    for entry in std::fs::read_dir(base.join("valid")).expect("valid dir") {
        let path = entry.expect("entry").path();
        let name = path.file_name().expect("name").to_string_lossy();
        if !name.ends_with(".json") || name.ends_with(".expect.json") {
            continue;
        }
        let raw = std::fs::read(&path).expect("read");
        let got = verify_rule_history_signatures_not_checked(&raw, &pins)
            .unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(!got.versions.is_empty(), "{name}");
        valid_checked += 1;
    }
    assert_eq!(valid_checked, 6);

    let mut invalid_checked = 0usize;
    for entry in std::fs::read_dir(base.join("invalid")).expect("invalid dir") {
        let path = entry.expect("entry").path();
        let name = path.file_name().expect("name").to_string_lossy();
        if !name.ends_with(".json") || name.ends_with(".expect.json") {
            continue;
        }
        let raw = std::fs::read(&path).expect("read");
        let err = verify_rule_history_signatures_not_checked(&raw, &pins)
            .expect_err(&format!("{name} must be rejected"));
        let expect_path = path.with_extension("expect.json");
        let expect_doc: Value =
            serde_json::from_slice(&std::fs::read(&expect_path).expect("expect")).expect("JSON");
        if let Some(code) = expect_doc["code"].as_str() {
            assert_eq!(err.wire_code(), code, "{name}: {err:?}");
        }
        invalid_checked += 1;
    }
    assert_eq!(invalid_checked, 19);
}

#[test]
fn oversize_and_hostile_governance_inputs_fail_closed() {
    let pins = RuleHistoryPins {
        identity_key: [0u8; 32],
        genesis_rules_hash: [0u8; 32],
    };
    let huge = vec![b' '; governance::MAX_EXPORT_BYTES + 1];
    assert!(matches!(
        verify_rule_history_signatures_not_checked(&huge, &pins),
        Err(GovernanceError::Bound(_))
    ));
    for bad in [
        &b""[..],
        b"{}",
        b"null",
        b"{\"format\":\"qv-governance-export/1\",\"rules\":null}",
    ] {
        assert!(verify_rule_history_signatures_not_checked(bad, &pins).is_err());
    }
}
