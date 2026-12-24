//! The adapter binary over every candidate vector that carries an operation.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use quietvote_core::adapter::MAX_REQUEST_BYTES;
use serde_json::{json, Value};

const HELLO: &str = r#"{"hello":"qv-conformance","format_version":1,"protocol_version":"qv1"}"#;

fn run(input: &[u8]) -> (i32, Vec<Value>) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_qv-rs-adapter"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("spawn adapter");
    let mut stdin = child.stdin.take().expect("stdin");
    let input = input.to_vec();
    // A write error is expected when the adapter ends the session early.
    let writer = std::thread::spawn(move || drop(stdin.write_all(&input)));
    let out = child.wait_with_output().expect("adapter output");
    writer.join().expect("writer");
    let lines = String::from_utf8(out.stdout)
        .expect("UTF-8")
        .lines()
        .map(|l| serde_json::from_str(l).expect("response JSON"))
        .collect();
    (out.status.code().expect("exit code"), lines)
}

fn session(lines: &[String]) -> Vec<Value> {
    let input = format!("{HELLO}\n{}\n", lines.join("\n"));
    let (code, mut out) = run(input.as_bytes());
    assert_eq!(code, 0);
    out.remove(0);
    out
}

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).expect("directory") {
        let path = entry.expect("entry").path();
        if path.is_dir() {
            files(&path, out);
        } else if path.extension().is_some_and(|e| e == "json") {
            out.push(path);
        }
    }
}

#[test]
fn every_operation_vector() {
    let mut paths = Vec::new();
    files(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../test-vectors/v1"),
        &mut paths,
    );
    paths.sort();
    let (mut requests, mut expected) = (Vec::new(), Vec::new());
    for path in paths {
        let doc: Value = serde_json::from_slice(&std::fs::read(path).expect("read")).expect("JSON");
        let Some(op) = doc["operation"].as_str() else {
            continue;
        };
        for v in doc["vectors"].as_array().expect("vectors") {
            let request = json!({"id": v["id"], "op": op, "input": v["input"]}).to_string();
            // Larger log vectors exceed the line bound; the op is unsupported anyway.
            let request = if request.len() < MAX_REQUEST_BYTES {
                request
            } else {
                assert_eq!(op, "log.verify_election");
                json!({"id": v["id"], "op": op, "input": {}}).to_string()
            };
            requests.push(request);
            expected.push((op.to_owned(), v.clone()));
        }
    }
    assert_eq!(requests.len(), 258);
    let responses = session(&requests);
    assert_eq!(responses.len(), 258);

    let mut matched = BTreeMap::new();
    let mut unsupported = 0;
    for (response, (op, v)) in responses.iter().zip(&expected) {
        assert_eq!(response["id"], v["id"]);
        if response["error"] == "ERR_UNSUPPORTED_OP" {
            unsupported += 1;
            continue;
        }
        let expect = &v["expect"];
        for key in ["ok", "output", "error"] {
            assert_eq!(response.get(key), expect.get(key), "{op} {}", v["id"]);
        }
        *matched.entry(op.as_str()).or_insert(0) += 1;
    }
    let want = BTreeMap::from([
        ("ballot.encrypt", 1),
        ("enc.canon_json", 22),
        ("hash.sha256", 3),
        ("hash.sha512", 2),
        ("hash.tagged", 17),
        ("rules.evaluate", 11),
    ]);
    assert_eq!(matched, want);
    assert_eq!(unsupported, 258 - 56);
}

#[test]
fn malformed_requests_and_handshake() {
    let out = session(&[
        "not json".to_owned(),
        r#"{"id":"a","op":"hash.sha256","input":{"msg_hex":"AA"}}"#.to_owned(),
        r#"{"id":"b","op":"hash.sha256","input":{}}"#.to_owned(),
        r#"{"id":"c","op":"hash.sha256","input":{},"x":1}"#.to_owned(),
        r#"{"id":"d","op":"BAD","input":{}}"#.to_owned(),
        r#"{"op":"hash.sha256","input":{}}"#.to_owned(),
        r#"{"id":"e","id":"f","op":"hash.sha256","input":{}}"#.to_owned(),
        r#"{"id":"g","op":"verify.election","input":{"path":"../../etc/passwd"}}"#.to_owned(),
        "[".repeat(100_000),
    ]);
    let errors: Vec<&str> = out
        .iter()
        .map(|r| r["error"].as_str().expect("error"))
        .collect();
    assert_eq!(
        errors,
        [
            "E_PARSE",
            "E_PARSE",
            "E_SCHEMA",
            "E_SCHEMA",
            "E_SCHEMA",
            "E_SCHEMA",
            "E_PARSE",
            "ERR_UNSUPPORTED_OP",
            "E_PARSE",
        ]
    );

    let (code, out) = run(format!("{HELLO}\n").as_bytes());
    assert_eq!((code, &out[0]["profiles"]), (0, &json!([])));
    for bad in [
        &br#"{"hello":"qv-conformance","format_version":2,"protocol_version":"qv1"}"#[..],
        b"nope",
        b"",
    ] {
        assert_eq!(run(bad).0, 2);
    }
    let long = [HELLO.as_bytes(), b"\n", &vec![b'a'; MAX_REQUEST_BYTES + 1]].concat();
    let (code, out) = run(&long);
    assert_eq!(code, 2);
    assert_eq!(out[1]["error"], "ERR_REQUEST_TOO_LARGE");
}
