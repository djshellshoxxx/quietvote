#!/usr/bin/env python3
"""Validate protocol/schemas/*.schema.json against protocol/fixtures (B2A-SCHEMAS).

Usage:
  python3 -I protocol/tools/validate_schemas.py --all
  python3 -I protocol/tools/validate_schemas.py --pins
  python3 -I protocol/tools/validate_schemas.py --fixtures
  QV_PR71_ROOT=<pr71 checkout> python3 -I protocol/tools/validate_schemas.py --crosscheck

Fixture layout (per schema NAME, from NAME.schema.json):
  protocol/fixtures/NAME/valid/*.json             must validate
  protocol/fixtures/NAME/invalid/*.json           must be rejected; sibling
      *.expect.json holds {"keyword": "<jsonschema keyword>", "path": "<optional JSON pointer>", "rule": "..."}
  protocol/fixtures/NAME/semantic-only/*.json     schema MUST ACCEPT (rule is not
      expressible in JSON Schema 2020-12; the TS implementation rejects). Sibling
      *.expect.json documents the gap. Each is a recorded schema-weaker finding.

Pins: protocol/schemas/data/provenance.json records sha256 of every copied PR #71 file.
With QV_PR71_ROOT set, the PR #71 source files are also compared byte-for-byte.

Stdlib + python3 jsonschema only. No network.
"""
import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

PROTOCOL_DIR = Path(__file__).resolve().parents[1]
DRAFT_2020_12 = "https://json-schema.org/draft/2020-12/schema"
REQUIRED_META = ("$id", "title", "description", "x-qv-source")
SCHEMA_SUFFIX = ".schema.json"


def discover_schemas(schema_dir):
    return sorted(Path(schema_dir).glob("*" + SCHEMA_SUFFIX))


def schema_name(path):
    name = Path(path).name
    return name[: -len(SCHEMA_SUFFIX)] if name.endswith(SCHEMA_SUFFIX) else name


def check_metadata(doc):
    problems = []
    if doc.get("$schema") != DRAFT_2020_12:
        problems.append(f"$schema must be {DRAFT_2020_12}")
    for key in REQUIRED_META:
        if key not in doc:
            problems.append(f"missing {key}")
    src = doc.get("x-qv-source")
    if "x-qv-source" in doc and (not isinstance(src, list) or not src):
        problems.append("x-qv-source must be a non-empty list of file:line citations")
    return problems


def check_schema_document(doc):
    try:
        Draft202012Validator.check_schema(doc)
    except SchemaError as e:
        return [f"invalid schema document: {e.message}"]
    return []


def _registry(schema_dir):
    resources = []
    for path in discover_schemas(schema_dir):
        doc = json.loads(path.read_text(encoding="utf-8"))
        resources.append((doc["$id"], Resource.from_contents(doc, default_specification=DRAFT202012)))
    return Registry().with_resources(resources)


def _load_validator(protocol_dir, name):
    schema_dir = Path(protocol_dir) / "schemas"
    path = schema_dir / (name + SCHEMA_SUFFIX)
    doc = json.loads(path.read_text(encoding="utf-8"))
    return Draft202012Validator(doc, registry=_registry(schema_dir)), doc


def _pointer(error):
    """RFC 6901 JSON pointer of the failing instance; the document root is the empty string."""
    return "".join("/" + str(p).replace("~", "~0").replace("/", "~1") for p in error.absolute_path)


def check_all_fixtures(protocol_dir):
    """Return a list of failure strings; empty means every fixture behaves as declared."""
    protocol_dir = Path(protocol_dir)
    failures = []
    for path in discover_schemas(protocol_dir / "schemas"):
        name = schema_name(path)
        validator, _ = _load_validator(protocol_dir, name)
        fx = protocol_dir / "fixtures" / name
        for f in sorted((fx / "valid").glob("*.json")):
            if f.name.endswith(".expect.json"):
                continue
            errors = sorted(validator.iter_errors(json.loads(f.read_text(encoding="utf-8"))), key=str)
            if errors:
                failures.append(f"{name}: valid fixture rejected: {f.name}: {errors[0].message}")
        for f in sorted((fx / "invalid").glob("*.json")):
            if f.name.endswith(".expect.json"):
                continue
            failures += _check_invalid(validator, name, f)
        for f in sorted((fx / "semantic-only").glob("*.json")):
            if f.name.endswith(".expect.json"):
                continue
            errors = list(validator.iter_errors(json.loads(f.read_text(encoding="utf-8"))))
            if errors:
                failures.append(f"{name}: semantic-only fixture now rejected by schema: {f.name} ({errors[0].validator}); update its expect file")
    return failures


