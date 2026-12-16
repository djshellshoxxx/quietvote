#!/usr/bin/env python3
"""Derive protocol/fixtures/* from PR #71 test vectors (B2A-SCHEMAS).

Usage: python3 -I -B protocol/tools/derive_fixtures.py --source <pr71-root> --out protocol/fixtures

--out is required (no default); the directory is removed first. The committed fixtures must equal
this script's output for the pinned PR #71 commit (checked by validate_schemas.py
--all when QV_PR71_ROOT is set). Every fixture is either a byte copy or a minimal
mutation of a PR #71 vector; each mutation sidecar (*.expect.json) names the rule it
breaks and the JSON Schema keyword that must report it.
"""
import argparse
import copy
import json
import shutil
from pathlib import Path

MANIFEST_VECTORS = "test-vectors/v1/protocol/manifest/manifest.json"
ERROR_CODES = "test-vectors/schema/error-codes.json"
CHECK_IDS = "test-vectors/schema/check-ids.json"


def dump(obj):
    return json.dumps(obj, indent=2, ensure_ascii=False) + "\n"


def write_fixture(out, schema, kind, name, obj, expect=None, raw=None):
    d = Path(out) / schema / kind
    d.mkdir(parents=True, exist_ok=True)
    (d / (name + ".json")).write_text(raw if raw is not None else dump(obj), encoding="utf-8")
    if expect is not None:
        (d / (name + ".expect.json")).write_text(dump(expect), encoding="utf-8")


def _set(obj, path, value):
    """Set obj at a JSON pointer path (list of keys/indices)."""
    cur = obj
    for k in path[:-1]:
        cur = cur[k]
    cur[path[-1]] = value


def _del(obj, path):
    cur = obj
    for k in path[:-1]:
        cur = cur[k]
    del cur[path[-1]]


# ---------------------------------------------------------------- error codes / check ids
def derive_registry(src, out):
    src_err = Path(src) / ERROR_CODES
    raw = src_err.read_bytes().decode("utf-8")
    base = json.loads(raw)
    write_fixture(out, "error-codes", "valid", "error-codes", None, raw=raw)
    first_key = next(iter(base["map"]))
    cases = [
        ("map-key-not-e-prefixed", lambda d: d["map"].__setitem__("manifest_field", "ERR_MANIFEST_FIELD"),
         {"keyword": "pattern", "path": "/map", "rule": "map keys are QV-16 E_* codes (upper snake case); reported via propertyNames as the inner pattern"}),
        ("map-value-not-registry-id", lambda d: d["map"].__setitem__("E_SCHEMA", "E_SCHEMA"),
         {"keyword": "pattern", "path": "/map/E_SCHEMA", "rule": "registry values use the ERR_ prefix"}),
        ("map-value-lowercase", lambda d: d["map"].__setitem__(first_key, "err_canon"),
         {"keyword": "pattern", "path": f"/map/{first_key}", "rule": "registry ids are upper snake case"}),
        ("map-value-not-string", lambda d: d["map"].__setitem__(first_key, 7),
         {"keyword": "type", "path": f"/map/{first_key}", "rule": "registry value must be a string"}),
        ("extra-top-level-field", lambda d: d.__setitem__("version", 1),
         {"keyword": "additionalProperties", "rule": "file has exactly $comment and map"}),
        ("missing-map", lambda d: d.pop("map"),
         {"keyword": "required", "rule": "map is required"}),
        ("empty-comment", lambda d: d.__setitem__("$comment", ""),
         {"keyword": "minLength", "path": "/$comment", "rule": "$comment provenance text must be non-empty"}),
        ("map-key-trailing-newline", lambda d: d["map"].__setitem__("E_SCHEMA\n", d["map"].pop("E_SCHEMA")),
         {"keyword": "pattern", "path": "/map", "rule": "map key must end at end of input; JS $ rejects a trailing newline (D-06)"}),
        ("map-value-trailing-newline", lambda d: d["map"].__setitem__(first_key, d["map"][first_key] + "\n"),
         {"keyword": "pattern", "path": f"/map/{first_key}", "rule": "registry id must end at end of input (D-06)"}),
    ]
    for name, mutate, expect in cases:
        d = copy.deepcopy(base)
        mutate(d)
        write_fixture(out, "error-codes", "invalid", name, d, expect)

    cid = json.loads((Path(src) / CHECK_IDS).read_text(encoding="utf-8"))
    write_fixture(out, "check-ids", "valid", "check-ids", None, raw=(Path(src) / CHECK_IDS).read_text(encoding="utf-8"))
    cases = [
        ("check-id-missing-chk-prefix", lambda d: d["checks"].__setitem__(0, "manifest.hash"),
         {"keyword": "pattern", "path": "/checks/0", "rule": "check ids start with chk."}),
        ("check-id-duplicate", lambda d: d["checks"].append(d["checks"][0]),
         {"keyword": "uniqueItems", "rule": "check ids are unique"}),
        ("check-id-empty-list", lambda d: d.__setitem__("checks", []),
         {"keyword": "minItems", "path": "/checks", "rule": "at least one check"}),
        ("statuses-missing-not-run", lambda d: d.__setitem__("statuses", ["pass", "fail"]),
         {"keyword": "const", "path": "/statuses", "rule": "exactly pass, fail, not_run in that order"}),
        ("extra-top-level-field", lambda d: d.__setitem__("version", 1),
         {"keyword": "additionalProperties", "rule": "file has exactly checks and statuses"}),
        ("check-id-trailing-newline", lambda d: d["checks"].__setitem__(0, d["checks"][0] + "\n"),
         {"keyword": "pattern", "path": "/checks/0", "rule": "check id must end at end of input (D-06)"}),
        ("check-id-unknown-name", lambda d: d["checks"].__setitem__(0, "chk.bogus.name"),
         {"keyword": "enum", "path": "/checks/0", "rule": "check id must be one of the 14 named checks in docs/34 section 9.1 (item 3)"}),
    ]
    for name, mutate, expect in cases:
        d = copy.deepcopy(cid)
        mutate(d)
        write_fixture(out, "check-ids", "invalid", name, d, expect)


