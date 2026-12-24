//! Pure-hash ballot & receipt helper tests cross-checked against candidate vectors.

use std::path::{Path, PathBuf};

use quietvote_core::adapter::dispatch;
use quietvote_core::ballot;
use quietvote_core::encoding::{hex_decode, hex_encode};
use quietvote_core::framed::{self, Kind};
use quietvote_core::qvjson;
use serde_json::{json, Value};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn hex32(s: &str) -> [u8; 32] {
    hex_decode(s).expect("hex").try_into().expect("32 bytes")
}

#[test]
fn derive_xi_matches_candidate_vector() {
    let raw = std::fs::read(root().join("test-vectors/v1/protocol/ballot/ballot-encrypt.json"))
        .expect("ballot-encrypt.json");
    let doc: Value = serde_json::from_slice(&raw).expect("JSON");
    let v0 = &doc["vectors"][0];
    assert_eq!(v0["id"], "ballot-derive-xi");

    let inp = &v0["input"];
    let ctx = hex32(inp["ctx_hex"].as_str().expect("ctx_hex"));
    let vnk = hex32(inp["voter_nonce_key_hex"].as_str().expect("vnk"));
    let rho = hex32(inp["rho_hex"].as_str().expect("rho"));
    let attempt: u64 = inp["attempt"]
        .as_str()
        .expect("attempt")
        .parse()
        .expect("u64");
    let selvec = hex32(inp["selvec_digest_hex"].as_str().expect("selvec"));

    let xi = ballot::derive_xi(&ctx, &vnk, &rho, attempt, &selvec).expect("derive_xi");
    assert_eq!(
        hex_encode(&xi),
        v0["expect"]["output"]["xi_hex"].as_str().expect("xi_hex")
    );
}

#[test]
fn selvec_ballot_code_and_binder_match_candidate_ballot_vector() {
    let raw = std::fs::read(root().join("test-vectors/v1/protocol/ballot/ballot-encrypt.json"))
        .expect("ballot-encrypt.json");
    let doc: Value = serde_json::from_slice(&raw).expect("JSON");
    let v0 = &doc["vectors"][0];
    let v1 = &doc["vectors"][1];
    assert_eq!(v1["id"], "ballot-yes-p-q");

    let ctx = hex32(v1["input"]["params"]["ctx_hex"].as_str().expect("ctx"));
    let voter_pk = hex32(v1["input"]["voter_pk_hex"].as_str().expect("voter_pk"));

    // budget (yes-no, L=1): [yes=1, no=0, ~ph1=0];
    // board (k-of-n, L=2): [p=1, q=1, r=0, s=0, t=0, ~ph1=0, ~ph2=0].
    let bits = [
        true, false, false, true, true, false, false, false, false, false,
    ];
    let sv = ballot::selvec_digest(&ctx, &bits).expect("selvec_digest");
    assert_eq!(
        hex_encode(&sv),
        v0["input"]["selvec_digest_hex"].as_str().expect("selvec")
    );

    let binder = ballot::binder_roll(&ctx, &voter_pk).expect("binder_roll");
    assert_eq!(
        hex_encode(&binder),
        v1["expect"]["output"]["binder_hex"]
            .as_str()
            .expect("binder")
    );

    let body_jcs = hex_decode(
        v1["expect"]["output"]["body_jcs_hex"]
            .as_str()
            .expect("body"),
    )
    .expect("hex");
    let body_val = qvjson::parse(&body_jcs).expect("parse body");
    let code = ballot::ballot_code(&ctx, &body_val).expect("ballot_code");
    assert_eq!(
        hex_encode(&code),
        v1["expect"]["output"]["ballot_code_hex"]
            .as_str()
            .expect("code")
    );

    // Cross-check sig_cast_msg matches framed H256("sig-cast"; ctx, code).
    let cast_msg = ballot::sig_cast_msg(&ctx, &code).expect("sig_cast_msg");
    let expected_cast = framed::tagged_hash("sig-cast", Kind::H256, &[&ctx, &code]).expect("hash");
    assert_eq!(cast_msg.as_slice(), expected_cast.digest.as_slice());
}

#[test]
fn reveal_digest_and_sig_spoil_match_private_audit_vector() {
    let raw = std::fs::read(root().join("test-vectors/v1/protocol/benaloh/private-audit.json"))
        .expect("private-audit.json");
    let doc: Value = serde_json::from_slice(&raw).expect("JSON");
    let v0 = &doc["vectors"][0];
    assert_eq!(v0["id"], "private-audit-reproduces");

    let ctx = hex32(v0["input"]["params"]["ctx_hex"].as_str().expect("ctx"));
    let reveal_json = v0["input"]["reveal"].to_string();
    let reveal_val = qvjson::parse(reveal_json.as_bytes()).expect("reveal QV-JSON");
    let rd = ballot::reveal_digest(&ctx, &reveal_val).expect("reveal_digest");
    assert_eq!(
        hex_encode(&rd),
        v0["input"]["envelope"]["reveal_digest"]
            .as_str()
            .expect("rd")
    );

    let code = hex32(
        v0["expect"]["output"]["ballot_code_hex"]
            .as_str()
            .expect("code"),
    );
    let spoil_msg = ballot::sig_spoil_msg(&ctx, &code, &rd).expect("sig_spoil_msg");
    let expected = framed::tagged_hash("sig-spoil", Kind::H256, &[&ctx, &code, &rd]).expect("hash");
    assert_eq!(spoil_msg.as_slice(), expected.digest.as_slice());
}

