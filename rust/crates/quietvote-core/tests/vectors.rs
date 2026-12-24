//! Known answers from the candidate vectors. Counts are exact so that a vector
//! that is added, removed or silently skipped fails the test.

use std::path::{Path, PathBuf};

use quietvote_core::encoding::{hex_decode, hex_encode, u32_be};
use quietvote_core::framed::{self, Kind};
use quietvote_core::{merkle, qvjson, CoreError, Unsupported};
use serde_json::Value;

fn tree() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../test-vectors/v1")
}

fn vectors(rel: &str) -> Vec<Value> {
    let raw = std::fs::read(tree().join(rel)).expect("vector file");
    let doc: Value = serde_json::from_slice(&raw).expect("vector JSON");
    doc["vectors"].as_array().expect("vectors").clone()
}

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().expect("string")
}

fn fields(input: &Value, key: &str) -> Vec<Vec<u8>> {
    input[key]
        .as_array()
        .expect("array")
        .iter()
        .map(|f| hex_decode(f.as_str().expect("hex string")).expect("hex"))
        .collect()
}

#[test]
fn sha_known_answers() {
    let mut counts = [0usize; 2];
    for (slot, file) in ["primitives/hash/sha256.json", "primitives/hash/sha512.json"]
        .into_iter()
        .enumerate()
    {
        for v in vectors(file) {
            let msg = hex_decode(s(&v["input"], "msg_hex")).expect("hex");
            let digest = match slot {
                0 => hex_encode(&framed::sha256(&msg)),
                _ => hex_encode(&framed::sha512(&msg)),
            };
            assert_eq!(
                digest,
                s(&v["expect"]["output"], "digest_hex"),
                "{}",
                v["id"]
            );
            counts[slot] += 1;
        }
    }
    assert_eq!(counts, [3, 2]);
}

#[test]
fn tagged_hash_known_answers() {
    let (mut hashed, mut preimage_only, mut rejected) = (0, 0, 0);
    for v in vectors("primitives/hash/tagged-hash.json") {
        let (input, expect) = (&v["input"], &v["expect"]);
        let label = s(input, "label");
        let owned = fields(input, "fields_hex");
        let mut slices: Vec<&[u8]> = owned.iter().map(Vec::as_slice).collect();
        if expect["ok"] == false {
            let error = framed::tagged_hash(label, Kind::H256, &slices).expect_err("reject");
            assert_eq!(error.wire_code(), s(expect, "error"));
            rejected += 1;
            continue;
        }
        let kind = framed::label_kind(label).expect("registered");
        assert_eq!(kind.as_str(), s(input, "kind"), "{}", v["id"]);
        let output = &expect["output"];
        match kind {
            Kind::H256 | Kind::H512 => {
                let got = framed::tagged_hash(label, kind, &slices).expect("hash");
                assert_eq!(hex_encode(&got.preimage), s(output, "preimage_hex"));
                assert_eq!(hex_encode(&got.digest), s(output, "digest_hex"));
                hashed += 1;
            }
            Kind::Hs | Kind::HsNz => {
                assert_eq!(
                    framed::tagged_hash(label, kind, &slices),
                    Err(CoreError::Unsupported(Unsupported::HashToScalar))
                );
                // The framing is still checkable; the scalar is not.
                let counter = u32_be(0);
                if kind == Kind::HsNz {
                    assert_eq!(s(output, "counter_field_hex"), hex_encode(&counter));
                    slices.push(&counter);
                }
                let pre = framed::frame(label, &slices).expect("frame");
                assert_eq!(hex_encode(&pre), s(output, "preimage_hex"), "{}", v["id"]);
                preimage_only += 1;
            }
        }
    }
    assert_eq!((hashed, preimage_only, rejected), (16, 17, 1));
    assert_eq!(framed::LABELS.len(), 30);
}

#[test]
fn canonical_json_known_answers() {
    let (mut accepted, mut rejected, mut unsupported) = (0, 0, Vec::new());
    for v in vectors("primitives/encoding/canonical-json.json") {
        let expect = &v["expect"];
        let got = qvjson::parse(s(&v["input"], "text").as_bytes())
            .and_then(|value| qvjson::canonicalize(&value));
        match got {
            Ok(canonical) => {
                assert_eq!(canonical, s(&expect["output"], "canonical"), "{}", v["id"]);
                accepted += 1;
            }
            Err(CoreError::Unsupported(Unsupported::UnprovenNfc)) => {
                unsupported.push(s(&v, "id").to_owned());
            }
            Err(error) => {
                assert_eq!(error.wire_code(), s(expect, "error"), "{}", v["id"]);
                rejected += 1;
            }
        }
    }
    assert_eq!((accepted, rejected), (11, 11));
    assert_eq!(unsupported, ["reject-non-nfc"]);
}

#[test]
fn roll_hashing_known_answers() {
    let (mut accepted, mut rejected, mut unchecked) = (0, 0, Vec::new());
    for v in vectors("protocol/board/roll-merkle.json") {
        let keys = fields(&v["input"], "voter_pks");
        let expect = &v["expect"];
        match merkle::roll_hashes_unchecked_keys(&keys) {
            Ok((root, leaves)) if expect["ok"] == true => {
                assert_eq!(hex_encode(&root), s(&expect["output"], "root_hex"));
                let leaves: Vec<String> = leaves.iter().map(|h| hex_encode(h)).collect();
                assert_eq!(serde_json::json!(leaves), expect["output"]["leaf_hashes"]);
                accepted += 1;
            }
            // Key validity needs group arithmetic, which this crate lacks.
            Ok(_) => unchecked.push(s(&v, "id").to_owned()),
            Err(error) => {
                assert_eq!(error.wire_code(), s(expect, "error"), "{}", v["id"]);
                rejected += 1;
            }
        }
    }
    assert_eq!((accepted, rejected), (5, 2));
    assert_eq!(unchecked, ["roll-small-order-key"]);
}