# ---------------------------------------------------------------- manifest
MANIFEST_SEMANTIC = {
    # vector id -> rule text (schema accepts; TS rejects). Recorded as schema-weaker findings.
    "manifest-t-greater-than-n": "t > n (manifest.ts:71)",
    "manifest-duplicate-trustee-key": "duplicate trustee sign_pk (manifest.ts:76)",
    "manifest-time-order": "voting_close not after voting_open (manifest.ts:95)",
    "manifest-duplicate-contest": "duplicate contest id (manifest.ts:99)",
    "manifest-k-equals-n": "k-of-n selection_limit must be < option count (manifest.ts:121)",
}
MANIFEST_SCHEMA = {
    # vector id -> expected JSON Schema keyword and path (schema rejects)
    "manifest-unknown-proto": ("const", "/proto", "E_VERSION: proto other than qv1-r255-sha2"),
    "manifest-unknown-field": ("additionalProperties", "", "E_SCHEMA: unknown top-level field"),
    "manifest-uppercase-hex": ("pattern", "/election_id", "E_SCHEMA: hex must be lowercase"),
    "manifest-bidi-label": ("pattern", "/contests/0/options/0/label", "E_MANIFEST: bidi control in free text"),
    "manifest-beacon-tie-break": ("enum", "/contests/1/tie_break/type", "E_MANIFEST: beacon unavailable in suite v1"),
    "manifest-floor-without-ack": ("const", "/privacy_ack", "E_MANIFEST: floor below 10 needs privacy_ack"),
}


