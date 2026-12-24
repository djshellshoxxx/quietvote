//! Exact-integer outcome evaluation tests (QV-16 s5.19.3, QV-03 s7, ADR-027/N-27).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use quietvote_core::qvjson::{self, Value as QvValue, MAX_SAFE_INTEGER};
use quietvote_core::rules::{
    self, Contest, Method, Outcome, Quorum, ThresholdBasis, ThresholdRule, TieBreak,
};
use quietvote_core::CoreError;
use serde_json::{json, Value};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn to_qv(v: &Value) -> QvValue {
    qvjson::parse_transport(v.to_string().as_bytes()).expect("transport QV-JSON")
}

#[test]
fn all_candidate_rules_vectors_match() {
    let raw = std::fs::read(root().join("test-vectors/v1/protocol/rules/rules.json"))
        .expect("rules.json");
    let doc: Value = serde_json::from_slice(&raw).expect("JSON");
    let vecs = doc["vectors"].as_array().expect("vectors");
    assert_eq!(vecs.len(), 11);

    for v in vecs {
        let id = v["id"].as_str().expect("id");
        let QvValue::Object(input) = to_qv(&v["input"]) else {
            panic!("{id}: input not object");
        };
        let got = rules::evaluate_input(&input).unwrap_or_else(|e| panic!("{id}: {e}"));
        let got_json = got.to_json();
        assert_eq!(got_json, v["expect"]["output"]["result"], "{id}");
    }
}

#[test]
fn adopted_manifest_policy_rules_cases_match() {
    let raw =
        std::fs::read(root().join("packages/protocol/test/fixtures/adopted-manifest-policy.json"))
            .expect("adopted-manifest-policy.json");
    let doc: Value = serde_json::from_slice(&raw).expect("JSON");
    let cases = doc["rules_cases"].as_array().expect("rules_cases");
    assert_eq!(cases.len(), 7);

    let bundle_raw =
        std::fs::read(root().join("test-vectors/v1/elections/tiny-yesno-3v/bundle.json"))
            .expect("bundle.json");
    let bundle: Value = serde_json::from_slice(&bundle_raw).expect("bundle JSON");
    let base_contest = &bundle["manifest"]["body"]["contests"][0];

    for row in cases {
        let id = row["id"].as_str().expect("id");
        let mut contest = base_contest.clone();
        contest["rule"]["basis"] = row["basis"].clone();
        let input_json = json!({
            "manifest_quorum": row["quorum"],
            "contest": contest,
            "counts": row["counts"],
            "participation": row["participation"],
            "roll_size": row["roll_size"],
        });
        let QvValue::Object(input) = to_qv(&input_json) else {
            panic!("{id}: object");
        };
        let res = rules::evaluate_input(&input).unwrap_or_else(|e| panic!("{id}: {e}"));
        assert_eq!(res.to_json()["outcome"], row["outcome"], "{id}");
    }
}

#[test]
fn reserved_roll_threshold_rejected_before_quorum_check() {
    // ADR-027 / N-27: unsupported yes-no threshold basis MUST fail with E_RULES
    // even when quorum is unmet.
    let input_json = json!({
        "manifest_quorum": { "type": "fraction", "basis": "roll", "num": 1, "den": 2 },
        "contest": {
            "id": "budget",
            "title": "Adopt?",
            "method": "yes-no",
            "options": [
                { "id": "yes", "label": "YES" },
                { "id": "no", "label": "NO" }
            ],
            "selection_limit": 1,
            "min_selections": 0,
            "rule": {
                "type": "threshold",
                "num": 1,
                "den": 2,
                "basis": "roll",
                "strict": true
            },
            "tie_break": { "type": "status-quo", "option": "no" }
        },
        "counts": { "yes": 1, "no": 0 },
        "participation": 1,
        "roll_size": 100
    });
    let QvValue::Object(input) = to_qv(&input_json) else {
        panic!("object");
    };
    let err = rules::evaluate_input(&input).expect_err("must reject roll basis");
    assert_eq!(err.wire_code(), "E_RULES");
}

