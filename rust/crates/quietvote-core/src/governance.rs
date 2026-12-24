//! Hash-only structural validator for the experimental `qv-governance/1` rule history.
//!
//! **Signatures and Ed25519 key validity are NOT checked.** Anyone can construct
//! an export that passes this check by placing arbitrary 64-byte hex strings in
//! `sigs` under authorized key identifiers. A pass means ONLY that the export
//! obeys the `docs/GOVERNANCE-CORE.md` QV-JSON schema, policy bounds, canonical
//! record hashing, sequence numbering, predecessor hash chain, amendment class
//! protection, and structural signer-set membership/quorum counts.
//!
//! This module produces **no governance verdict** (no `VERIFIED`/`INCOMPLETE`
//! status, no `active_version`, no `active_rules_hash` authority grant) and
//! does not verify election ratification evidence.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use sha2::{Digest, Sha256};

use crate::encoding::{hex_decode, push_lp, u32_be};
use crate::merkle::Hash;
use crate::qvjson::{self, Value, MAX_SAFE_INTEGER};
use crate::{CoreError, Unsupported};

pub const GOVERNANCE_PROFILE: &str = "qv-governance/1";
pub const GOVERNANCE_EXPORT: &str = "qv-governance-export/1";
pub const MAX_EXPORT_BYTES: usize = 4 << 20;
pub const MAX_BODY_BYTES: usize = 64 << 10;

const MAX_HISTORY_ENVELOPES: usize = 128;
const MAX_VERSION: u64 = 64;
const MAX_STEWARDS: usize = 15;
const MAX_SIGS: usize = 16;

const CLASSES: &[&str] = &["ordinary", "bylaw", "rules", "entrenched"];
const EXCLUSIONS: &[&str] = &["stewards", "trustees", "proposers", "challengers"];
const GROUNDS: &[&str] = &[
    "G1_MISSING_BALLOT",
    "G2_VERIFY_FAIL",
    "G3_ROLL_ERROR",
    "G4_PROCEDURE",
    "G5_CONFLICT",
    "G6_OTHER",
];