def derive_manifest(src, out):
    doc = json.loads((Path(src) / MANIFEST_VECTORS).read_text(encoding="utf-8"))
    vectors = {v["id"]: v for v in doc["vectors"]}
    base = vectors["manifest-valid"]["input"]["manifest"]
    write_fixture(out, "manifest", "valid", "manifest-valid", base)
    for vid, (kw, path, rule) in MANIFEST_SCHEMA.items():
        body = vectors[vid]["input"]["manifest"]
        ts = vectors[vid]["expect"]
        write_fixture(out, "manifest", "invalid", vid, body, {
            "keyword": kw, "path": path, "rule": rule, "vector": f"{MANIFEST_VECTORS}#{vid}",
            "ts_expect": ts, "roll_size": vectors[vid]["input"]["roll_size"],
        })
    for vid, rule in MANIFEST_SEMANTIC.items():
        body = vectors[vid]["input"]["manifest"]
        write_fixture(out, "manifest", "semantic-only", vid, body, {
            "gap": rule, "vector": f"{MANIFEST_VECTORS}#{vid}", "ts_expect": vectors[vid]["expect"],
            "roll_size": vectors[vid]["input"]["roll_size"],
        })
    # Rule-named mutations of the valid vector (keyword expectations are declared, then checked).
    mutations = [
        ("mutation-missing-election-id", ["election_id"], "delete", ("required", "", "election_id is required")),
        ("mutation-n-above-32", ["n"], 33, ("maximum", "/n", "n bounded 1..32")),
        ("mutation-created-not-iso-format", ["created"], "2026-10-21 12:00:00", ("pattern", "/created", "timestamp shape YYYY-MM-DDTHH:MM:SSZ")),
        ("mutation-unknown-contest-method", ["contests", 0, "method"], "plurality", ("enum", "/contests/0/method", "method enum")),
        ("mutation-roll-root-without-size", ["roll", "size"], "delete", ("dependentRequired", "/roll", "roll.root and roll.size go together")),
        ("mutation-min-selections-nonzero", ["contests", 0, "min_selections"], 1, ("const", "/contests/0/min_selections", "min_selections is 0 (types.ts:45 type)")),
        ("mutation-max-per-voter-zero", ["ballots", "max_per_voter"], 0, ("minimum", "/ballots/max_per_voter", "max_per_voter >= 1 (manifest.ts:142)")),
        ("mutation-quorum-unknown-type", ["quorum"], {"type": "majority"}, ("enum", "/quorum/type", "quorum type fraction or count")),
        ("mutation-quorum-count-with-num", ["quorum"], {"type": "count", "value": 3, "num": 1}, ("not", "/quorum", "count forbids num")),
        ("mutation-yes-no-selection-limit-2", ["contests", 0, "selection_limit"], 2, ("const", "/contests/0/selection_limit", "yes-no selection_limit is 1 (manifest.ts:109)")),
        ("mutation-rule-on-single-choice", ["contests", 1, "rule"], {"type": "threshold", "num": 1, "den": 2, "basis": "counted", "strict": True}, ("not", "/contests/1", "rule only for yes-no (manifest.ts:125)")),
        ("mutation-tie-break-option-on-lexicographic", ["contests", 1, "tie_break", "option"], "ann", ("not", "/contests/1/tie_break", "tie_break.option only for status-quo (manifest.ts:131)")),
        ("mutation-extra-contest-field", ["contests", 0, "weight"], 2, ("additionalProperties", "/contests/0", "contest object is closed")),
        ("mutation-witness-quietvote-prefix", ["bb", "witnesses"], [{"name": "quietvote/w1", "pk": "22" * 32}], ("pattern", "/bb/witnesses/0/name", "witness name must not use quietvote/ (manifest.ts:88)")),
        ("mutation-floor-below-10-without-ack", ["min_counted_ballots"], 5, ("required", "", "floor below 10 requires privacy_ack (manifest.ts:141)")),
        ("mutation-min-counted-with-ack-false", ["min_counted_ballots"], 5, ("const", "/privacy_ack", "floor below 10 requires privacy_ack true")),
        ("mutation-trustee-index-zero", ["trustees", 0, "index"], 0, ("minimum", "/trustees/0/index", "trustee index 1..32")),
    ]
    for name, path, value, (kw, ptr, rule) in mutations:
        body = copy.deepcopy(base)
        if path:
            if value == "delete":
                _del(body, path)
            else:
                _set(body, path, value)
        if name == "mutation-floor-below-10-without-ack":
            _del(body, ["privacy_ack"])
        if name == "mutation-min-counted-with-ack-false":
            body["privacy_ack"] = False
        write_fixture(out, "manifest", "invalid", name, body, {
            "keyword": kw, "path": ptr, "rule": rule, "derived_from": "manifest-valid",
        })


