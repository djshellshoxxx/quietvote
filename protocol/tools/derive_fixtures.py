#!/usr/bin/env python3
"""Derive protocol/fixtures/* from PR #71 test vectors (B2A-SCHEMAS).

Usage: python3 -I protocol/tools/derive_fixtures.py --source <pr71-root> [--out <dir>]

Default --out is protocol/fixtures in this repo. The committed fixtures must equal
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
    ("mutation-contest-id-trailing-newline", ["contests", 0, "id"], "budget\n",
     ("pattern", "/contests/0/id", "ids match ID_RE with end-of-input; a trailing newline is not allowed (schema.ts:24)")),
]


# Valid variants of the base manifest (derived; the TS side must accept each).
VALID_VARIANTS = [
    ("manifest-valid-quorum-fraction", lambda b: b.__setitem__("quorum", {"type": "fraction", "num": 1, "den": 3, "basis": "roll"})),
    ("manifest-valid-quorum-count", lambda b: b.__setitem__("quorum", {"type": "count", "value": 3})),
    ("manifest-valid-floor-10-without-ack", lambda b: (b.__setitem__("min_counted_ballots", 10), b.pop("privacy_ack"))),
    ("manifest-valid-witnesses", lambda b: b["bb"].update({"witnesses": [{"name": "w1", "pk": "33" * 32}], "witness_quorum": 1})),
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


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True, help="PR #71 checkout root (read-only)")
    ap.add_argument("--out", default=str(Path(__file__).resolve().parents[1] / "fixtures"))
    args = ap.parse_args(argv)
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
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