type Object = BTreeMap<String, Value>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GovernanceClass {
    Rules,
    Entrenched,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GovernanceError {
    Schema(&'static str),
    Bound(&'static str),
    Sig(&'static str),
    Chain(&'static str),
    Anchor(&'static str),
    Unsupported(Unsupported),
}

impl GovernanceError {
    pub fn wire_code(&self) -> &'static str {
        match self {
            Self::Schema(_) => "E_RULES_SCHEMA",
            Self::Bound(_) => "E_RULES_BOUND",
            Self::Sig(_) => "E_RULES_SIG",
            Self::Chain(_) => "E_RULES_CHAIN",
            Self::Anchor(_) => "E_RULES_ANCHOR",
            Self::Unsupported(_) => "ERR_UNSUPPORTED_OP",
        }
    }
}

impl fmt::Display for GovernanceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "governance structure ({}): {self:?}", self.wire_code())
    }
}

impl std::error::Error for GovernanceError {}

/// Caller-supplied trust pins. Untrusted export data never supplies these.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RuleHistoryPins {
    pub identity_key: Hash,
    pub genesis_rules_hash: Hash,
}

/// One distinct version in a structurally valid rule chain.
/// **No Ed25519 signature has been verified.**
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnverifiedRuleVersion {
    pub version: u64,
    pub rules_hash: Hash,
    pub signature_digest: Hash,
    pub prev_rules_hash: Option<Hash>,
    pub decision_class: Option<GovernanceClass>,
    pub ratification_manifest_hash: Option<Hash>,
    /// Signer keys listed on the envelope(s). **Cryptographic signatures were NOT verified.**
    pub unverified_signer_keys: Vec<Hash>,
}

/// Structural check output. **Signatures and ratifications were NOT verified;
/// this is NOT a governance verdict and grants NO active rule authority.**
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnsignedRuleHistory {
    pub group_id: Hash,
    pub identity_key: Hash,
    pub versions: Vec<UnverifiedRuleVersion>,
}

/// Domain-separated hash for `qv-governance/1` (`docs/GOVERNANCE-CORE.md`).
/// Independent of suite-v1's `QV1-HASH` frames.
pub fn governance_hash(label: &str, fields: &[&[u8]]) -> Result<Hash, GovernanceError> {
    if label.is_empty()
        || label.len() > 32
        || !label.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
        || fields.len() > 16
        || fields.iter().any(|f| f.len() > MAX_EXPORT_BYTES)
    {
        return Err(GovernanceError::Bound("governance frame bounds"));
    }
    let count =
        u32::try_from(fields.len()).map_err(|_| GovernanceError::Bound("too many fields"))?;
    let mut frame = Vec::new();
    push_lp(&mut frame, b"QV-GOV-HASH").map_err(|_| GovernanceError::Bound("frame length"))?;
    push_lp(&mut frame, GOVERNANCE_PROFILE.as_bytes())
        .map_err(|_| GovernanceError::Bound("frame length"))?;
    push_lp(&mut frame, label.as_bytes()).map_err(|_| GovernanceError::Bound("frame length"))?;
    frame.extend_from_slice(&u32_be(count));
    for field in fields {
        push_lp(&mut frame, field).map_err(|_| GovernanceError::Bound("frame length"))?;
    }
    Ok(Sha256::digest(&frame).into())
}

/// `GH("group-id"; identity_key_bytes)`.
/// Does **not** validate that `identity_key` is a valid prime-subgroup Ed25519 point.
pub fn group_id_unchecked_key(identity_key: &[u8; 32]) -> Result<Hash, GovernanceError> {
    governance_hash("group-id", &[identity_key])
}

fn map_qvjson_err(err: CoreError) -> GovernanceError {
    match err {
        CoreError::Unsupported(u) => GovernanceError::Unsupported(u),
        _ => GovernanceError::Schema("invalid canonical JSON"),
    }
}

/// `SHA256("QV-rules/1" || JCS(body))`.
pub fn rules_hash_from_body(body: &Value) -> Result<Hash, GovernanceError> {
    let jcs = qvjson::canonicalize(body).map_err(map_qvjson_err)?;
    let mut h = Sha256::new();
    h.update(b"QV-rules/1");
    h.update(jcs.as_bytes());
    Ok(h.finalize().into())
}

/// `GH("signature"; group_id_bytes, "group-rules", GH("body"; JCS(body)))`.
pub fn signature_digest_from_body(
    body: &Value,
    group_id: &[u8; 32],
) -> Result<Hash, GovernanceError> {
    let jcs = qvjson::canonicalize(body).map_err(map_qvjson_err)?;
    let body_hash = governance_hash("body", &[jcs.as_bytes()])?;
    governance_hash("signature", &[group_id, b"group-rules", &body_hash])
}

// ------------------------------------------------------------------ validation helpers

fn as_object(value: &Value) -> Result<&Object, GovernanceError> {
    match value {
        Value::Object(map) => Ok(map),
        _ => Err(GovernanceError::Schema("expected closed object")),
    }
}

fn closed_keys(obj: &Object, required: &[&str], optional: &[&str]) -> Result<(), GovernanceError> {
    for &k in required {
        if !obj.contains_key(k) {
            return Err(GovernanceError::Schema("unexpected or missing field"));
        }
    }
    for k in obj.keys() {
        if !required.contains(&k.as_str()) && !optional.contains(&k.as_str()) {
            return Err(GovernanceError::Schema("unexpected or missing field"));
        }
    }
    Ok(())
}

fn get_val<'a>(obj: &'a Object, key: &str) -> Result<&'a Value, GovernanceError> {
    obj.get(key)
        .ok_or(GovernanceError::Schema("unexpected or missing field"))
}

fn get_obj<'a>(obj: &'a Object, key: &str) -> Result<&'a Object, GovernanceError> {
    as_object(get_val(obj, key)?)
}

fn get_str<'a>(obj: &'a Object, key: &str) -> Result<&'a str, GovernanceError> {
    get_val(obj, key)?
        .as_str()
        .ok_or(GovernanceError::Schema("expected string"))
}

fn parse_hex_exact<const N: usize>(val: &Value) -> Result<[u8; N], GovernanceError> {
    let Some(s) = val.as_str() else {
        return Err(GovernanceError::Schema("expected hex string"));
    };
    if s.len() != N * 2 {
        return Err(GovernanceError::Schema("invalid hex length"));
    }
    let raw = hex_decode(s).map_err(|_| GovernanceError::Schema("invalid hex"))?;
    raw.try_into()
        .map_err(|_| GovernanceError::Schema("invalid hex length"))
}