# Rules in manifest.ts that the PR #71 vectors do not cover. Each is checked against the
# TS implementation by the cross-check; "gap" means the schema accepts and TS rejects.
EXTRA_SEMANTIC = [
    ("manifest-impossible-calendar-date", ["created"], "2026-02-30T12:00:00Z",
     "timestamp shape matches but 2026-02-30 is not a real date (manifest.ts:13-19 validTs)"),
    ("manifest-title-not-nfc", ["title"], "Cafe\u0301 vote",
     "free text must be NFC (manifest.ts:68)"),
    ("manifest-title-length-utf16", ["title"], "\U0001F5F3" * 200,
     "length limit counts UTF-16 units in TS (str(256)); 200 astral chars = 400 units, 200 code points"),
    ("manifest-quorum-fraction-num-over-den", ["quorum"], {"type": "fraction", "num": 5, "den": 3, "basis": "roll"},
     "quorum fraction must satisfy num <= den (manifest.ts:136)"),
    ("manifest-rule-num-over-den", ["contests", 0, "rule"], {"type": "threshold", "num": 3, "den": 2, "basis": "yes+no", "strict": True},
     "threshold rule fraction must be <= 1 (manifest.ts:126 rule fraction > 1)"),
    ("manifest-approval-winners-over-options", ["contests", 2, "winners"], 5,
     "approval winners must not exceed option count (manifest.ts:118 and 122)"),
    ("manifest-status-quo-option-unknown", ["contests", 0, "tie_break", "option"], "zz",
     "status-quo option must be one of the contest's option ids (manifest.ts:130)"),
    ("manifest-n-not-trustee-count", ["n"], 2,
     "n must equal trustees.length (manifest.ts:71)"),
    ("manifest-trustee-index-order", ["trustees", 0, "index"], 2,
     "trustee index must be 1..n in order (manifest.ts:75)"),
    ("manifest-witness-quorum-over-witnesses", ["bb", "witness_quorum"], 2,
     "witness_quorum cannot exceed listed witnesses (manifest.ts:90)"),
]
EXTRA_INVALID = [
    ("mutation-witness-name-zwnbsp", ["bb", "witnesses"], [{"name": "a\ufeffb", "pk": "33" * 32}],
     ("pattern", "/bb/witnesses/0/name", "witness name excludes JS whitespace incl. U+FEFF (schema.ts:27; D-12)")),
    ("mutation-contest-id-trailing-newline", ["contests", 0, "id"], "budget\n",
     ("pattern", "/contests/0/id", "ids match ID_RE with end-of-input; a trailing newline is not allowed (schema.ts:24)")),
]


# Valid variants of the base manifest (derived; the TS side must accept each).
VALID_VARIANTS = [
    ("manifest-valid-quorum-fraction", lambda b: b.__setitem__("quorum", {"type": "fraction", "num": 1, "den": 3, "basis": "roll"})),
    ("manifest-valid-quorum-count", lambda b: b.__setitem__("quorum", {"type": "count", "value": 3})),
    ("manifest-valid-floor-10-without-ack", lambda b: (b.__setitem__("min_counted_ballots", 10), b.pop("privacy_ack"))),
    ("manifest-valid-witnesses", lambda b: b["bb"].update({"witnesses": [{"name": "w1", "pk": "33" * 32}], "witness_quorum": 1})),
    # U+001C is not whitespace in JS \s (TS accepts); Python \s would reject it (D-12).
    ("manifest-valid-witness-name-c0-separator", lambda b: b["bb"].update({"witnesses": [{"name": "a\x1cb", "pk": "33" * 32}], "witness_quorum": 1})),
]


def derive_manifest_valid_variants(base, out):
    for name, mutate in VALID_VARIANTS:
        body = copy.deepcopy(base)
        mutate(body)
        write_fixture(out, "manifest", "valid", name, body)


def derive_manifest_extra(base, out):
    for name, path, value, rule in EXTRA_SEMANTIC:
        body = copy.deepcopy(base)
        if name == "manifest-witness-quorum-over-witnesses":
            body["bb"]["witnesses"] = [{"name": "w1", "pk": "22" * 32}]
        _set(body, path, value)
        write_fixture(out, "manifest", "semantic-only", name, body, {"gap": rule, "derived_from": "manifest-valid", "roll_size": 10})
    for name, path, value, (kw, ptr, rule) in EXTRA_INVALID:
        body = copy.deepcopy(base)
        _set(body, path, value)
        write_fixture(out, "manifest", "invalid", name, body, {"keyword": kw, "path": ptr, "rule": rule, "derived_from": "manifest-valid"})


