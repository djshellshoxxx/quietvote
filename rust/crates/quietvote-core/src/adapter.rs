//! QV-34 s10.2 JSON Lines adapter over the hash-only operations.
//!
//! No operation here reads files or the network. Everything outside the table
//! in `dispatch_op` answers `ERR_UNSUPPORTED_OP`.

use std::collections::BTreeMap;
use std::io::{self, BufRead, Read, Write};

use serde_json::{json, Value as Out};

use crate::ballot;
use crate::encoding::{hex_decode, hex_encode};
use crate::framed::{self, Kind};
use crate::qvjson::{self, Value};
use crate::rules;
use crate::{CoreError, Unsupported};

pub const MAX_REQUEST_BYTES: usize = 1 << 20;
pub const MAX_RESPONSE_BYTES: usize = 4 << 20;
pub const IMPL_NAME: &str = "rs-qv-core";

type Object = BTreeMap<String, Value>;

fn text<'a>(input: &'a Object, key: &str) -> Result<&'a str, CoreError> {
    input
        .get(key)
        .and_then(Value::as_str)
        .ok_or(CoreError::Schema("expected a string field"))
}

fn hex32(input: &Object, key: &str) -> Result<[u8; 32], CoreError> {
    let raw = hex_decode(text(input, key)?)?;
    raw.try_into()
        .map_err(|_| CoreError::Schema("expected 32-byte lower-case hex field"))
}

fn parse_attempt(val: &Value) -> Result<u64, CoreError> {
    match val {
        Value::String(s) => {
            if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
                return Err(CoreError::Schema("attempt must be a decimal string"));
            }
            s.parse::<u64>()
                .map_err(|_| CoreError::Schema("attempt exceeds u64"))
        }
        Value::Int(n) => {
            u64::try_from(*n).map_err(|_| CoreError::Schema("attempt must be non-negative"))
        }
        _ => Err(CoreError::Schema("attempt must be a decimal string")),
    }
}

fn ballot_encrypt(input: &Object) -> Result<Out, CoreError> {
    // Full encrypted ballot construction requires ristretto255 + Ed25519; never fake it.
    if input.contains_key("params") {
        return Err(CoreError::Unsupported(Unsupported::Operation));
    }
    const REQUIRED: &[&str] = &[
        "ctx_hex",
        "voter_nonce_key_hex",
        "rho_hex",
        "attempt",
        "selvec_digest_hex",
    ];
    if input.len() != REQUIRED.len() || !REQUIRED.iter().all(|k| input.contains_key(*k)) {
        return Err(CoreError::Schema(
            "unexpected or missing xi derivation field",
        ));
    }
    let ctx = hex32(input, "ctx_hex")?;
    let vnk = hex32(input, "voter_nonce_key_hex")?;
    let rho = hex32(input, "rho_hex")?;
    let attempt = parse_attempt(
        input
            .get("attempt")
            .ok_or(CoreError::Schema("missing attempt"))?,
    )?;
    let selvec = hex32(input, "selvec_digest_hex")?;
    let xi = ballot::derive_xi(&ctx, &vnk, &rho, attempt, &selvec)?;
    Ok(json!({ "xi_hex": hex_encode(&xi) }))
}

fn dispatch_op(op: &str, input: &Object) -> Result<Out, CoreError> {
    match op {
        "hash.sha256" => {
            let msg = hex_decode(text(input, "msg_hex")?)?;
            Ok(json!({ "digest_hex": hex_encode(&framed::sha256(&msg)) }))
        }
        "hash.sha512" => {
            let msg = hex_decode(text(input, "msg_hex")?)?;
            Ok(json!({ "digest_hex": hex_encode(&framed::sha512(&msg)) }))
        }
        "hash.tagged" => tagged(input),
        "enc.canon_json" => {
            let value = qvjson::parse(text(input, "text")?.as_bytes())?;
            Ok(json!({ "canonical": qvjson::canonicalize(&value)? }))
        }
        "rules.evaluate" => Ok(json!({ "result": rules::evaluate_input(input)?.to_json() })),
        "ballot.encrypt" => ballot_encrypt(input),
        _ => Err(CoreError::Unsupported(Unsupported::Operation)),
    }
}