fn parse_int_in(val: &Value, min: i64, max: i64) -> Result<i64, GovernanceError> {
    match val {
        Value::Int(n) => {
            if *n < min || *n > max {
                return Err(GovernanceError::Bound("invalid group policy"));
            }
            Ok(*n)
        }
        _ => Err(GovernanceError::Schema("invalid group policy")),
    }
}

fn parse_enum<'a>(val: &'a Value, allowed: &[&str]) -> Result<&'a str, GovernanceError> {
    let Some(s) = val.as_str() else {
        return Err(GovernanceError::Schema("invalid group policy"));
    };
    if !allowed.contains(&s) {
        return Err(GovernanceError::Schema("invalid group policy"));
    }
    Ok(s)
}

fn parse_str_array<'a>(
    val: &'a Value,
    allowed: &[&str],
    min_len: usize,
    max_len: usize,
) -> Result<Vec<&'a str>, GovernanceError> {
    let Value::Array(items) = val else {
        return Err(GovernanceError::Schema("invalid group policy"));
    };
    if items.len() < min_len || items.len() > max_len {
        return Err(GovernanceError::Schema("invalid group policy"));
    }
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        out.push(parse_enum(item, allowed)?);
    }
    Ok(out)
}

fn validate_policy(policy_val: &Value) -> Result<(usize, usize), GovernanceError> {
    let p = as_object(policy_val)?;
    closed_keys(
        p,
        &[
            "stewards",
            "enrollment",
            "proposals",
            "elections",
            "decision_classes",
            "tie_break",
            "disputes",
            "halt",
            "disclosure",
            "retention_profile",
        ],
        &[],
    )?;

    // stewards
    let stewards = get_obj(p, "stewards")?;
    closed_keys(
        stewards,
        &["approval", "term_days", "max_consecutive_terms"],
        &[],
    )?;
    let approval = get_obj(stewards, "approval")?;
    closed_keys(approval, &["k", "n"], &[])?;
    let approval_k = parse_int_in(get_val(approval, "k")?, 1, 15)?;
    let approval_n = parse_int_in(get_val(approval, "n")?, 1, 15)?;
    parse_int_in(get_val(stewards, "term_days")?, 0, MAX_SAFE_INTEGER)?;
    parse_int_in(
        get_val(stewards, "max_consecutive_terms")?,
        0,
        MAX_SAFE_INTEGER,
    )?;

    // enrollment
    let enrollment = get_obj(p, "enrollment")?;
    closed_keys(
        enrollment,
        &["approval", "invite_ttl_hours", "vouches", "label_policy"],
        &[],
    )?;
    parse_enum(get_val(enrollment, "approval")?, &["auto", "steward"])?;
    parse_int_in(get_val(enrollment, "invite_ttl_hours")?, 1, 2160)?;
    parse_int_in(get_val(enrollment, "vouches")?, 0, 10)?;
    parse_enum(
        get_val(enrollment, "label_policy")?,
        &["pseudonym_ok", "unique_only"],
    )?;

    // proposals
    let proposals = get_obj(p, "proposals")?;
    closed_keys(
        proposals,
        &[
            "who",
            "sponsors_required",
            "min_review_hours",
            "max_open_per_member",
            "max_text_chars",
        ],
        &[],
    )?;
    let who = parse_enum(
        get_val(proposals, "who")?,
        &["any_member", "sponsored", "stewards"],
    )?;
    let sponsors_required = parse_int_in(
        get_val(proposals, "sponsors_required")?,
        0,
        MAX_SAFE_INTEGER,
    )?;
    parse_int_in(get_val(proposals, "min_review_hours")?, 24, 2160)?;
    parse_int_in(get_val(proposals, "max_open_per_member")?, 1, 20)?;
    parse_int_in(get_val(proposals, "max_text_chars")?, 1, 20000)?;

    // elections
    let elections = get_obj(p, "elections")?;
    closed_keys(
        elections,
        &[
            "min_notice_hours",
            "min_voting_hours",
            "max_voting_hours",
            "revoting",
            "trustees",
            "roll_churn_alarm_bp",
            "extension",
        ],
        &[],
    )?;
    parse_int_in(get_val(elections, "min_notice_hours")?, 24, 720)?;
    let min_voting_hours = parse_int_in(get_val(elections, "min_voting_hours")?, 24, 2160)?;
    let max_voting_hours = parse_int_in(get_val(elections, "max_voting_hours")?, 24, 2160)?;
    parse_enum(get_val(elections, "revoting")?, &["allowed", "single"])?;
    let trustees = get_obj(elections, "trustees")?;
    closed_keys(trustees, &["min_n", "min_t", "independence"], &[])?;
    let min_n = parse_int_in(get_val(trustees, "min_n")?, 3, 15)?;
    let min_t = parse_int_in(get_val(trustees, "min_t")?, 2, 15)?;
    parse_enum(get_val(trustees, "independence")?, &["warn", "require"])?;
    parse_int_in(get_val(elections, "roll_churn_alarm_bp")?, 0, 10000)?;
    let extension = get_obj(elections, "extension")?;
    closed_keys(extension, &["allowed_if", "max_hours", "max_times"], &[])?;
    parse_enum(
        get_val(extension, "allowed_if")?,
        &["always", "quorum_unmet"],
    )?;
    parse_int_in(get_val(extension, "max_hours")?, 1, MAX_SAFE_INTEGER)?;
    parse_int_in(get_val(extension, "max_times")?, 1, MAX_SAFE_INTEGER)?;

    // decision_classes
    let dclasses = get_obj(p, "decision_classes")?;
    closed_keys(dclasses, CLASSES, &[])?;
    let mut class_bounds_ok = true;
    let mut entrenched_ok = false;
    for &name in CLASSES {
        let dc = get_obj(dclasses, name)?;
        closed_keys(
            dc,
            &[
                "quorum_bp",
                "threshold",
                "min_review_hours",
                "min_voting_hours",
            ],
            &[],
        )?;
        let quorum_bp = parse_int_in(get_val(dc, "quorum_bp")?, 0, 10000)?;
        let th = get_obj(dc, "threshold")?;
        closed_keys(th, &["num", "den", "cmp", "base"], &[])?;
        let num = parse_int_in(get_val(th, "num")?, 0, MAX_SAFE_INTEGER)?;
        let den = parse_int_in(get_val(th, "den")?, 1, MAX_SAFE_INTEGER)?;
        let cmp = parse_enum(get_val(th, "cmp")?, &["gt", "gte"])?;
        parse_enum(get_val(th, "base")?, &["yes_no", "all_cast", "eligible"])?;
        parse_int_in(get_val(dc, "min_review_hours")?, 24, 2160)?;
        let dc_min_voting = parse_int_in(get_val(dc, "min_voting_hours")?, 24, 2160)?;
        if num > den || dc_min_voting > max_voting_hours {
            class_bounds_ok = false;
        }
        if name == "entrenched" {
            let lhs = i128::from(num)
                .checked_mul(4)
                .ok_or(GovernanceError::Bound("threshold overflow"))?;
            let rhs = i128::from(den)
                .checked_mul(3)
                .ok_or(GovernanceError::Bound("threshold overflow"))?;
            entrenched_ok = quorum_bp >= 6000 && cmp == "gte" && lhs >= rhs;
        }
    }

    // tie_break
    let tie_break = get_obj(p, "tie_break")?;
    closed_keys(tie_break, &["yes_no", "multi_winner"], &[])?;
    parse_enum(get_val(tie_break, "yes_no")?, &["status_quo"])?;
    parse_enum(
        get_val(tie_break, "multi_winner")?,
        &["drand_lot", "runoff", "fail", "incumbent"],
    )?;

    // disputes
    let disputes = get_obj(p, "disputes")?;
    closed_keys(disputes, &["window_hours", "arbiters", "grounds"], &[])?;
    parse_int_in(get_val(disputes, "window_hours")?, 72, MAX_SAFE_INTEGER)?;
    let arbiters = get_obj(disputes, "arbiters")?;
    closed_keys(arbiters, &["count", "selection", "exclude"], &[])?;
    let arbiter_count = parse_int_in(get_val(arbiters, "count")?, 3, MAX_SAFE_INTEGER)?;
    parse_enum(get_val(arbiters, "selection")?, &["sortition", "named"])?;
    let exclude = parse_str_array(
        get_val(arbiters, "exclude")?,
        EXCLUSIONS,
        0,
        EXCLUSIONS.len(),
    )?;
    let grounds = parse_str_array(get_val(disputes, "grounds")?, GROUNDS, 1, GROUNDS.len())?;

    // halt
    let halt = get_obj(p, "halt")?;
    closed_keys(
        halt,
        &[
            "authority",
            "max_hours_each",
            "max_halts",
            "max_total_hours",
        ],
        &[],
    )?;
    let halt_authority = parse_enum(
        get_val(halt, "authority")?,
        &["none", "stewards_k_or_trustees_t"],
    )?;
    parse_int_in(get_val(halt, "max_hours_each")?, 1, 168)?;
    let max_halts = parse_int_in(get_val(halt, "max_halts")?, 0, MAX_SAFE_INTEGER)?;
    parse_int_in(get_val(halt, "max_total_hours")?, 0, MAX_SAFE_INTEGER)?;

    // disclosure
    let disclosure = get_obj(p, "disclosure")?;
    closed_keys(disclosure, &["roll_labels", "result_detail"], &[])?;
    parse_enum(
        get_val(disclosure, "roll_labels")?,
        &["members", "public", "hidden"],
    )?;
    parse_enum(get_val(disclosure, "result_detail")?, &["full_counts"])?;

    // retention_profile
    parse_enum(get_val(p, "retention_profile")?, &["default-v1"])?;

    // Cross-field semantic bounds (matches governance.py:140-158 & group-policy-draft.ts:116-132).
    let exclude_unique = exclude.iter().copied().collect::<BTreeSet<_>>().len() == exclude.len();
    let grounds_unique = grounds.iter().copied().collect::<BTreeSet<_>>().len() == grounds.len();
    let all_ok = approval_k <= approval_n
        && (who != "sponsored" || sponsors_required >= 1)
        && min_voting_hours <= max_voting_hours
        && min_t <= min_n
        && 2 * min_t > min_n
        && arbiter_count % 2 == 1
        && exclude_unique
        && grounds_unique
        && (halt_authority == "none" || max_halts >= 1)
        && class_bounds_ok
        && entrenched_ok;
    if !all_ok {
        return Err(GovernanceError::Bound("invalid group policy"));
    }

    let k = usize::try_from(approval_k).map_err(|_| GovernanceError::Bound("invalid k"))?;
    let n = usize::try_from(approval_n).map_err(|_| GovernanceError::Bound("invalid n"))?;
    Ok((k, n))
}