# ---------------------------------------------------------------- group policy draft (M3)
GOV_CASES = "conformance/governance/v1/cases.json"
TEMPLATE_SOURCE = "packages/protocol/src/group-policy-draft.ts:152-185"


def group_policy_template(name):
    """Literal transcription of groupPolicyTemplate (group-policy-draft.ts:152-185).

    The cross-check (validate_schemas.py --crosscheck) compares this output with the TS
    function's output, so a transcription error is reported, not silently kept.
    """
    def c(quorum_bp, num, den, cmp, review, vote):
        return {"quorum_bp": quorum_bp, "threshold": {"num": num, "den": den, "cmp": cmp, "base": "yes_no"},
                "min_review_hours": review, "min_voting_hours": vote}
    draft = {
        "format": "qv-group-policy-draft/1",
        "policy": {
            "stewards": {"approval": {"k": 2, "n": 3}, "term_days": 365, "max_consecutive_terms": 2},
            "enrollment": {"approval": "steward", "invite_ttl_hours": 336, "vouches": 0, "label_policy": "pseudonym_ok"},
            "proposals": {"who": "any_member", "sponsors_required": 0, "min_review_hours": 168, "max_open_per_member": 3, "max_text_chars": 20000},
            "elections": {"min_notice_hours": 72, "min_voting_hours": 72, "max_voting_hours": 720, "revoting": "allowed",
                          "trustees": {"min_n": 5, "min_t": 3, "independence": "require"}, "roll_churn_alarm_bp": 1000,
                          "extension": {"allowed_if": "quorum_unmet", "max_hours": 72, "max_times": 1}},
            "decision_classes": {"ordinary": c(2000, 1, 2, "gt", 168, 72), "bylaw": c(4000, 2, 3, "gte", 336, 168),
                                 "rules": c(5000, 2, 3, "gte", 336, 168), "entrenched": c(6000, 3, 4, "gte", 504, 240)},
            "tie_break": {"yes_no": "status_quo", "multi_winner": "drand_lot"},
            "disputes": {"window_hours": 168, "arbiters": {"count": 3, "selection": "sortition", "exclude": ["stewards", "trustees", "proposers", "challengers"]},
                         "grounds": ["G1_MISSING_BALLOT", "G2_VERIFY_FAIL", "G3_ROLL_ERROR", "G4_PROCEDURE", "G5_CONFLICT", "G6_OTHER"]},
            "halt": {"authority": "stewards_k_or_trustees_t", "max_hours_each": 72, "max_halts": 2, "max_total_hours": 168},
            "disclosure": {"roll_labels": "members", "result_detail": "full_counts"},
            "retention_profile": "default-v1",
        },
        "suggested_election": {"decision_class": "ordinary", "voting_hours": 168},
    }
    p = draft["policy"]
    if name == "association":
        p["stewards"]["approval"] = {"k": 3, "n": 5}
        p["proposals"]["who"] = "sponsored"; p["proposals"]["sponsors_required"] = 2; p["proposals"]["min_review_hours"] = 336
        p["elections"]["revoting"] = "single"
        p["decision_classes"]["ordinary"]["quorum_bp"] = 3000; p["decision_classes"]["bylaw"]["quorum_bp"] = 5000
        p["decision_classes"]["rules"]["quorum_bp"] = 6000
        p["decision_classes"]["rules"]["threshold"] = {"num": 3, "den": 4, "cmp": "gte", "base": "yes_no"}
        p["tie_break"]["multi_winner"] = "runoff"; p["disputes"]["window_hours"] = 336
        p["disputes"]["arbiters"]["selection"] = "named"; draft["suggested_election"]["voting_hours"] = 240
    elif name == "collective":
        p["stewards"]["approval"] = {"k": 1, "n": 2}; p["enrollment"]["approval"] = "auto"; p["proposals"]["min_review_hours"] = 24
        p["elections"]["trustees"] = {"min_n": 3, "min_t": 2, "independence": "warn"}
        p["decision_classes"]["ordinary"]["quorum_bp"] = 0; p["decision_classes"]["bylaw"]["quorum_bp"] = 2500
        p["decision_classes"]["rules"]["quorum_bp"] = 4000
        p["disputes"]["window_hours"] = 72; draft["suggested_election"]["voting_hours"] = 48
    elif name != "foundation":
        raise ValueError(name)
    return draft