def _check_invalid(validator, name, f):
    expect_path = f.with_name(f.name[: -len(".json")] + ".expect.json")
    if not expect_path.exists():
        return [f"{name}: invalid fixture without expect sidecar: {f.name}"]
    expect = json.loads(expect_path.read_text(encoding="utf-8"))
    keyword = expect.get("keyword")
    errors = list(validator.iter_errors(json.loads(f.read_text(encoding="utf-8"))))
    if not errors:
        return [f"{name}: invalid fixture accepted: {f.name} (rule: {expect.get('rule', '?')})"]
    matches = [e for e in errors if e.validator == keyword]
    if not matches:
        got = sorted({e.validator for e in errors})
        return [f"{name}: expected keyword {keyword!r} not reported for {f.name}; got {got}"]
    if "path" in expect and not any(_pointer(e) == expect["path"] for e in matches):
        return [f"{name}: keyword {keyword!r} reported at {[_pointer(e) for e in matches]} not {expect['path']!r} for {f.name}"]
    return []


def _sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def check_pins(protocol_dir, pr71_root=None):
    """Compare copied files with the sha256 pins in schemas/data/provenance.json."""
    protocol_dir = Path(protocol_dir)
    prov_path = protocol_dir / "schemas" / "data" / "provenance.json"
    prov = json.loads(prov_path.read_text(encoding="utf-8"))
    problems = []
    for entry in prov["files"]:
        local = protocol_dir / "schemas" / entry["local"]
        if not local.exists():
            problems.append(f"local copy missing: {entry['local']}")
        elif _sha256(local) != entry["sha256"]:
            problems.append(f"local {entry['local']} sha256 mismatch (pinned {entry['sha256'][:12]}...)")
        if pr71_root is not None:
            src = Path(pr71_root) / entry["source"]
            if not src.exists():
                problems.append(f"source missing: {entry['source']}")
                continue
            if _sha256(src) != entry["sha256"]:
                problems.append(f"source {entry['source']} sha256 differs from pin (PR #71 commit {prov['source_commit'][:12]})")
            elif local.exists() and src.read_bytes() != local.read_bytes():
                problems.append(f"local {entry['local']} bytes differ from source {entry['source']}")
    return problems


def check_fixture_regeneration(protocol_dir, pr71_root):
    """Re-derive fixtures from the PR #71 source and require byte equality with the committed tree."""
    import filecmp
    import tempfile

    tools = str(Path(__file__).resolve().parent)
    if tools not in sys.path:
        sys.path.insert(0, tools)
    import derive_fixtures

    tmp = Path(tempfile.mkdtemp(prefix="qv-derive-"))
    try:
        derived = tmp / "fixtures"
        derive_fixtures.main(["--source", str(pr71_root), "--out", str(derived)])
        committed = Path(protocol_dir) / "fixtures"
        problems = []
        d_files = {p.relative_to(derived) for p in derived.rglob("*") if p.is_file()}
        c_files = {p.relative_to(committed) for p in committed.rglob("*") if p.is_file()}
        for rel in sorted(d_files ^ c_files):
            problems.append(f"fixture set differs: {rel}")
        for rel in sorted(d_files & c_files):
            if not filecmp.cmp(derived / rel, committed / rel, shallow=False):
                problems.append(f"fixture differs from derivation: {rel}")
        return problems
    finally:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)


TS_SOURCE_FILES = ("manifest.ts", "merkle.ts", "schema.ts", "types.ts")
TS_TOOLS = Path(__file__).resolve().parent / "ts_crosscheck"


def _manifest_items(protocol_dir):
    """All manifest fixtures with the rule kind they are declared as."""
    items = []
    fx = Path(protocol_dir) / "fixtures" / "manifest"
    for kind in ("valid", "invalid", "semantic-only"):
        for f in sorted((fx / kind).glob("*.json")):
            if f.name.endswith(".expect.json"):
                continue
            sidecar = f.with_name(f.name[: -len(".json")] + ".expect.json")
            expect = json.loads(sidecar.read_text(encoding="utf-8")) if sidecar.exists() else {}
            items.append({
                "id": f.stem, "kind": kind, "path": str(f), "expect": expect,
                "body": json.loads(f.read_text(encoding="utf-8")),
                "roll_size": expect.get("roll_size", 10),
            })
    return items


