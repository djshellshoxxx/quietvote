//! The committed subset manifest must agree with the full upstream manifest digest-for-digest.

use quietvote_conformance::parse_manifest;
use std::path::Path;

#[test]
fn subset_digests_equal_upstream_digests() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/vectors");
    let upstream = parse_manifest(&std::fs::read(dir.join("MANIFEST.json")).expect("upstream"))
        .expect("upstream parses");
    let subset = parse_manifest(&std::fs::read(dir.join("MANIFEST.subset.json")).expect("subset"))
        .expect("subset parses");
    assert!(!subset.entries().is_empty());
    for e in subset.entries() {
        let up = upstream
            .entries()
            .iter()
            .find(|u| u.path == e.path)
            .unwrap_or_else(|| panic!("{} not in upstream manifest", e.path));
        assert_eq!(up.sha256, e.sha256, "digest drift for {}", e.path);
    }
}