#[test]
fn yes_no_strict_vs_inclusive_and_tie_breaks() {
    let make = |num, den, basis, strict, tie_break| Contest {
        id: "budget".to_owned(),
        method: Method::YesNo,
        option_ids: vec!["yes".to_owned(), "no".to_owned()],
        selection_limit: Some(1),
        winners: None,
        rule: Some(ThresholdRule {
            num,
            den,
            basis,
            strict,
        }),
        tie_break,
    };

    // Lexicographic tie-break on yes-no: "no" < "yes" => rejected with tie-break.
    let c = make(1, 2, ThresholdBasis::YesNo, true, TieBreak::Lexicographic);
    let counts = BTreeMap::from([("yes".to_owned(), 5), ("no".to_owned(), 5)]);
    let res = rules::evaluate(None, &c, &counts, 10, 20).expect("eval");
    assert_eq!(
        res.outcome,
        Outcome::Rejected {
            reason: Some("tie-break")
        }
    );

    // Equal yes/no counts at a 2/3 strict threshold is NOT an exact threshold tie!
    // (QV-ERR-PY-003: 1*3 = 3 != 2*2 = 4) => plain rejected without tie-break.
    let c23 = make(
        2,
        3,
        ThresholdBasis::YesNo,
        true,
        TieBreak::StatusQuo {
            option: "yes".to_owned(),
        },
    );
    let eq = BTreeMap::from([("yes".to_owned(), 1), ("no".to_owned(), 1)]);
    let res23 = rules::evaluate(None, &c23, &eq, 2, 10).expect("eval");
    assert_eq!(res23.outcome, Outcome::Rejected { reason: None });

    // Exact 2/3 tie under strict threshold invokes status-quo yes => passed (tie-break).
    let exact23 = BTreeMap::from([("yes".to_owned(), 2), ("no".to_owned(), 1)]);
    let res23_tie = rules::evaluate(None, &c23, &exact23, 3, 10).expect("eval");
    assert_eq!(
        res23_tie.outcome,
        Outcome::Passed {
            reason: Some("tie-break")
        }
    );

    // Counted basis with participation == 0 gives no-base.
    let cc = make(1, 2, ThresholdBasis::Counted, false, TieBreak::DeclareTie);
    let empty = BTreeMap::new();
    let res0 = rules::evaluate(None, &cc, &empty, 0, 10).expect("eval");
    assert_eq!(
        res0.outcome,
        Outcome::Rejected {
            reason: Some("no-base")
        }
    );
}

#[test]
fn quorum_count_and_large_safe_integers() {
    let c = Contest {
        id: "q".to_owned(),
        method: Method::YesNo,
        option_ids: vec!["yes".to_owned(), "no".to_owned()],
        selection_limit: Some(1),
        winners: None,
        rule: Some(ThresholdRule {
            num: 1,
            den: 2,
            basis: ThresholdBasis::YesNo,
            strict: false,
        }),
        tie_break: TieBreak::DeclareTie,
    };
    let counts = BTreeMap::from([("yes".to_owned(), 1), ("no".to_owned(), 0)]);

    let q_count = Quorum::Count { value: 5 };
    assert!(
        !rules::evaluate(Some(&q_count), &c, &counts, 4, 10)
            .expect("ok")
            .quorum_met
    );
    assert!(
        rules::evaluate(Some(&q_count), &c, &counts, 5, 10)
            .expect("ok")
            .quorum_met
    );

    // Exact i128 arithmetic at MAX_SAFE_INTEGER boundary (would lose precision in f64!).
    let max_safe = MAX_SAFE_INTEGER as u64;
    let q_frac = Quorum::Fraction {
        num: max_safe - 1,
        den: max_safe,
    };
    let met = rules::evaluate(Some(&q_frac), &c, &counts, max_safe - 1, max_safe).expect("ok");
    assert!(met.quorum_met);
    let missed = rules::evaluate(Some(&q_frac), &c, &counts, max_safe - 2, max_safe).expect("ok");
    assert!(!missed.quorum_met);
    assert_eq!(missed.outcome, Outcome::NoQuorum);
}