#[test]
fn manifest_hash_ctx_prefix_and_sig_record_match_vectors() {
    // 1. manifest_hash_unvalidated_keys against manifest-valid vector
    let mraw = std::fs::read(root().join("test-vectors/v1/protocol/manifest/manifest.json"))
        .expect("manifest.json");
    let mdoc: Value = serde_json::from_slice(&mraw).expect("JSON");
    let mv0 = &mdoc["vectors"][0];
    assert_eq!(mv0["id"], "manifest-valid");

    let manifest_val =
        qvjson::parse(mv0["input"]["manifest"].to_string().as_bytes()).expect("manifest QV-JSON");
    let (jcs_bytes, mh) =
        ballot::manifest_hash_unvalidated_keys(&manifest_val).expect("manifest_hash");
    assert_eq!(
        hex_encode(&jcs_bytes),
        mv0["expect"]["output"]["jcs_hex"].as_str().expect("jcs")
    );
    assert_eq!(
        hex_encode(&mh),
        mv0["expect"]["output"]["manifest_hash"]
            .as_str()
            .expect("mh")
    );

    // 2. ctx_prefix against tiny-yesno-3v expected-report.json
    let bundle_raw =
        std::fs::read(root().join("test-vectors/v1/elections/tiny-yesno-3v/bundle.json"))
            .expect("bundle.json");
    let bundle: Value = serde_json::from_slice(&bundle_raw).expect("bundle");
    let report_raw =
        std::fs::read(root().join("test-vectors/v1/elections/tiny-yesno-3v/expected-report.json"))
            .expect("expected-report.json");
    let report: Value = serde_json::from_slice(&report_raw).expect("report");

    let bundle_manifest =
        qvjson::parse(bundle["manifest"]["body"].to_string().as_bytes()).expect("bundle manifest");
    let (_, bundle_mh) =
        ballot::manifest_hash_unvalidated_keys(&bundle_manifest).expect("bundle mh");
    assert_eq!(
        hex_encode(&bundle_mh),
        bundle["manifest_hash"].as_str().expect("bundle mh hex")
    );

    let tally_body = bundle["log"]
        .as_array()
        .expect("log")
        .iter()
        .find(|e| e["entry"]["body"]["type"] == "tally")
        .expect("tally record")["entry"]["body"]
        .clone();
    let ctx = hex32(tally_body["ctx"].as_str().expect("ctx"));
    assert_eq!(
        ballot::ctx_prefix(&ctx),
        report["ctx_prefix"].as_str().expect("ctx_prefix")
    );

    // 3. sig_record_msg cross-checked against framed H256("sig-record"; scope, type, JCS(body))
    let tally_qv = qvjson::parse(tally_body.to_string().as_bytes()).expect("tally QV-JSON");
    let tally_jcs = qvjson::canonicalize(&tally_qv).expect("jcs");
    let rec_msg = ballot::sig_record_msg(&ctx, "tally", &tally_qv).expect("sig_record_msg");
    let expected_rec = framed::tagged_hash(
        "sig-record",
        Kind::H256,
        &[&ctx, b"tally", tally_jcs.as_bytes()],
    )
    .expect("tagged");
    assert_eq!(rec_msg.as_slice(), expected_rec.digest.as_slice());

    // Reject empty or non-ASCII record_type
    assert!(ballot::sig_record_msg(&ctx, "", &tally_qv).is_err());
    assert!(ballot::sig_record_msg(&ctx, "t\u{00e9}st", &tally_qv).is_err());
}

#[test]
fn adapter_ballot_encrypt_handles_xi_and_refuses_params() {
    let raw = std::fs::read(root().join("test-vectors/v1/protocol/ballot/ballot-encrypt.json"))
        .expect("ballot-encrypt.json");
    let doc: Value = serde_json::from_slice(&raw).expect("JSON");

    // Vector 0: pure hash-only xi derivation succeeds
    let req0 = qvjson::parse_transport(
        json!({"id": "v0", "op": "ballot.encrypt", "input": doc["vectors"][0]["input"]})
            .to_string()
            .as_bytes(),
    )
    .expect("req0");
    let resp0 = dispatch(&req0);
    assert_eq!(resp0["ok"], json!(true));
    assert_eq!(resp0["output"], doc["vectors"][0]["expect"]["output"]);

    // Vector 1: has "params" => MUST return ERR_UNSUPPORTED_OP (never fake crypto!)
    let req1 = qvjson::parse_transport(
        json!({"id": "v1", "op": "ballot.encrypt", "input": doc["vectors"][1]["input"]})
            .to_string()
            .as_bytes(),
    )
    .expect("req1");
    let resp1 = dispatch(&req1);
    assert_eq!(resp1["ok"], json!(false));
    assert_eq!(resp1["error"], json!("ERR_UNSUPPORTED_OP"));

    // Invalid attempt strings/types MUST return E_SCHEMA
    for bad_attempt in [
        json!(""),
        json!("-1"),
        json!("+0"),
        json!("abc"),
        json!(" 0"),
        json!("1.5"),
        json!("18446744073709551616"),
        json!(true),
        json!(-1),
        json!(null),
    ] {
        let mut bad_in = doc["vectors"][0]["input"].clone();
        bad_in["attempt"] = bad_attempt.clone();
        let req = qvjson::parse_transport(
            json!({"id": "bad", "op": "ballot.encrypt", "input": bad_in})
                .to_string()
                .as_bytes(),
        )
        .expect("req");
        let resp = dispatch(&req);
        assert_eq!(resp["ok"], json!(false), "{bad_attempt}");
        assert_eq!(resp["error"], json!("E_SCHEMA"), "{bad_attempt}");
    }
}
