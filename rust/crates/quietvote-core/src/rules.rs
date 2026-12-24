//! Exact-integer outcome evaluation (QV-16 s5.19.3, QV-03 s7, ADR-027/N-27).
//!
//! All quorum and threshold comparisons use checked `i128` arithmetic without
//! floating point. Unsupported `yes-no` threshold bases (including reserved
//! `"roll"`) are rejected before checking quorum, so unmet quorum never hides
//! an unsupported rule basis.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{json, Map as JsonMap, Value as JsonValue};

use crate::qvjson::{Value, MAX_SAFE_INTEGER};
use crate::CoreError;

const MAX_SAFE_U64: u64 = MAX_SAFE_INTEGER as u64;
const MAX_OPTIONS: usize = 255;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Quorum {
    Count { value: u64 },
    Fraction { num: u64, den: u64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThresholdBasis {
    YesNo,
    Counted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ThresholdRule {
    pub num: u64,
    pub den: u64,
    pub basis: ThresholdBasis,
    pub strict: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TieBreak {
    StatusQuo { option: String },
    DeclareTie,
    Lexicographic,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    YesNo,
    SingleChoice,
    Approval,
    KOfN,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Contest {
    pub id: String,
    pub method: Method,
    pub option_ids: Vec<String>,
    pub selection_limit: Option<u64>,
    pub winners: Option<u64>,
    pub rule: Option<ThresholdRule>,
    pub tie_break: TieBreak,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    NoQuorum,
    Passed {
        reason: Option<&'static str>,
    },
    Rejected {
        reason: Option<&'static str>,
    },
    Tie {
        winners: Option<Vec<String>>,
        tied: Vec<String>,
    },
    Winners {
        winners: Vec<String>,
        reason: Option<&'static str>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContestResult {
    pub contest: String,
    pub participation: u64,
    pub quorum_met: bool,
    pub outcome: Outcome,
}

impl Outcome {
    pub fn to_json(&self) -> JsonValue {
        let mut obj = JsonMap::new();
        match self {
            Self::NoQuorum => {
                obj.insert("kind".to_owned(), json!("no-quorum"));
            }
            Self::Passed { reason } => {
                obj.insert("kind".to_owned(), json!("passed"));
                if let Some(r) = reason {
                    obj.insert("reason".to_owned(), json!(r));
                }
            }
            Self::Rejected { reason } => {
                obj.insert("kind".to_owned(), json!("rejected"));
                if let Some(r) = reason {
                    obj.insert("reason".to_owned(), json!(r));
                }
            }
            Self::Tie { winners, tied } => {
                obj.insert("kind".to_owned(), json!("tie"));
                if let Some(w) = winners {
                    obj.insert("winners".to_owned(), json!(w));
                }
                obj.insert("tied".to_owned(), json!(tied));
            }
            Self::Winners { winners, reason } => {
                obj.insert("kind".to_owned(), json!("winners"));
                obj.insert("winners".to_owned(), json!(winners));
                if let Some(r) = reason {
                    obj.insert("reason".to_owned(), json!(r));
                }
            }
        }
        JsonValue::Object(obj)
    }
}

impl ContestResult {
    pub fn to_json(&self) -> JsonValue {
        json!({
            "contest": self.contest,
            "participation": self.participation,
            "quorum_met": self.quorum_met,
            "outcome": self.outcome.to_json(),
        })
    }
}

/// QV-16 s5.5 identifier rule: `^[a-z0-9][a-z0-9_-]{0,63}$`.
pub fn valid_id(s: &str) -> bool {
    let bytes = s.as_bytes();
    let Some((&first, rest)) = bytes.split_first() else {
        return false;
    };
    bytes.len() <= 64
        && (first.is_ascii_lowercase() || first.is_ascii_digit())
        && rest
            .iter()
            .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn check_safe(n: u64, msg: &'static str) -> Result<u64, CoreError> {
    if n > MAX_SAFE_U64 {
        return Err(CoreError::Rules(msg));
    }
    Ok(n)
}

fn validate_quorum(q: &Quorum) -> Result<(), CoreError> {
    match *q {
        Quorum::Count { value } => {
            check_safe(value, "quorum value outside safe range")?;
            Ok(())
        }
        Quorum::Fraction { num, den } => {
            check_safe(num, "quorum num outside safe range")?;
            check_safe(den, "quorum den outside safe range")?;
            if den == 0 || num > den {
                return Err(CoreError::Rules("quorum fraction out of range"));
            }
            Ok(())
        }
    }
}

/// Exact-integer quorum check using checked `i128` arithmetic.
pub fn quorum_met(
    quorum: Option<&Quorum>,
    participation: u64,
    roll_size: u64,
) -> Result<bool, CoreError> {
    check_safe(participation, "participation outside safe range")?;
    check_safe(roll_size, "roll_size outside safe range")?;
    let Some(q) = quorum else {
        return Ok(true);
    };
    validate_quorum(q)?;
    match *q {
        Quorum::Count { value } => Ok(participation >= value),
        Quorum::Fraction { num, den } => {
            let lhs = i128::from(participation)
                .checked_mul(i128::from(den))
                .ok_or(CoreError::Rules("quorum arithmetic overflow"))?;
            let rhs = i128::from(num)
                .checked_mul(i128::from(roll_size))
                .ok_or(CoreError::Rules("quorum arithmetic overflow"))?;
            Ok(lhs >= rhs)
        }
    }
}

fn validate_contest(contest: &Contest) -> Result<(), CoreError> {
    if !valid_id(&contest.id) {
        return Err(CoreError::Rules("invalid contest id"));
    }
    if contest.option_ids.is_empty() || contest.option_ids.len() > MAX_OPTIONS {
        return Err(CoreError::Rules("contest option count out of range"));
    }
    let mut seen = BTreeSet::new();
    for oid in &contest.option_ids {
        if !valid_id(oid) || !seen.insert(oid.as_str()) {
            return Err(CoreError::Rules("invalid or duplicate option id"));
        }
    }
    if let Some(lim) = contest.selection_limit {
        check_safe(lim, "selection_limit outside safe range")?;
        if lim == 0 {
            return Err(CoreError::Rules("selection_limit must be positive"));
        }
    }
    if let Some(w) = contest.winners {
        check_safe(w, "winners outside safe range")?;
        if w == 0 {
            return Err(CoreError::Rules("winners must be positive"));
        }
        if contest.method == Method::SingleChoice && w != 1 {
            return Err(CoreError::Rules("single-choice requires one winner"));
        }
    }
    match contest.method {
        Method::YesNo => {
            if contest.option_ids.len() != 2
                || contest.option_ids.first().map(String::as_str) != Some("yes")
                || contest.option_ids.get(1).map(String::as_str) != Some("no")
            {
                return Err(CoreError::Rules("yes-no requires options [yes, no]"));
            }
            let rule = contest
                .rule
                .ok_or(CoreError::Rules("yes-no requires a threshold rule"))?;
            check_safe(rule.num, "rule.num outside safe range")?;
            check_safe(rule.den, "rule.den outside safe range")?;
            if rule.den == 0 || rule.num > rule.den {
                return Err(CoreError::Rules("rule fraction out of range"));
            }
            if let TieBreak::StatusQuo { option } = &contest.tie_break {
                if option != "yes" && option != "no" {
                    return Err(CoreError::Rules("status-quo option must be yes or no"));
                }
            }
        }
        Method::SingleChoice | Method::Approval | Method::KOfN => {
            if let TieBreak::StatusQuo { .. } = &contest.tie_break {
                return Err(CoreError::Rules("status-quo requires a yes-no contest"));
            }
            if contest.method == Method::KOfN
                && contest.winners.is_none()
                && contest.selection_limit.is_none()
            {
                return Err(CoreError::Rules(
                    "k-of-n requires winners or selection_limit",
                ));
            }
        }
    }
    Ok(())
}

fn eval_yes_no(
    contest: &Contest,
    counts: &BTreeMap<String, u64>,
    participation: u64,
) -> Result<Outcome, CoreError> {
    let rule = contest
        .rule
        .ok_or(CoreError::Rules("yes-no requires a threshold rule"))?;
    let y = counts.get("yes").copied().unwrap_or(0);
    let n = counts.get("no").copied().unwrap_or(0);
    let base = match rule.basis {
        ThresholdBasis::YesNo => i128::from(y)
            .checked_add(i128::from(n))
            .ok_or(CoreError::Rules("yes+no overflow"))?,
        ThresholdBasis::Counted => i128::from(participation),
    };
    if base == 0 {
        return Ok(Outcome::Rejected {
            reason: Some("no-base"),
        });
    }
    let lhs = i128::from(y)
        .checked_mul(i128::from(rule.den))
        .ok_or(CoreError::Rules("threshold arithmetic overflow"))?;
    let rhs = i128::from(rule.num)
        .checked_mul(base)
        .ok_or(CoreError::Rules("threshold arithmetic overflow"))?;
    let passed = if rule.strict { lhs > rhs } else { lhs >= rhs };
    if passed {
        return Ok(Outcome::Passed { reason: None });
    }
    if !(rule.strict && lhs == rhs) {
        return Ok(Outcome::Rejected { reason: None });
    }
    // ADR-027 / QV-ERR-PY-003: exact equality on a strict threshold invokes tie_break.
    match &contest.tie_break {
        TieBreak::DeclareTie => Ok(Outcome::Tie {
            winners: None,
            tied: vec!["no".to_owned(), "yes".to_owned()],
        }),
        TieBreak::StatusQuo { option } => {
            if option == "yes" {
                Ok(Outcome::Passed {
                    reason: Some("tie-break"),
                })
            } else {
                Ok(Outcome::Rejected {
                    reason: Some("tie-break"),
                })
            }
        }
        TieBreak::Lexicographic => {
            // Smallest option id in {"no", "yes"} is "no".
            Ok(Outcome::Rejected {
                reason: Some("tie-break"),
            })
        }
    }
}

fn eval_multi(contest: &Contest, counts: &BTreeMap<String, u64>) -> Result<Outcome, CoreError> {
    let seats_u64 = match contest.method {
        Method::SingleChoice => 1,
        Method::Approval => contest.winners.unwrap_or(1),
        Method::KOfN => contest
            .winners
            .or(contest.selection_limit)
            .ok_or(CoreError::Rules("number of winners undefined"))?,
        Method::YesNo => return Err(CoreError::Rules("unexpected method")),
    };
    let seats = usize::try_from(seats_u64).unwrap_or(usize::MAX);
    let mut ranked: Vec<(&str, u64)> = contest
        .option_ids
        .iter()
        .map(|oid| (oid.as_str(), counts.get(oid).copied().unwrap_or(0)))
        .collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));

    if seats >= ranked.len() {
        return Ok(Outcome::Winners {
            winners: ranked.into_iter().map(|(id, _)| id.to_owned()).collect(),
            reason: None,
        });
    }
    let cutoff_index = seats
        .checked_sub(1)
        .ok_or(CoreError::Rules("winners must be positive"))?;
    let Some(&(_, cut)) = ranked.get(cutoff_index) else {
        return Err(CoreError::Rules("invalid cutoff index"));
    };
    let above: Vec<String> = ranked
        .iter()
        .filter(|&&(_, c)| c > cut)
        .map(|&(id, _)| id.to_owned())
        .collect();
    let at_cut: Vec<String> = ranked
        .iter()
        .filter(|&&(_, c)| c == cut)
        .map(|&(id, _)| id.to_owned())
        .collect();
    let remaining = seats
        .checked_sub(above.len())
        .ok_or(CoreError::Rules("invalid remaining seat count"))?;
    if at_cut.len() <= remaining {
        let mut winners = above;
        winners.extend(at_cut);
        return Ok(Outcome::Winners {
            winners,
            reason: None,
        });
    }
    match &contest.tie_break {
        TieBreak::DeclareTie => Ok(Outcome::Tie {
            winners: Some(above),
            tied: at_cut,
        }),
        TieBreak::Lexicographic => {
            let mut winners = above;
            winners.extend(at_cut.into_iter().take(remaining));
            Ok(Outcome::Winners {
                winners,
                reason: Some("tie-break"),
            })
        }
        TieBreak::StatusQuo { .. } => Err(CoreError::Rules(
            "status-quo tie_break cannot resolve multi-winner tie",
        )),
    }
}

/// Evaluate a validated contest with exact `i128` arithmetic.
pub fn evaluate(
    quorum: Option<&Quorum>,
    contest: &Contest,
    counts: &BTreeMap<String, u64>,
    participation: u64,
    roll_size: u64,
) -> Result<ContestResult, CoreError> {
    validate_contest(contest)?;
    for (oid, &count) in counts {
        if !valid_id(oid) {
            return Err(CoreError::Rules("invalid option id in counts"));
        }
        check_safe(count, "count outside safe range")?;
    }
    let met = quorum_met(quorum, participation, roll_size)?;
    let outcome = if !met {
        Outcome::NoQuorum
    } else if contest.method == Method::YesNo {
        eval_yes_no(contest, counts, participation)?
    } else {
        eval_multi(contest, counts)?
    };
    Ok(ContestResult {
        contest: contest.id.clone(),
        participation,
        quorum_met: met,
        outcome,
    })
}

// ------------------------------------------------------------------ adapter parsing

type Object = BTreeMap<String, Value>;

fn check_keys(obj: &Object, required: &[&str], optional: &[&str]) -> Result<(), CoreError> {
    for &key in required {
        if !obj.contains_key(key) {
            return Err(CoreError::Schema("missing required field"));
        }
    }
    for key in obj.keys() {
        if !required.contains(&key.as_str()) && !optional.contains(&key.as_str()) {
            return Err(CoreError::Schema("unexpected field"));
        }
    }
    Ok(())
}

fn req_str<'a>(obj: &'a Object, key: &str) -> Result<&'a str, CoreError> {
    obj.get(key)
        .and_then(Value::as_str)
        .ok_or(CoreError::Schema("expected string field"))
}

fn req_obj<'a>(obj: &'a Object, key: &str) -> Result<&'a Object, CoreError> {
    match obj.get(key) {
        Some(Value::Object(map)) => Ok(map),
        _ => Err(CoreError::Schema("expected object field")),
    }
}

fn req_bool(obj: &Object, key: &str) -> Result<bool, CoreError> {
    match obj.get(key) {
        Some(Value::Bool(b)) => Ok(*b),
        _ => Err(CoreError::Schema("expected boolean field")),
    }
}

fn parse_nonneg_int(val: &Value) -> Result<u64, CoreError> {
    match val {
        Value::Int(n) => {
            if *n < 0 || *n > MAX_SAFE_INTEGER {
                return Err(CoreError::Rules("integer must be non-negative safe"));
            }
            u64::try_from(*n).map_err(|_| CoreError::Rules("integer must be non-negative"))
        }
        _ => Err(CoreError::Schema("expected integer field")),
    }
}

fn req_nonneg_int(obj: &Object, key: &str) -> Result<u64, CoreError> {
    let val = obj
        .get(key)
        .ok_or(CoreError::Schema("missing integer field"))?;
    parse_nonneg_int(val)
}

fn parse_quorum(val: &Value) -> Result<Option<Quorum>, CoreError> {
    match val {
        Value::Null => Ok(None),
        Value::Object(q) => match req_str(q, "type")? {
            "count" => {
                check_keys(q, &["type", "value"], &[])?;
                let value = req_nonneg_int(q, "value")?;
                let parsed = Quorum::Count { value };
                validate_quorum(&parsed)?;
                Ok(Some(parsed))
            }
            "fraction" => {
                check_keys(q, &["type", "num", "den", "basis"], &[])?;
                let basis = req_str(q, "basis")?;
                if basis != "roll" {
                    return Err(CoreError::Rules("unsupported quorum basis"));
                }
                let num = req_nonneg_int(q, "num")?;
                let den = req_nonneg_int(q, "den")?;
                let parsed = Quorum::Fraction { num, den };
                validate_quorum(&parsed)?;
                Ok(Some(parsed))
            }
            _ => Err(CoreError::Rules("unknown quorum type")),
        },
        _ => Err(CoreError::Schema("manifest_quorum must be object or null")),
    }
}

fn parse_rule(rule_obj: &Object) -> Result<ThresholdRule, CoreError> {
    check_keys(rule_obj, &["type", "num", "den", "basis", "strict"], &[])?;
    if req_str(rule_obj, "type")? != "threshold" {
        return Err(CoreError::Rules("unsupported rule type"));
    }
    let basis = match req_str(rule_obj, "basis")? {
        "yes+no" => ThresholdBasis::YesNo,
        "counted" => ThresholdBasis::Counted,
        _ => {
            return Err(CoreError::Rules(
                "threshold basis is not supported in suite v1",
            ))
        }
    };
    let num = req_nonneg_int(rule_obj, "num")?;
    let den = req_nonneg_int(rule_obj, "den")?;
    let strict = req_bool(rule_obj, "strict")?;
    if den == 0 || num > den {
        return Err(CoreError::Rules("rule fraction out of range"));
    }
    Ok(ThresholdRule {
        num,
        den,
        basis,
        strict,
    })
}

fn parse_tie_break(tb_obj: &Object) -> Result<TieBreak, CoreError> {
    match req_str(tb_obj, "type")? {
        "status-quo" => {
            check_keys(tb_obj, &["type", "option"], &[])?;
            let option = req_str(tb_obj, "option")?.to_owned();
            if !valid_id(&option) {
                return Err(CoreError::Rules("invalid status-quo option id"));
            }
            Ok(TieBreak::StatusQuo { option })
        }
        "declare-tie" => {
            check_keys(tb_obj, &["type"], &[])?;
            Ok(TieBreak::DeclareTie)
        }
        "lexicographic" => {
            check_keys(tb_obj, &["type"], &[])?;
            Ok(TieBreak::Lexicographic)
        }
        _ => Err(CoreError::Rules("unsupported tie_break type")),
    }
}

fn parse_contest(c: &Object) -> Result<Contest, CoreError> {
    check_keys(
        c,
        &["id", "method", "options", "tie_break"],
        &[
            "title",
            "selection_limit",
            "min_selections",
            "rule",
            "winners",
        ],
    )?;
    let id = req_str(c, "id")?.to_owned();
    if let Some(title) = c.get("title") {
        if title.as_str().is_none() {
            return Err(CoreError::Schema("contest.title must be a string"));
        }
    }
    if let Some(min_sel) = c.get("min_selections") {
        let min_v = parse_nonneg_int(min_sel)?;
        if min_v != 0 {
            return Err(CoreError::Rules("min_selections must be 0 in suite v1"));
        }
    }
    let method = match req_str(c, "method")? {
        "yes-no" => Method::YesNo,
        "single-choice" => Method::SingleChoice,
        "approval" => Method::Approval,
        "k-of-n" => Method::KOfN,
        _ => return Err(CoreError::Rules("unknown contest method")),
    };
    let Some(Value::Array(opt_arr)) = c.get("options") else {
        return Err(CoreError::Schema("contest.options must be an array"));
    };
    let mut option_ids = Vec::with_capacity(opt_arr.len());
    for item in opt_arr {
        let Value::Object(o) = item else {
            return Err(CoreError::Schema("option must be an object"));
        };
        check_keys(o, &["id"], &["label"])?;
        if let Some(label) = o.get("label") {
            if label.as_str().is_none() {
                return Err(CoreError::Schema("option.label must be a string"));
            }
        }
        option_ids.push(req_str(o, "id")?.to_owned());
    }
    let selection_limit = match c.get("selection_limit") {
        Some(v) => Some(parse_nonneg_int(v)?),
        None => None,
    };
    let winners = match c.get("winners") {
        Some(v) => Some(parse_nonneg_int(v)?),
        None => None,
    };
    // ADR-027 / N-27: validate yes-no threshold rule (including basis) before quorum.
    let rule = if method == Method::YesNo {
        let rule_obj = req_obj(c, "rule")?;
        Some(parse_rule(rule_obj)?)
    } else {
        None
    };
    let tie_break = parse_tie_break(req_obj(c, "tie_break")?)?;
    let contest = Contest {
        id,
        method,
        option_ids,
        selection_limit,
        winners,
        rule,
        tie_break,
    };
    validate_contest(&contest)?;
    Ok(contest)
}

/// Parse and evaluate a `rules.evaluate` adapter input object.
pub fn evaluate_input(input: &Object) -> Result<ContestResult, CoreError> {
    check_keys(
        input,
        &[
            "manifest_quorum",
            "contest",
            "counts",
            "participation",
            "roll_size",
        ],
        &[],
    )?;
    // Parse and validate contest first so unsupported yes-no threshold basis
    // is always rejected before quorum evaluation (ADR-027 / N-27).
    let contest = parse_contest(req_obj(input, "contest")?)?;
    let quorum_val = input
        .get("manifest_quorum")
        .ok_or(CoreError::Schema("missing manifest_quorum"))?;
    let quorum = parse_quorum(quorum_val)?;
    let counts_obj = req_obj(input, "counts")?;
    let mut counts = BTreeMap::new();
    for (k, v) in counts_obj {
        counts.insert(k.clone(), parse_nonneg_int(v)?);
    }
    let participation = req_nonneg_int(input, "participation")?;
    let roll_size = req_nonneg_int(input, "roll_size")?;
    evaluate(quorum.as_ref(), &contest, &counts, participation, roll_size)
}