def run_ts_driver(pr71_root, sources, driver, payload):
    """Run a test-only TS driver against PR #71 sources under node strip-types.

    sources: file names in packages/protocol/src copied next to the driver.
    driver: file name in ts_crosscheck/ (copied as driver.ts).
    payload: JSON-serialisable object written to items.json for the driver.
    Uses the TEST-ONLY @quietvote/crypto stub (ts_crosscheck/stubs). Returns parsed stdout.
    Raises RuntimeError if node or the source is unavailable.
    """
    import shutil
    import subprocess
    import tempfile

    node = shutil.which("node")
    if node is None:
        raise RuntimeError("node not on PATH")
    src = Path(pr71_root) / "packages" / "protocol" / "src"
    for name in sources:
        if not (src / name).exists():
            raise RuntimeError(f"missing PR #71 source {src / name}")
    work = Path(tempfile.mkdtemp(prefix="qv-ts-xcheck-"))
    try:
        for name in sources:
            shutil.copy(src / name, work / name)
        shutil.copy(TS_TOOLS / driver, work / "driver.ts")
        shutil.copytree(TS_TOOLS / "stubs" / "@quietvote", work / "node_modules" / "@quietvote")
        (work / "package.json").write_text('{"type":"module"}\n', encoding="utf-8")
        (work / "items.json").write_text(json.dumps(payload), encoding="utf-8")
        env = dict(os.environ, NODE_OPTIONS="--max-old-space-size=3072", QV_TEST_ONLY_CRYPTO_STUB="1")
        proc = subprocess.run(
            [node, "--experimental-strip-types", "driver.ts", "items.json"],
            cwd=work, capture_output=True, text=True, timeout=300, env=env,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"node exited {proc.returncode}: {proc.stderr.strip()[:400]}")
        return json.loads(proc.stdout)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def run_ts_manifest(pr71_root, items):
    """PR #71 validateManifest (manifest.ts) on items; returns {id: result}."""
    payload = [{"id": i["id"], "body": i["body"], "roll_size": i["roll_size"]} for i in items]
    out = run_ts_driver(pr71_root, TS_SOURCE_FILES, "driver.ts", payload)
    return {r["id"]: r for r in out}


def crosscheck_manifest(protocol_dir, pr71_root):
    """Compare schema verdicts with the PR #71 TS verdicts on every manifest fixture.

    Returns (rows, unexpected). unexpected lists fixtures where the schema and the TS
    implementation disagree in a way that is not a documented semantic-only gap.
    """
    protocol_dir = Path(protocol_dir)
    validator, _ = _load_validator(protocol_dir, "manifest")
    items = _manifest_items(protocol_dir)
    ts = run_ts_manifest(pr71_root, items)
    rows, unexpected = [], []
    for it in items:
        schema_errors = list(validator.iter_errors(it["body"]))
        schema_ok = not schema_errors
        r = ts[it["id"]]
        ts_ok = bool(r["ok"])
        ts_error = r.get("error")
        if schema_ok == ts_ok:
            verdict = "agree"
        elif it["kind"] == "semantic-only" and schema_ok and not ts_ok:
            verdict = "gap"
        else:
            verdict = "UNEXPECTED"
        row = {
            "fixture": it["id"], "kind": it["kind"], "schema": "accept" if schema_ok else "reject",
            "ts": "accept" if ts_ok else f"reject {ts_error}", "verdict": verdict,
            "schema_keyword": schema_errors[0].validator if schema_errors else None,
        }
        expected_ts = it["expect"].get("ts_expect", {}).get("error")
        mismatch = expected_ts is not None and ts_error != expected_ts
        if mismatch:
            row["ts_error_mismatch"] = f"vector says {expected_ts}, TS says {ts_error}"
        rows.append(row)
        if it["kind"] == "valid":
            bad = not (schema_ok and ts_ok)
        elif it["kind"] == "invalid":
            bad = schema_ok or ts_ok  # both must reject
        else:  # semantic-only: documented gap, schema must accept and TS must reject
            bad = (not schema_ok) or ts_ok
        if bad or mismatch:  # a TS error-code mismatch fails the run (D-04)
            unexpected.append(row)
    return rows, unexpected


CHECK_ID_TABLE_RE = re.compile(r"^\| \d+ \| `(chk\.[a-z0-9_.]+)` \|", re.MULTILINE)