struct ParsedBody {
    identity_key: Hash,
    group_id: Hash,
    version: u64,
    prev_rules_hash: Option<Hash>,
    decision_class: Option<GovernanceClass>,
    steward_keys: Vec<Hash>,
    approval_k: usize,
    policy: Value,
    rules_hash: Hash,
    signature_digest: Hash,
}

fn validate_body(body_val: &Value) -> Result<ParsedBody, GovernanceError> {
    let jcs = qvjson::canonicalize(body_val).map_err(map_qvjson_err)?;
    if jcs.len() > MAX_BODY_BYTES {
        return Err(GovernanceError::Bound("body exceeds byte limit"));
    }
    let body = as_object(body_val)?;
    closed_keys(
        body,
        &[
            "proto",
            "kind",
            "identity_key",
            "group_id",
            "version",
            "steward_keys",
            "policy",
        ],
        &["prev_rules_hash", "decision_class"],
    )?;
    if get_str(body, "proto")? != GOVERNANCE_PROFILE || get_str(body, "kind")? != "group-rules" {
        return Err(GovernanceError::Schema(
            "unsupported governance profile or kind",
        ));
    }
    let identity_key: Hash = parse_hex_exact(get_val(body, "identity_key")?)?;
    let group_id: Hash = parse_hex_exact(get_val(body, "group_id")?)?;
    if group_id != group_id_unchecked_key(&identity_key)? {
        return Err(GovernanceError::Schema("group identity mismatch"));
    }
    // Both TS and Python report non-integer / out-of-range version as E_RULES_BOUND.
    let version = match get_val(body, "version")? {
        Value::Int(v) if (1..=MAX_VERSION as i64).contains(v) => {
            u64::try_from(*v).map_err(|_| GovernanceError::Bound("version outside profile"))?
        }
        _ => return Err(GovernanceError::Bound("version outside profile")),
    };
    let Value::Array(key_vals) = get_val(body, "steward_keys")? else {
        return Err(GovernanceError::Bound("steward count outside profile"));
    };
    if key_vals.is_empty() || key_vals.len() > MAX_STEWARDS {
        return Err(GovernanceError::Bound("steward count outside profile"));
    }
    let mut steward_keys = Vec::with_capacity(key_vals.len());
    let mut prev_key_str: Option<&str> = None;
    for kv in key_vals {
        let key_bytes: Hash = parse_hex_exact(kv)?;
        let key_str = kv
            .as_str()
            .ok_or(GovernanceError::Schema("expected steward key string"))?;
        if prev_key_str.is_some_and(|p| p >= key_str) {
            return Err(GovernanceError::Schema(
                "steward keys must be strictly sorted",
            ));
        }
        prev_key_str = Some(key_str);
        steward_keys.push(key_bytes);
    }

    let policy_val = get_val(body, "policy")?;
    let (approval_k, approval_n) = validate_policy(policy_val)?;
    if approval_n != steward_keys.len() {
        return Err(GovernanceError::Bound(
            "steward count and approval disagree",
        ));
    }

    let (prev_rules_hash, decision_class) = if version == 1 {
        if body.contains_key("prev_rules_hash") || body.contains_key("decision_class") {
            return Err(GovernanceError::Chain(
                "genesis cannot have predecessor or decision class",
            ));
        }
        (None, None)
    } else {
        let prev_val = body
            .get("prev_rules_hash")
            .ok_or(GovernanceError::Chain("amendment requires predecessor"))?;
        let prev_hash: Hash = parse_hex_exact(prev_val)
            .map_err(|_| GovernanceError::Chain("amendment requires predecessor"))?;
        let dc = match body.get("decision_class").and_then(Value::as_str) {
            Some("rules") => GovernanceClass::Rules,
            Some("entrenched") => GovernanceClass::Entrenched,
            _ => return Err(GovernanceError::Schema("invalid amendment decision class")),
        };
        (Some(prev_hash), Some(dc))
    };

    let rules_hash = rules_hash_from_body(body_val)?;
    let signature_digest = signature_digest_from_body(body_val, &group_id)?;
    Ok(ParsedBody {
        identity_key,
        group_id,
        version,
        prev_rules_hash,
        decision_class,
        steward_keys,
        approval_k,
        policy: policy_val.clone(),
        rules_hash,
        signature_digest,
    })
}

