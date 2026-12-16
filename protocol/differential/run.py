#!/usr/bin/env python3
"""Execute the Python and TypeScript verifiers on differential fixtures; compare with expected.json.

Usage:
  python3 -I -B protocol/differential/run.py [--record] [FIXTURE_ID ...]

Environment:
  PR71_RO   tree holding verifier-py/ and test-vectors/v1 (default: this repository root, which
            carries the PR #71 consolidation). Python runs from $PR71_RO/verifier-py.
            Nothing is written there (-B and PYTHONDONTWRITEBYTECODE=1).
  TS_BUILD  tree with npm-installed workspaces (default: this repository root after `npm ci` and
            `npm run vendor:install`). Run read-only: node packages/cli/bin/qv.ts verify ... --json
            --content-only. No npm install is performed here.

Each case is observed on both sides. --record rewrites expected.json "python" and
"typescript" observed blocks. Without --record, exit 0 iff every observation equals expected.json.
run.sh wraps this run in the heavy lock.
"""
import json
import os
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[1]
PR71 = pathlib.Path(os.environ.get("PR71_RO", str(REPO)))
TSB = pathlib.Path(os.environ.get("TS_BUILD", str(REPO)))
VER = PR71 / "verifier-py"
# Recorded in expected.json instead of a machine-local path.
BUILD_NOTE = "TS_BUILD tree (npm ci + vendor:install), TypeScript verifier from packages/cli"
for _need in (VER, TSB / "packages/cli/bin/qv.ts"):
    if not _need.exists():
        sys.exit(f"run.py: missing {_need}; set PR71_RO / TS_BUILD to a tree that carries the PR #71 code")
ENV = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", NODE_OPTIONS="--max-old-space-size=3072")

# fixture -> ordered cases (name, op, input relative to fixture dir)
CASES = {
    "D-92": [("election-verify", "verify", "input/bundle.json")],
    "D-93": [("election-verify", "verify", "input/bundle.json")],
    "D-94": [("election-verify", "verify", "input/bundle.json")],
    "D-95": [
        ("schema-flag-false", "validate", "input/bundle-flag-false.json"),
        ("schema-flag-true", "validate", "input/bundle-flag-true.json"),
        ("verify-flag-false", "verify", "input/bundle-flag-false.json"),
        ("verify-flag-true", "verify", "input/bundle-flag-true.json"),
    ],
    "D-96": [
        ("verify-no-tally", "verify", "input/bundle-no-tally.json"),
        ("verify-unknown-field-tally", "verify", "input/bundle-unknown-field-tally.json"),
    ],
    "B1-05": [
        ("schema-title-061c", "validate", "input/bundle-title-061c.json"),
        ("schema-title-202e", "validate", "input/bundle-title-202e.json"),
    ],
    "B1-08": [
        ("schema-created-after-open", "validate", "input/bundle-created-after-open.json"),
        ("schema-feb30", "validate", "input/bundle-feb30.json"),
    ],
}

PY_VALIDATE = (
    "import sys, json\n"
    "sys.path.insert(0, sys.argv[1])\n"
    "from qv_verifier.manifest import validate\n"
    "from qv_verifier.errors import QVError\n"
    "b = json.load(open(sys.argv[2], encoding='utf-8'))\n"
    "try:\n"
    "    validate(b['manifest']['body'])\n"
    "    print(json.dumps({'schema': 'accepted'}))\n"
    "except QVError as e:\n"
    "    print(json.dumps({'schema': 'rejected', 'code': e.code, 'detail': str(e)}))\n"
)


def py_verify(path):
    p = subprocess.run([sys.executable, "-I", "-B", str(VER / "qv_verifier"), "verify", str(path), "--content-only"],
                       capture_output=True, text=True, env=ENV, timeout=300, cwd="/")
    obs = {"exit": p.returncode}
    try:
        r = json.loads(p.stdout)
    except json.JSONDecodeError:
        return dict(obs, stdout_not_json=p.stdout[:300], stderr_head=p.stderr[:300])
    obs.update(verdict=r.get("verdict"), codes=r.get("codes"), checks=r.get("checks"),
               counts=r.get("counts"), has_results="results" in r,
               has_recomputed_results="recomputed_results" in r, notes=r.get("notes"))
    return obs


def py_validate(path):
    p = subprocess.run([sys.executable, "-I", "-B", "-c", PY_VALIDATE, str(VER), str(path)],
                       capture_output=True, text=True, env=ENV, timeout=120, cwd="/")
    if p.returncode != 0:
        return {"exit": p.returncode, "stderr_tail": p.stderr.strip().splitlines()[-1:]}
    return dict(json.loads(p.stdout), exit=p.returncode)


def ts_verify(path):
    p = subprocess.run(["node", str(TSB / "packages/cli/bin/qv.ts"), "verify", str(path), "--json", "--content-only"],
                       capture_output=True, text=True, env=ENV, timeout=900, cwd=str(TSB))
    obs = {"exit": p.returncode}
    try:
        r = json.loads(p.stdout)
    except json.JSONDecodeError:
        return dict(obs, stdout_not_json=p.stdout[:300], stderr_head=p.stderr[:300])
    findings = r.get("findings") or []
    obs.update(verdict=r.get("verdict"),
               codes=sorted({f["code"] for f in findings if f.get("cls") != "I"}),
               findings=findings, chk=r.get("chk"), counts=r.get("counts"),
               has_results="results" in r, caveats=r.get("caveats"))
    return obs


def ts_validate(path):
    p = subprocess.run(["node", str(HERE / "ts/validate.mts"), str(path)],
                       capture_output=True, text=True, env=dict(ENV, TS_BUILD=str(TSB)), timeout=900, cwd=str(TSB))
    if p.returncode != 0:
        return {"exit": p.returncode, "stderr_head": p.stderr[:300]}
    return dict(json.loads(p.stdout.strip().splitlines()[-1]), exit=p.returncode)


def observe(fdir, op, rel):
    path = fdir / rel
    if op == "verify":
        return py_verify(path), ts_verify(path)
    return py_validate(path), ts_validate(path)


def main(argv):
    record = "--record" in argv
    ids = [a for a in argv if not a.startswith("--")]
    ok_all = True
    summary = {}
    for fid, cases in CASES.items():
        if ids and fid not in ids:
            continue
        fdir = HERE / fid
        exp_path = fdir / "expected.json"
        exp = json.loads(exp_path.read_text(encoding="utf-8")) if exp_path.exists() else {"id": fid}
        exp["cases"] = [{"name": n, "op": o, "input": i} for n, o, i in cases]
        py_block, ts_block = {}, {}
        for name, op, rel in cases:
            py_obs, ts_obs = observe(fdir, op, rel)
            py_block[name], ts_block[name] = py_obs, ts_obs
            if not record:
                m = (py_obs == exp.get("python", {}).get(name), ts_obs == exp.get("typescript", {}).get("observed", {}).get(name))
                ok_all &= all(m)
                summary.setdefault(fid, []).append({"case": name, "python_match": m[0], "typescript_match": m[1]})
        if record:
            exp["python"] = py_block
            exp["typescript"] = {"status": "EXECUTED", "build": BUILD_NOTE, "observed": ts_block,
                                 "from_source": exp.get("typescript", {}).get("from_source", {})}
            exp_path.write_text(json.dumps(exp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            print("recorded", fid, flush=True)
    if record:
        return 0
    print(json.dumps({"python_pr71_root": str(PR71), "ts_build": str(TSB), "fixtures": summary,
                      "all_match": ok_all}, indent=2, sort_keys=True))
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