def check_check_id_table(protocol_dir, pr71_root):
    """Compare the check-id enum in check-ids.schema.json with the docs/34 section 9.1 table
    in PR #71 (review item 3). Returns a list of problem strings (empty = match)."""
    doc = json.loads((protocol_dir / "schemas" / "check-ids.schema.json").read_text(encoding="utf-8"))
    enum = doc["properties"]["checks"]["items"]["enum"]
    text = (Path(pr71_root) / "docs" / "34-test-vectors-conformance.md").read_text(encoding="utf-8")
    table = CHECK_ID_TABLE_RE.findall(text)
    problems = []
    if len(table) != 14:
        problems.append(f"docs/34 check table: expected 14 rows, found {len(table)}")
    if sorted(table) != sorted(enum):
        problems.append(f"check-ids enum differs from docs/34 table: only-schema={sorted(set(enum) - set(table))} "
                        f"only-docs={sorted(set(table) - set(enum))}")
    if len(set(enum)) != len(enum):
        problems.append("check-ids enum has duplicates")
    return problems


def check_lifecycle(protocol_dir, pr71_root):
    """Run the lifecycle validator (node protocol/state/validate-lifecycle.mjs). With pr71_root,
    the validator also compares transitions with lifecycle.ts STEPS (review item 4)."""
    import shutil
    import subprocess

    node = shutil.which("node")
    if node is None:
        return ["lifecycle validator not run: node not on PATH"]
    env = dict(os.environ)
    if pr71_root:
        env["QV_PR71_ROOT"] = str(pr71_root)
    else:
        env.pop("QV_PR71_ROOT", None)
    script = protocol_dir / "state" / "validate-lifecycle.mjs"
    proc = subprocess.run([node, str(script)], capture_output=True, text=True, timeout=120, env=env)
    if proc.returncode != 0:
        return [f"lifecycle: {line}" for line in (proc.stdout + proc.stderr).strip().splitlines()[:20]]
    return []


TS_POLICY_SOURCE_FILES = ("group-policy-draft.ts", "schema.ts")
POLICY_TEMPLATES = ("foundation", "association", "collective")


def _policy_items(protocol_dir):
    items = []
    fx = Path(protocol_dir) / "fixtures" / "group-policy-draft"
    for kind in ("valid", "invalid", "semantic-only"):
        for f in sorted((fx / kind).glob("*.json")):
            if f.name.endswith(".expect.json"):
                continue
            items.append({"id": f.stem, "kind": kind, "draft": json.loads(f.read_text(encoding="utf-8"))})
    return items


def crosscheck_group_policy(protocol_dir, pr71_root):
    """Schema vs PR #71 validateGroupPolicyDraft on every group-policy-draft fixture,
    plus literal equality of the transcribed templates with TS groupPolicyTemplate output.
    Returns (rows, unexpected)."""
    protocol_dir = Path(protocol_dir)
    validator, _ = _load_validator(protocol_dir, "group-policy-draft")
    items = _policy_items(protocol_dir)
    out = run_ts_driver(pr71_root, TS_POLICY_SOURCE_FILES, "driver_policy.ts",
                        [{"id": i["id"], "draft": i["draft"]} for i in items])
    ts = {r["id"]: r for r in out["results"]}
    rows, unexpected = [], []
    for it in items:
        schema_ok = not list(validator.iter_errors(it["draft"]))
        r = ts[it["id"]]
        ts_ok = bool(r["valid"])
        row = {"schema_name": "group-policy-draft", "fixture": it["id"], "kind": it["kind"],
               "schema": "accept" if schema_ok else "reject",
               "ts": "accept" if ts_ok else "reject " + ",".join(r["codes"]),
               "verdict": "agree" if schema_ok == ts_ok else ("gap" if (it["kind"] == "semantic-only" and schema_ok and not ts_ok) else "UNEXPECTED")}
        rows.append(row)
        if it["kind"] == "valid":
            bad = not (schema_ok and ts_ok)
        elif it["kind"] == "invalid":
            bad = schema_ok or ts_ok
        else:
            bad = (not schema_ok) or ts_ok
        if bad:
            unexpected.append(row)
    # Template transcription must equal the TS output exactly.
    import importlib.util
    tools = str(Path(__file__).resolve().parent)
    if tools not in sys.path:
        sys.path.insert(0, tools)
    import derive_fixtures
    for t in out["templates"]:
        transcribed = derive_fixtures.group_policy_template(t["name"])
        equal = transcribed == t["draft"]
        row = {"schema_name": "group-policy-draft", "fixture": f"template-{t['name']}:transcription",
               "kind": "transcription", "schema": "n/a", "ts": "equal" if equal else "DIFFERENT",
               "verdict": "agree" if equal else "DISAGREE"}
        rows.append(row)
        if not equal:
            unexpected.append(row)
    return rows, unexpected