fn tagged(input: &Object) -> Result<Out, CoreError> {
    let label = text(input, "label")?;
    let requested = text(input, "kind")?;
    let Some(Value::Array(items)) = input.get("fields_hex") else {
        return Err(CoreError::Schema("fields_hex must be an array"));
    };
    let fields = items
        .iter()
        .map(|item| {
            let hex = item
                .as_str()
                .ok_or(CoreError::Schema("field not a string"))?;
            hex_decode(hex)
        })
        .collect::<Result<Vec<_>, _>>()?;
    let kind = framed::label_kind(label)?;
    if kind.as_str() != requested {
        return Err(CoreError::Domain("label has another output kind"));
    }
    if matches!(kind, Kind::Hs | Kind::HsNz) {
        return Err(CoreError::Unsupported(Unsupported::HashToScalar));
    }
    let slices: Vec<&[u8]> = fields.iter().map(Vec::as_slice).collect();
    let out = framed::tagged_hash(label, kind, &slices)?;
    Ok(json!({
        "preimage_hex": hex_encode(&out.preimage),
        "digest_hex": hex_encode(&out.digest),
    }))
}

fn valid_op_name(op: &str) -> bool {
    op.len() <= 128
        && op.starts_with(|c: char| c.is_ascii_lowercase())
        && op
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_.-".contains(&b))
}

/// Answer one parsed request.
pub fn dispatch(request: &Value) -> Out {
    let map = match request {
        Value::Object(map) => Some(map),
        _ => None,
    };
    let id = map
        .and_then(|m| m.get("id"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.chars().count() <= 256);
    let shaped = map.filter(|m| m.len() == 3).and_then(|m| {
        let op = m.get("op")?.as_str().filter(|op| valid_op_name(op))?;
        match m.get("input")? {
            Value::Object(input) => Some((op, input)),
            _ => None,
        }
    });
    let result = match (id, shaped) {
        (Some(_), Some((op, input))) => dispatch_op(op, input),
        _ => Err(CoreError::Schema("malformed request")),
    };
    let mut response = match result {
        Ok(output) => json!({ "ok": true, "output": output }),
        Err(error) => json!({ "ok": false, "error": error.wire_code() }),
    };
    if let Some(id) = id {
        if let Some(obj) = response.as_object_mut() {
            obj.insert("id".to_owned(), json!(id));
        }
    }
    response
}

fn send(sink: &mut impl Write, response: &Out) -> io::Result<()> {
    let mut raw = response.to_string();
    if raw.len() > MAX_RESPONSE_BYTES {
        let mut short = json!({ "ok": false, "error": "ERR_RESPONSE_TOO_LARGE" });
        if let Some(id) = response.get("id") {
            if let Some(obj) = short.as_object_mut() {
                obj.insert("id".to_owned(), id.clone());
            }
        }
        raw = short.to_string();
    }
    raw.push('\n');
    sink.write_all(raw.as_bytes())?;
    sink.flush()
}

fn is_hello(value: &Value) -> bool {
    let expected = [
        ("hello", Value::String("qv-conformance".to_owned())),
        ("format_version", Value::Int(1)),
        ("protocol_version", Value::String("qv1".to_owned())),
    ];
    matches!(value, Value::Object(m)
        if m.len() == expected.len() && expected.iter().all(|(k, v)| m.get(*k) == Some(v)))
}

/// Serve until EOF and return the process exit code. Oversized framing or a bad
/// handshake ends the session.
pub fn serve(mut source: impl BufRead, mut sink: impl Write) -> io::Result<u8> {
    let mut ready = false;
    let mut line = Vec::new();
    loop {
        line.clear();
        (&mut source)
            .take(MAX_REQUEST_BYTES as u64 + 1)
            .read_until(b'\n', &mut line)?;
        if line.is_empty() {
            return Ok(if ready { 0 } else { 2 });
        }
        if line.len() > MAX_REQUEST_BYTES {
            send(
                &mut sink,
                &json!({ "ok": false, "error": "ERR_REQUEST_TOO_LARGE" }),
            )?;
            return Ok(2);
        }
        let Ok(value) = qvjson::parse_transport(&line) else {
            send(&mut sink, &json!({ "ok": false, "error": "E_PARSE" }))?;
            if ready {
                continue;
            }
            return Ok(2);
        };
        if ready {
            send(&mut sink, &dispatch(&value))?;
        } else if is_hello(&value) {
            // No profile is claimed: no QV-34 profile can be passed in full.
            send(
                &mut sink,
                &json!({
                    "impl": IMPL_NAME,
                    "version": env!("CARGO_PKG_VERSION"),
                    "protocol_versions": ["qv1"],
                    "profiles": [],
                }),
            )?;
            ready = true;
        } else {
            send(&mut sink, &json!({ "ok": false, "error": "ERR_PROTOCOL" }))?;
            return Ok(2);
        }
    }
}