def derive_group_policy(out):
    write_fixture(out, "group-policy-draft", "valid", "template-foundation", group_policy_template("foundation"))
    write_fixture(out, "group-policy-draft", "valid", "template-association", group_policy_template("association"))
    base = group_policy_template("foundation")
    invalid = [
        ("policy-unknown-field", lambda d: d["policy"].__setitem__("extra", 1), ("additionalProperties", "/policy", "unknown policy field is E_RULES_SCHEMA (group-policy-draft.ts:97)")),
        ("format-wrong", lambda d: d.__setitem__("format", "qv-group-policy-draft/2"), ("const", "/format", "format literal")),
        ("steward-approval-n-16", lambda d: d["policy"]["stewards"]["approval"].__setitem__("n", 16), ("maximum", "/policy/stewards/approval/n", "int(1,15) (group-policy-draft.ts:61)")),
        ("decision-classes-missing-entrenched", lambda d: d["policy"]["decision_classes"].pop("entrenched"), ("required", "/policy/decision_classes", "all four classes required")),
        ("tie-break-yes-no-not-status-quo", lambda d: d["policy"]["tie_break"].__setitem__("yes_no", "declare_tie"), ("const", "/policy/tie_break/yes_no", "status_quo literal")),
        ("disclosure-result-detail-partial", lambda d: d["policy"]["disclosure"].__setitem__("result_detail", "partial"), ("const", "/policy/disclosure/result_detail", "full_counts literal")),
        ("threshold-cmp-eq", lambda d: d["policy"]["decision_classes"]["ordinary"]["threshold"].__setitem__("cmp", "eq"), ("enum", "/policy/decision_classes/ordinary/threshold/cmp", "gt or gte")),
        ("halt-authority-unknown", lambda d: d["policy"]["halt"].__setitem__("authority", "judges"), ("enum", "/policy/halt/authority", "halt authority enum")),
        ("arbiter-exclude-unknown", lambda d: d["policy"]["disputes"]["arbiters"]["exclude"].__setitem__(0, "judges"), ("enum", "/policy/disputes/arbiters/exclude/0", "exclusion enum")),
        ("ground-unknown", lambda d: d["policy"]["disputes"]["grounds"].__setitem__(0, "G7"), ("enum", "/policy/disputes/grounds/0", "ground enum")),
        ("suggested-class-unknown", lambda d: d["suggested_election"].__setitem__("decision_class", "superclass"), ("enum", "/suggested_election/decision_class", "class enum")),
        ("invite-ttl-zero", lambda d: d["policy"]["enrollment"].__setitem__("invite_ttl_hours", 0), ("minimum", "/policy/enrollment/invite_ttl_hours", "int(1,2160)")),
        ("retention-profile-changed", lambda d: d["policy"].__setitem__("retention_profile", "forever"), ("const", "/policy/retention_profile", "default-v1 literal")),
        ("arbiter-count-even", lambda d: d["policy"]["disputes"]["arbiters"].__setitem__("count", 4), ("not", "/policy/disputes/arbiters/count", "arbiter count must be odd (group-policy-draft.ts:121)")),
        ("duplicate-ground", lambda d: d["policy"]["disputes"]["grounds"].__setitem__(1, "G1_MISSING_BALLOT"), ("uniqueItems", "/policy/disputes/grounds", "duplicate ground (group-policy-draft.ts:123)")),
        ("sponsored-without-sponsor", lambda d: (d["policy"]["proposals"].__setitem__("who", "sponsored")), ("minimum", "/policy/proposals/sponsors_required", "sponsored needs >= 1 sponsor (group-policy-draft.ts:117)")),
        ("halt-enabled-zero-halts", lambda d: d["policy"]["halt"].__setitem__("max_halts", 0), ("minimum", "/policy/halt/max_halts", "enabled halt authority needs >= 1 halt (group-policy-draft.ts:124)")),
        ("entrenched-quorum-below-60", lambda d: d["policy"]["decision_classes"]["entrenched"].__setitem__("quorum_bp", 5000), ("minimum", "/policy/decision_classes/entrenched/quorum_bp", "entrenched quorum >= 6000 (group-policy-draft.ts:131)")),
        ("entrenched-cmp-gt", lambda d: d["policy"]["decision_classes"]["entrenched"]["threshold"].__setitem__("cmp", "gt"), ("const", "/policy/decision_classes/entrenched/threshold/cmp", "entrenched threshold must use gte (group-policy-draft.ts:132)")),
    ]
    for name, mutate, (kw, ptr, rule) in invalid:
        d = copy.deepcopy(base)
        mutate(d)
        write_fixture(out, "group-policy-draft", "invalid", name, d, {"keyword": kw, "path": ptr, "rule": rule, "derived_from": "template-foundation"})
    semantic = [
        ("approval-k-over-n", lambda d: d["policy"]["stewards"]["approval"].update({"k": 4, "n": 3}), "approval cannot exceed steward count (group-policy-draft.ts:116)"),
        ("trustee-min-t-not-majority", lambda d: d["policy"]["elections"]["trustees"].update({"min_n": 4, "min_t": 2}), "trustee threshold must be a strict majority (group-policy-draft.ts:120)"),
        ("trustee-min-t-over-n", lambda d: d["policy"]["elections"]["trustees"].update({"min_n": 3, "min_t": 5}), "trustee threshold cannot exceed count (group-policy-draft.ts:119)"),
        ("max-voting-below-min", lambda d: d["policy"]["elections"].update({"min_voting_hours": 72, "max_voting_hours": 48}), "maximum voting cannot be below minimum (group-policy-draft.ts:118)"),
        ("threshold-num-over-den", lambda d: d["policy"]["decision_classes"]["ordinary"]["threshold"].update({"num": 3, "den": 2}), "threshold cannot exceed one (group-policy-draft.ts:127)"),
        ("class-min-voting-over-max", lambda d: (d["policy"]["elections"].update({"max_voting_hours": 336}), d["policy"]["decision_classes"]["bylaw"].update({"min_voting_hours": 720})), "class minimum exceeds maximum (group-policy-draft.ts:128)"),
        ("suggested-voting-below-effective-min", lambda d: d["suggested_election"].update({"voting_hours": 24}), "suggested duration below effective minimum (group-policy-draft.ts:134-137)"),
        ("entrenched-ratio-below-three-quarters", lambda d: d["policy"]["decision_classes"]["entrenched"]["threshold"].update({"num": 2, "den": 3}), "entrenched threshold must be >= 3/4 (group-policy-draft.ts:132)"),
        ("literal-template-collective-T3", None, "literal T3 conflicts: 48h suggested vs 168h effective minimum (docs/GROUP-POLICY-DRAFT.md literal T3 section)"),
    ]
    for name, mutate, rule in semantic:
        if mutate is None:
            d = group_policy_template("collective")
        else:
            d = copy.deepcopy(base)
            mutate(d)
        write_fixture(out, "group-policy-draft", "semantic-only", name, d, {"gap": rule, "derived_from": "template-foundation", "template_source": TEMPLATE_SOURCE})


