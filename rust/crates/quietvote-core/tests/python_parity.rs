//! The Python and Rust adapters give equal answers on every vector the Rust
//! adapter supports. Needs `python3`; it fails, not skips, without it.

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use serde_json::{json, Value};

const HELLO: &str = r#"{"hello":"qv-conformance","format_version":1,"protocol_version":"qv1"}"#;

fn answers(mut command: Command, input: String) -> Vec<Value> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("spawn adapter");
    let mut stdin = child.stdin.take().expect("stdin");
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()).expect("write"));
    let out = child.wait_with_output().expect("output");
    writer.join().expect("writer");
    assert!(out.status.success());
    String::from_utf8(out.stdout)
        .expect("UTF-8")
        .lines()
        .skip(1)
        .map(|l| serde_json::from_str(l).expect("JSON"))
        .collect()
}

#[test]
fn equal_answers_on_supported_vectors() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let tree = root.join("test-vectors/v1");
    let mut input = format!("{HELLO}\n");
    for file in [
        "primitives/hash/sha256.json",
        "primitives/hash/sha512.json",
        "primitives/hash/tagged-hash.json",
        "primitives/encoding/canonical-json.json",
        "protocol/rules/rules.json",
        "protocol/ballot/ballot-encrypt.json",
    ] {
        let doc: Value =
            serde_json::from_slice(&std::fs::read(tree.join(file)).expect("read")).expect("JSON");
        for v in doc["vectors"].as_array().expect("vectors") {
            let request = json!({"id": v["id"], "op": doc["operation"], "input": v["input"]});
            input.push_str(&format!("{request}\n"));
        }
    }
    let rust = answers(
        Command::new(env!("CARGO_BIN_EXE_qv-rs-adapter")),
        input.clone(),
    );
    let mut python = Command::new("python3");
    python
        .args(["-I", "-B", "-c"])
        .arg(
            "import sys; sys.path.insert(0, sys.argv[1]); \
             from qv_verifier.adapter import main_adapter; sys.exit(main_adapter(sys.argv[2]))",
        )
        .arg(root.join("verifier-py"))
        .arg(&tree);
    let python = answers(python, input);
    assert_eq!((rust.len(), python.len()), (75, 75));
    let mut compared = 0;
    for (r, p) in rust.iter().zip(&python) {
        assert_eq!(r["id"], p["id"]);
        if r["error"] != "ERR_UNSUPPORTED_OP" {
            assert_eq!(r, p);
            compared += 1;
        }
    }
    assert_eq!(compared, 56);
}
