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


def run_ts_manifest(pr71_root, items):
    """Run PR #71 validateManifest (packages/protocol/src/manifest.ts) under node strip-types.

    Uses a TEST-ONLY @quietvote/crypto stub (see ts_crosscheck/stubs). Returns {id: result}.
    Raises RuntimeError if node or the source is unavailable.
    """
    import shutil
    import subprocess
    import tempfile

    node = shutil.which("node")
    if node is None:
        raise RuntimeError("node not on PATH")
    src = Path(pr71_root) / "packages" / "protocol" / "src"
    for name in TS_SOURCE_FILES:
        if not (src / name).exists():
            raise RuntimeError(f"missing PR #71 source {src / name}")
    work = Path(tempfile.mkdtemp(prefix="qv-ts-xcheck-"))
    try:
        for name in TS_SOURCE_FILES:
            shutil.copy(src / name, work / name)
        shutil.copy(TS_TOOLS / "driver.ts", work / "driver.ts")
        shutil.copytree(TS_TOOLS / "stubs" / "@quietvote", work / "node_modules" / "@quietvote")
        (work / "package.json").write_text('{"type":"module"}\n', encoding="utf-8")
        payload = work / "items.json"
        payload.write_text(json.dumps([{"id": i["id"], "body": i["body"], "roll_size": i["roll_size"]} for i in items]), encoding="utf-8")
        env = dict(os.environ, NODE_OPTIONS="--max-old-space-size=3072")
        proc = subprocess.run(
            [node, "--experimental-strip-types", "driver.ts", "items.json"],
            cwd=work, capture_output=True, text=True, timeout=300, env=env,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"node exited {proc.returncode}: {proc.stderr.strip()[:400]}")
        return {r["id"]: r for r in json.loads(proc.stdout)}
    finally:
        shutil.rmtree(work, ignore_errors=True)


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
        verdict = "agree" if schema_ok == ts_ok else "DISAGREE"
        row = {
            "fixture": it["id"], "kind": it["kind"], "schema": "accept" if schema_ok else "reject",
            "ts": "accept" if ts_ok else f"reject {ts_error}", "verdict": verdict,
            "schema_keyword": schema_errors[0].validator if schema_errors else None,
        }
        expected_ts = it["expect"].get("ts_expect", {}).get("error")
        if expected_ts is not None and ts_error != expected_ts:
            row["ts_error_mismatch"] = f"vector says {expected_ts}, TS says {ts_error}"
        rows.append(row)
        if it["kind"] == "valid":
            bad = not (schema_ok and ts_ok)
        elif it["kind"] == "invalid":
            bad = schema_ok or ts_ok  # both must reject
        else:  # semantic-only: documented gap, schema must accept and TS must reject
            bad = (not schema_ok) or ts_ok
        if bad:
            unexpected.append(row)
    return rows, unexpected


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--all", action="store_true", help="metadata, schema documents, fixtures and pins")
    ap.add_argument("--fixtures", action="store_true")
    ap.add_argument("--pins", action="store_true")
    ap.add_argument("--metadata", action="store_true")
    ap.add_argument("--crosscheck", action="store_true", help="run PR #71 TS validateManifest on manifest fixtures (needs QV_PR71_ROOT and node)")
    args = ap.parse_args(argv)
    if not (args.all or args.fixtures or args.pins or args.metadata or args.crosscheck):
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
    if args.crosscheck:
        if not pr71:
            print("SKIP crosscheck: QV_PR71_ROOT unset")
        else:
            rows, unexpected = crosscheck_manifest(PROTOCOL_DIR, pr71)
            for row in rows:
                print(json.dumps(row, sort_keys=True))
            failures += [f"crosscheck unexpected disagreement: {r['fixture']} schema={r['schema']} ts={r['ts']}" for r in unexpected]
            print(f"crosscheck fixtures={len(rows)} agree={sum(r['verdict'] == 'agree' for r in rows)} "
                  f"documented_gaps={sum(r['kind'] == 'semantic-only' for r in rows)} unexpected={len(unexpected)}")
    for line in failures:
        print("FAIL " + line)
    count = len(discover_schemas(PROTOCOL_DIR / "schemas"))
    print(f"schemas={count} failures={len(failures)} pr71_source_compared={'yes' if pr71 else 'no (QV_PR71_ROOT unset)'}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