def crosscheck_governance_cases(protocol_dir, pr71_root):
    """Schema verdict on each PR #71 governance conformance case (cases.json, no TS run:
    governance.ts needs the crypto package for signature and hash checks).

    Expected: status VERIFIED/INCOMPLETE -> schema must accept (else UNEXPECTED).
    Status INVALID -> schema should reject when the failure is structural; when the
    schema accepts, the case is a semantic-only gap (listed by code, not failed).
    Returns (rows, unexpected).
    """
    protocol_dir = Path(protocol_dir)
    validator, _ = _load_validator(protocol_dir, "governance-rules")
    cases = json.loads((Path(pr71_root) / GOV_CASES_PATH).read_text(encoding="utf-8"))
    rows, unexpected = [], []
    for case in cases["cases"]:
        schema_ok = not list(validator.iter_errors(case["input"]))
        code = case.get("code")
        if case["status"] != "INVALID":
            verdict = "agree" if schema_ok else "UNEXPECTED"
        else:
            verdict = "agree" if not schema_ok else "gap"
        row = {"schema_name": "governance-rules", "fixture": case["id"], "status": case["status"],
               "code": code, "schema": "accept" if schema_ok else "reject", "verdict": verdict}
        rows.append(row)
        if verdict == "UNEXPECTED":
            unexpected.append(row)
    return rows, unexpected


GOV_CASES_PATH = "conformance/governance/v1/cases.json"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--all", action="store_true", help="metadata, schema documents, fixtures and pins")
    ap.add_argument("--fixtures", action="store_true")
    ap.add_argument("--pins", action="store_true")
    ap.add_argument("--metadata", action="store_true")
    ap.add_argument("--lifecycle", action="store_true", help="run the lifecycle validator (also part of --all)")
    ap.add_argument("--crosscheck", action="store_true", help="run PR #71 TS validateManifest on manifest fixtures (needs QV_PR71_ROOT and node)")
    args = ap.parse_args(argv)
    if not (args.all or args.fixtures or args.pins or args.metadata or args.crosscheck or args.lifecycle):
        args.all = True
    pr71 = os.environ.get("QV_PR71_ROOT") or None
    failures = []
    if args.all or args.metadata:
        for path in discover_schemas(PROTOCOL_DIR / "schemas"):
            doc = json.loads(path.read_text(encoding="utf-8"))
            failures += [f"{path.name}: {p}" for p in check_metadata(doc) + check_schema_document(doc)]
    if args.all or args.fixtures:
        failures += check_all_fixtures(PROTOCOL_DIR)
    if args.all or args.pins:
        failures += check_pins(PROTOCOL_DIR, pr71_root=pr71)
    if (args.all or args.fixtures) and pr71:
        failures += check_fixture_regeneration(PROTOCOL_DIR, pr71)
    if args.all or args.lifecycle:
        failures += check_lifecycle(PROTOCOL_DIR, pr71)
    if (args.all or args.pins) and pr71:
        failures += check_check_id_table(PROTOCOL_DIR, pr71)
    if args.crosscheck:
        if not pr71:
            print("SKIP crosscheck: QV_PR71_ROOT unset")
        else:
            rows, unexpected = crosscheck_manifest(PROTOCOL_DIR, pr71)
            prows, punexp = crosscheck_group_policy(PROTOCOL_DIR, pr71)
            grows, gunexp = crosscheck_governance_cases(PROTOCOL_DIR, pr71)
            for row in rows + prows + grows:
                print(json.dumps(row, sort_keys=True))
            failures += [f"crosscheck unexpected: {r['fixture']} schema={r['schema']} ts={r.get('ts')}" for r in unexpected + punexp + gunexp]
            for label, rs in (("manifest", rows), ("group-policy-draft", prows), ("governance-cases", grows)):
                print(f"crosscheck {label}: rows={len(rs)} agree={sum(r['verdict'] == 'agree' for r in rs)} "
                      f"gaps={sum(r['verdict'] == 'gap' for r in rs)} "
                      f"unexpected={sum(r['verdict'] == 'UNEXPECTED' for r in rs)}")
    for line in failures:
        print("FAIL " + line)
    count = len(discover_schemas(PROTOCOL_DIR / "schemas"))
    print(f"schemas={count} failures={len(failures)} pr71_source_compared={'yes' if pr71 else 'no (QV_PR71_ROOT unset)'}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