#[test]
fn multi_winner_methods_and_seats_rules() {
    // single-choice: 1 seat, clear winner and lexicographic tie-break
    let sc = Contest {
        id: "chair".to_owned(),
        method: Method::SingleChoice,
        option_ids: vec!["ann".to_owned(), "bob".to_owned(), "cy".to_owned()],
        selection_limit: Some(1),
        winners: None,
        rule: None,
        tie_break: TieBreak::Lexicographic,
    };
    let r = rules::evaluate(
        None,
        &sc,
        &BTreeMap::from([("ann".to_owned(), 2), ("bob".to_owned(), 2)]),
        5,
        10,
    )
    .expect("ok");
    assert_eq!(
        r.outcome,
        Outcome::Winners {
            winners: vec!["ann".to_owned()],
            reason: Some("tie-break"),
        }
    );

    // approval defaults to 1 winner when winners is omitted
    let ap_default = Contest {
        id: "ap".to_owned(),
        method: Method::Approval,
        option_ids: vec!["b".to_owned(), "a".to_owned(), "c".to_owned()],
        selection_limit: None,
        winners: None,
        rule: None,
        tie_break: TieBreak::DeclareTie,
    };
    let r_ap = rules::evaluate(
        None,
        &ap_default,
        &BTreeMap::from([("a".to_owned(), 3), ("b".to_owned(), 3)]),
        6,
        10,
    )
    .expect("ok");
    assert_eq!(
        r_ap.outcome,
        Outcome::Tie {
            winners: Some(vec![]),
            tied: vec!["a".to_owned(), "b".to_owned()],
        }
    );

    // seats >= options.len() returns all options ranked by (-count, id)
    let all_win = Contest {
        id: "all".to_owned(),
        method: Method::Approval,
        option_ids: vec!["c".to_owned(), "a".to_owned(), "b".to_owned()],
        selection_limit: None,
        winners: Some(5),
        rule: None,
        tie_break: TieBreak::DeclareTie,
    };
    let r_all = rules::evaluate(
        None,
        &all_win,
        &BTreeMap::from([
            ("b".to_owned(), 4),
            ("c".to_owned(), 1),
            ("a".to_owned(), 1),
        ]),
        4,
        10,
    )
    .expect("ok");
    assert_eq!(
        r_all.outcome,
        Outcome::Winners {
            winners: vec!["b".to_owned(), "a".to_owned(), "c".to_owned()],
            reason: None,
        }
    );

    // k-of-n clean cutoff (no tie at boundary => no reason)
    let kofn = Contest {
        id: "board".to_owned(),
        method: Method::KOfN,
        option_ids: vec!["p".to_owned(), "q".to_owned(), "r".to_owned()],
        selection_limit: Some(2),
        winners: None,
        rule: None,
        tie_break: TieBreak::DeclareTie,
    };
    let r_clean = rules::evaluate(
        None,
        &kofn,
        &BTreeMap::from([
            ("p".to_owned(), 5),
            ("q".to_owned(), 4),
            ("r".to_owned(), 1),
        ]),
        6,
        10,
    )
    .expect("ok");
    assert_eq!(
        r_clean.outcome,
        Outcome::Winners {
            winners: vec!["p".to_owned(), "q".to_owned()],
            reason: None,
        }
    );
}