struct ParsedEnvelope {
    body: ParsedBody,
    signer_keys: Vec<Hash>,
    ratification_manifest_hash: Option<Hash>,
}

fn validate_envelope(val: &Value) -> Result<ParsedEnvelope, GovernanceError> {
    let env = as_object(val)?;
    closed_keys(env, &["body", "sigs"], &["ratification"])?;
    let body = validate_body(get_val(env, "body")?)?;
    let Value::Array(sig_vals) = get_val(env, "sigs")? else {
        return Err(GovernanceError::Sig("signature count outside profile"));
    };
    if sig_vals.is_empty() || sig_vals.len() > MAX_SIGS {
        return Err(GovernanceError::Sig("signature count outside profile"));
    }
    let mut signer_keys = Vec::with_capacity(sig_vals.len());
    let mut prev_key_str: Option<&str> = None;
    for sv in sig_vals {
        let sig_obj = as_object(sv)?;
        closed_keys(sig_obj, &["key", "sig"], &[])?;
        let key_val = get_val(sig_obj, "key")?;
        let key_bytes: Hash = parse_hex_exact(key_val)?;
        let key_str = key_val
            .as_str()
            .ok_or(GovernanceError::Schema("expected key string"))?;
        // Check 64-byte lower-case hex signature encoding (Ed25519 signature itself NOT verified).
        let _sig_bytes: [u8; 64] = parse_hex_exact(get_val(sig_obj, "sig")?)
            .map_err(|_| GovernanceError::Sig("invalid signature encoding or order"))?;
        if prev_key_str.is_some_and(|p| p >= key_str) {
            return Err(GovernanceError::Sig("invalid signature encoding or order"));
        }
        prev_key_str = Some(key_str);
        signer_keys.push(key_bytes);
    }

    let ratification_manifest_hash = match env.get("ratification") {
        None => None,
        Some(rat_val) => {
            if body.version == 1 {
                return Err(GovernanceError::Chain("genesis cannot have ratification"));
            }
            let rat_obj = as_object(rat_val)?;
            closed_keys(rat_obj, &["manifest_hash"], &[])?;
            let mh: Hash = parse_hex_exact(get_val(rat_obj, "manifest_hash")?)?;
            Some(mh)
        }
    };

    Ok(ParsedEnvelope {
        body,
        signer_keys,
        ratification_manifest_hash,
    })
}

