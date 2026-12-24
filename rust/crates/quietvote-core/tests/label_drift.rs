//! Drift guard: `framed::LABELS` against the QV-16 s5.4 table.

use std::collections::BTreeSet;
use std::path::Path;

use quietvote_core::framed::LABELS;

fn spec() -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../docs/16-crypto-protocol.md");
    std::fs::read_to_string(path).expect("QV-16")
}

/// `(label, kind)` rows of the s5.4 table. Panics on any row it cannot read.
fn table(doc: &str) -> Vec<(String, String)> {
    let start = doc.find("\n### 5.4 Label registry").expect("s5.4 heading");
    let section = &doc[start..];
    let section = &section[..section.find("\n### 5.5 ").expect("s5.5 heading")];
    let mut rows = section.lines().filter(|l| l.starts_with('|'));
    assert!(rows
        .next()
        .expect("header")
        .starts_with("| Label | Function |"));
    assert!(rows.next().expect("rule").starts_with("|---"));
    rows.map(|row| {
        let cells: Vec<&str> = row.split('|').map(str::trim).collect();
        let label = cells[1]
            .strip_prefix('`')
            .and_then(|c| c.strip_suffix('`'))
            .expect("label cell");
        (label.to_owned(), cells[3].to_owned())
    })
    .collect()
}

fn matches_code(doc: &str) -> bool {
    let rows = table(doc);
    let code: BTreeSet<(String, String)> = LABELS
        .iter()
        .map(|&(name, kind)| (name.to_owned(), kind.as_str().to_owned()))
        .collect();
    // Lengths too, so a duplicated row cannot hide in the set.
    rows.len() == LABELS.len() && rows.into_iter().collect::<BTreeSet<_>>() == code
}

#[test]
fn labels_equal_the_specification_table() {
    assert!(matches_code(&spec()));
}

#[test]
fn guard_detects_mutated_rows() {
    let doc = spec();
    let row = doc
        .lines()
        .find(|l| l.starts_with("| `ballot-seed` |"))
        .expect("row")
        .to_owned();
    let mutants = [
        doc.replace(&row, &row.replace("| H512 |", "| H256 |")),
        doc.replace(&row, &row.replace("`ballot-seed`", "`ballot-seeds`")),
        doc.replace(&format!("{row}\n"), ""),
        doc.replace(&row, &format!("{row}\n{row}")),
        doc.replace(&row, &format!("{row}\n| `extra` | x | H256 | y |")),
    ];
    for (i, mutant) in mutants.iter().enumerate() {
        assert_ne!(*mutant, doc, "mutant {i} did not change the text");
        assert!(!matches_code(mutant), "mutant {i} not detected");
    }
}