#[test]
fn fail_closed_validation_rejects_bad_inputs() {
    let base_valid = || {
        json!({
            "manifest_quorum": null,
            "contest": {
                "id": "budget",
                "title": "Adopt?",
                "method": "yes-no",
                "options": [
                    { "id": "yes", "label": "YES" },
                    { "id": "no", "label": "NO" }
                ],
                "selection_limit": 1,
                "min_selections": 0,
                "rule": { "type": "threshold", "num": 1, "den": 2, "basis": "yes+no", "strict": true },
                "tie_break": { "type": "status-quo", "option": "no" }
            },
            "counts": { "yes": 1, "no": 0 },
            "participation": 1,
            "roll_size": 10
        })
    };

    let cases: Vec<(&str, Value, &str)> = vec![
        (
            "den zero",
            {
                let mut v = base_valid();
                v["contest"]["rule"]["den"] = json!(0);
                v
            },
            "E_RULES",
        ),
        (
            "num > den",
            {
                let mut v = base_valid();
                v["contest"]["rule"]["num"] = json!(3);
                v["contest"]["rule"]["den"] = json!(2);
                v
            },
            "E_RULES",
        ),
        (
            "negative num",
            {
                let mut v = base_valid();
                v["contest"]["rule"]["num"] = json!(-1);
                v
            },
            "E_RULES",
        ),
        (
            "quorum den zero",
            {
                let mut v = base_valid();
                v["manifest_quorum"] =
                    json!({ "type": "fraction", "basis": "roll", "num": 0, "den": 0 });
                v
            },
            "E_RULES",
        ),
        (
            "quorum num > den",
            {
                let mut v = base_valid();
                v["manifest_quorum"] =
                    json!({ "type": "fraction", "basis": "roll", "num": 2, "den": 1 });
                v
            },
            "E_RULES",
        ),
        (
            "unknown method",
            {
                let mut v = base_valid();
                v["contest"]["method"] = json!("ranked-choice");
                v
            },
            "E_RULES",
        ),
        (
            "beacon tie_break",
            {
                let mut v = base_valid();
                v["contest"]["tie_break"] = json!({ "type": "beacon" });
                v
            },
            "E_RULES",
        ),
        (
            "negative count",
            {
                let mut v = base_valid();
                v["counts"]["yes"] = json!(-1);
                v
            },
            "E_RULES",
        ),
        (
            "negative participation",
            {
                let mut v = base_valid();
                v["participation"] = json!(-1);
                v
            },
            "E_RULES",
        ),
        (
            "negative roll_size",
            {
                let mut v = base_valid();
                v["roll_size"] = json!(-1);
                v
            },
            "E_RULES",
        ),
        (
            "invalid option id",
            {
                let mut v = base_valid();
                v["contest"]["method"] = json!("single-choice");
                v["contest"]["options"] =
                    json!([{ "id": "BAD_ID", "label": "X" }, { "id": "ok", "label": "Y" }]);
                v["contest"]["tie_break"] = json!({ "type": "lexicographic" });
                v
            },
            "E_RULES",
        ),
        (
            "duplicate option id",
            {
                let mut v = base_valid();
                v["contest"]["method"] = json!("single-choice");
                v["contest"]["options"] =
                    json!([{ "id": "a", "label": "A1" }, { "id": "a", "label": "A2" }]);
                v["contest"]["tie_break"] = json!({ "type": "lexicographic" });
                v
            },
            "E_RULES",
        ),
        (
            "missing counts field",
            {
                let mut v = base_valid();
                v.as_object_mut().expect("obj").remove("counts");
                v
            },
            "E_SCHEMA",
        ),
        (
            "wrong participation type",
            {
                let mut v = base_valid();
                v["participation"] = json!("1");
                v
            },
            "E_SCHEMA",
        ),
    ];

    for (name, val, want) in cases {
        let QvValue::Object(input) = to_qv(&val) else {
            panic!("{name}");
        };
        let err: CoreError = rules::evaluate_input(&input).expect_err(name);
        assert_eq!(err.wire_code(), want, "{name}: got {err:?}");
    }
}