fn privacy_rank(policy: &Value) -> Result<u8, GovernanceError> {
    let p = as_object(policy)?;
    let disc = get_obj(p, "disclosure")?;
    match get_str(disc, "roll_labels")? {
        "hidden" => Ok(0),
        "members" => Ok(1),
        "public" => Ok(2),
        _ => Err(GovernanceError::Schema("invalid roll_labels")),
    }
}

fn required_amendment_class(
    previous: &ParsedBody,
    next: &ParsedBody,
) -> Result<GovernanceClass, GovernanceError> {
    let p = as_object(&previous.policy)?;
    let n = as_object(&next.policy)?;
    let pdc = get_obj(p, "decision_classes")?;
    let ndc = get_obj(n, "decision_classes")?;

    let protected = previous.steward_keys != next.steward_keys
        || p.get("stewards") != n.get("stewards")
        || p.get("disputes") != n.get("disputes")
        || p.get("halt") != n.get("halt")
        || p.get("retention_profile") != n.get("retention_profile")
        || pdc.get("rules") != ndc.get("rules")
        || pdc.get("entrenched") != ndc.get("entrenched")
        || privacy_rank(&next.policy)? > privacy_rank(&previous.policy)?;

    Ok(if protected {
        GovernanceClass::Entrenched
    } else {
        GovernanceClass::Rules
    })
}