def derive_governance(src, out):
    cases = json.loads((Path(src) / GOV_CASES).read_text(encoding="utf-8"))
    by_id = {c["id"]: c for c in cases["cases"]}
    for cid, case in by_id.items():
        if case["status"] in ("VERIFIED", "INCOMPLETE"):
            write_fixture(out, "governance-rules", "valid", cid, case["input"], {
                "vector": f"{GOV_CASES}#{cid}", "status": case["status"], "active_version": case.get("active_version"),
            })
    genesis = copy.deepcopy(by_id["genesis"]["input"])
    amendment = copy.deepcopy(by_id["amendment-trusted-harness-approval"]["input"])
    cases_inv = [
        ("format-wrong", genesis, lambda d: d.__setitem__("format", "qv-governance-export/2"), ("const", "/format", "export profile literal (governance.ts:169)")),
        ("rules-empty", genesis, lambda d: d.__setitem__("rules", []), ("minItems", "/rules", "history length 1..128 (governance.ts:170)")),
        ("unknown-export-field", genesis, lambda d: d.__setitem__("extra", 1), ("additionalProperties", "", "closed export (governance.ts:168)")),
        ("body-unknown-field", genesis, lambda d: d["rules"][0]["body"].__setitem__("extra", 1), ("additionalProperties", "/rules/0/body", "closed body (governance.ts:84)")),
        ("body-proto-wrong", genesis, lambda d: d["rules"][0]["body"].__setitem__("proto", "qv-governance/2"), ("const", "/rules/0/body/proto", "proto literal (governance.ts:85)")),
        ("body-kind-wrong", genesis, lambda d: d["rules"][0]["body"].__setitem__("kind", "group-rule"), ("const", "/rules/0/body/kind", "kind literal (governance.ts:85)")),
        ("group-id-uppercase", genesis, lambda d: d["rules"][0]["body"].__setitem__("group_id", d["rules"][0]["body"]["group_id"].upper()), ("pattern", "/rules/0/body/group_id", "lowercase hex (governance.ts:54,87)")),
        ("version-zero", genesis, lambda d: d["rules"][0]["body"].__setitem__("version", 0), ("minimum", "/rules/0/body/version", "version 1..64 (governance.ts:88)")),
        ("version-65", genesis, lambda d: d["rules"][0]["body"].__setitem__("version", 65), ("maximum", "/rules/0/body/version", "version 1..64 (governance.ts:88)")),
        ("steward-keys-empty", genesis, lambda d: d["rules"][0]["body"].__setitem__("steward_keys", []), ("minItems", "/rules/0/body/steward_keys", "steward count 1..15 (governance.ts:89)")),
        ("genesis-with-predecessor", genesis, lambda d: d["rules"][0]["body"].__setitem__("prev_rules_hash", "00" * 32), ("not", "/rules/0/body", "genesis has no predecessor (governance.ts:101)")),
        ("genesis-with-decision-class", genesis, lambda d: d["rules"][0]["body"].__setitem__("decision_class", "rules"), ("not", "/rules/0/body", "genesis has no decision class (governance.ts:101)")),
        ("genesis-with-ratification", genesis, lambda d: d["rules"][0].__setitem__("ratification", {"manifest_hash": "11" * 32}), ("not", "/rules/0", "genesis cannot have ratification (governance.ts:133)")),
        ("sigs-empty", genesis, lambda d: d["rules"][0].__setitem__("sigs", []), ("minItems", "/rules/0/sigs", "signature count 1..16 (governance.ts:125)")),
        ("sig-short", genesis, lambda d: d["rules"][0]["sigs"][0].__setitem__("sig", "ab" * 10), ("pattern", "/rules/0/sigs/0/sig", "sig is 64-byte hex (governance.ts:129)")),
        ("envelope-unknown-field", genesis, lambda d: d["rules"][0].__setitem__("extra", 1), ("additionalProperties", "/rules/0", "closed envelope (governance.ts:123)")),
        ("policy-unknown-field", genesis, lambda d: d["rules"][0]["body"]["policy"].__setitem__("extra", 1), ("additionalProperties", "/rules/0/body/policy", "closed policy (group-policy-draft.ts:97)")),
        ("amendment-missing-predecessor", amendment, lambda d: d["rules"][1]["body"].pop("prev_rules_hash"), ("required", "/rules/1/body", "amendment requires predecessor (governance.ts:103)")),
        ("amendment-class-ordinary", amendment, lambda d: d["rules"][1]["body"].__setitem__("decision_class", "ordinary"), ("enum", "/rules/1/body/decision_class", "rules or entrenched (governance.ts:104)")),
    ]
    for name, base, mutate, (kw, ptr, rule) in cases_inv:
        d = copy.deepcopy(base)
        mutate(d)
        write_fixture(out, "governance-rules", "invalid", name, d, {"keyword": kw, "path": ptr, "rule": rule, "derived_from": "genesis" if base is genesis else "amendment-trusted-harness-approval"})


def build_parser():
    # --out has no default: the output directory is removed before writing, so the generator
    # refuses to pick a target silently (review item 14). Pass protocol/fixtures explicitly.
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True, help="PR #71 checkout root (read-only)")
    ap.add_argument("--out", required=True, help="output directory (removed and rewritten); e.g. protocol/fixtures")
    return ap


def main(argv=None):
    args = build_parser().parse_args(argv)
    out = Path(args.out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    derive_registry(args.source, out)
    derive_manifest(args.source, out)
    doc = json.loads((Path(args.source) / MANIFEST_VECTORS).read_text(encoding="utf-8"))
    base = {v["id"]: v for v in doc["vectors"]}["manifest-valid"]["input"]["manifest"]
    derive_manifest_extra(base, out)
    derive_manifest_valid_variants(base, out)
    derive_group_policy(out)
    derive_governance(args.source, out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