/// Checks structural signer authorization and quorum counts against the active
/// authority set. **Does NOT verify cryptographic Ed25519 signatures.**
fn check_signer_set_signatures_not_checked(
    envelope: &ParsedEnvelope,
    previous: Option<&ParsedBody>,
) -> Result<(), GovernanceError> {
    let authority = previous.unwrap_or(&envelope.body);
    let mut allowed: BTreeSet<Hash> = authority.steward_keys.iter().copied().collect();
    if previous.is_none() {
        allowed.insert(envelope.body.identity_key);
    }
    for key in &envelope.signer_keys {
        if !allowed.contains(key) {
            return Err(GovernanceError::Sig("unauthorized signer key"));
        }
    }
    let signed: BTreeSet<Hash> = envelope.signer_keys.iter().copied().collect();
    if previous.is_none() && !signed.contains(&envelope.body.identity_key) {
        return Err(GovernanceError::Sig("missing identity key signature entry"));
    }
    let steward_sigs = authority
        .steward_keys
        .iter()
        .filter(|k| signed.contains(*k))
        .count();
    if steward_sigs < authority.approval_k {
        return Err(GovernanceError::Sig("signature quorum not met"));
    }
    Ok(())
}

/// Pure hash-only structural validation of a `qv-governance-export/1` JSON export.
///
/// Validates:
/// - 4 MiB export bound, 64 KiB body bound, strict QV-JSON (no nulls/floats/dups)
/// - closed schemas, `qv-governance/1` policy schema & numeric bounds
/// - `group_id` derivation, canonical `rules_hash` and `signature_digest`
/// - caller `identity_key` and `genesis_rules_hash` pins
/// - consecutive version numbers, exact predecessor hash chain, idempotent replays
/// - conservative protected-field `entrenched` amendment class requirement
/// - structural signer key ordering, authorization membership, and quorum count
///
/// **Does NOT verify Ed25519 signatures, Ed25519 prime-subgroup key validity, or
/// election ratification evidence, and returns NO governance verdict.**
pub fn verify_rule_history_signatures_not_checked(
    export: &[u8],
    pins: &RuleHistoryPins,
) -> Result<UnsignedRuleHistory, GovernanceError> {
    if export.len() > MAX_EXPORT_BYTES {
        return Err(GovernanceError::Bound("document exceeds byte limit"));
    }
    let doc = qvjson::parse_with_limit(export, MAX_EXPORT_BYTES).map_err(map_qvjson_err)?;
    let root = as_object(&doc)?;
    closed_keys(root, &["format", "rules"], &[])?;
    if get_str(root, "format")? != GOVERNANCE_EXPORT {
        return Err(GovernanceError::Schema("unsupported export profile"));
    }
    let Value::Array(records) = get_val(root, "rules")? else {
        return Err(GovernanceError::Bound("history length outside profile"));
    };
    if records.is_empty() || records.len() > MAX_HISTORY_ENVELOPES {
        return Err(GovernanceError::Bound("history length outside profile"));
    }

    let mut history: Vec<ParsedEnvelope> = Vec::new();
    for raw in records {
        let record = validate_envelope(raw)?;
        if record.body.identity_key != pins.identity_key {
            return Err(GovernanceError::Anchor("identity pin mismatch"));
        }
        let version_usize = usize::try_from(record.body.version)
            .map_err(|_| GovernanceError::Bound("version outside profile"))?;

        if version_usize <= history.len() {
            let idx = version_usize
                .checked_sub(1)
                .ok_or(GovernanceError::Chain("invalid version"))?;
            let prev_auth = if version_usize > 1 {
                let prev_idx = version_usize
                    .checked_sub(2)
                    .ok_or(GovernanceError::Chain("invalid version"))?;
                history.get(prev_idx).map(|e| &e.body)
            } else {
                None
            };
            {
                let old = history
                    .get(idx)
                    .ok_or(GovernanceError::Chain("invalid version index"))?;
                if old.body.rules_hash != record.body.rules_hash {
                    return Err(GovernanceError::Chain(
                        "competing rules at occupied version",
                    ));
                }
            }
            check_signer_set_signatures_not_checked(&record, prev_auth)?;
            if let Some(new_rat) = record.ratification_manifest_hash {
                let old_mut = history
                    .get_mut(idx)
                    .ok_or(GovernanceError::Chain("invalid version index"))?;
                if let Some(existing_rat) = old_mut.ratification_manifest_hash {
                    if existing_rat != new_rat {
                        return Err(GovernanceError::Chain(
                            "conflicting ratification references",
                        ));
                    }
                } else {
                    old_mut.ratification_manifest_hash = Some(new_rat);
                }
            }
            continue;
        }

        if version_usize != history.len().saturating_add(1) {
            return Err(GovernanceError::Chain("nonconsecutive rule version"));
        }
        let previous = history.last().map(|e| &e.body);
        match previous {
            None => {
                if record.body.rules_hash != pins.genesis_rules_hash {
                    return Err(GovernanceError::Anchor("genesis pin mismatch"));
                }
            }
            Some(prev) => {
                if record.body.prev_rules_hash != Some(prev.rules_hash) {
                    return Err(GovernanceError::Chain("predecessor hash mismatch"));
                }
                if required_amendment_class(prev, &record.body)? == GovernanceClass::Entrenched
                    && record.body.decision_class != Some(GovernanceClass::Entrenched)
                {
                    return Err(GovernanceError::Bound(
                        "protected amendment requires entrenched class",
                    ));
                }
            }
        }
        check_signer_set_signatures_not_checked(&record, previous)?;
        history.push(record);
    }

    let first = history
        .first()
        .ok_or(GovernanceError::Bound("empty rule history"))?;
    let group_id = first.body.group_id;
    let identity_key = first.body.identity_key;
    let versions = history
        .into_iter()
        .map(|env| UnverifiedRuleVersion {
            version: env.body.version,
            rules_hash: env.body.rules_hash,
            signature_digest: env.body.signature_digest,
            prev_rules_hash: env.body.prev_rules_hash,
            decision_class: env.body.decision_class,
            ratification_manifest_hash: env.ratification_manifest_hash,
            unverified_signer_keys: env.signer_keys,
        })
        .collect();

    Ok(UnsignedRuleHistory {
        group_id,
        identity_key,
        versions,
    })
}
