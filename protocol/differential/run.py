#!/usr/bin/env python3
"""Re-execute the Python verifier on differential fixtures and compare with expected.json.

Usage:
  python3 -I -B protocol/differential/run.py [--record] [FIXTURE_ID ...]

- Python side is executed from the read-only PR #71 tree (PR71_RO, default below)
  with PYTHONDONTWRITEBYTECODE / -B so nothing is written into that tree.
- The TypeScript side is NOT executed here: the TS CLI needs `npm ci` (workspace
  packages are not resolvable without node_modules). Its expected block in
  expected.json is "from source reading" and is recorded, not checked.
- --record rewrites the "python" block of each expected.json from the live run.
  Without --record, exit 0 iff every observed value equals expected.json.
"""
import json
import os
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
PR71 = pathlib.Path(os.environ.get(
    "PR71_RO", "/tmp/claude-0/s/533104602673/scratchpad/wt/pr71-ro"))
VER = PR71 / "verifier-py"
PY = [sys.executable, "-I", "-B"]
ENV = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")


def run_verify(bundle_path):
    """Full election verify, content-only (same as the vector runner's allow_no_log=True)."""
    p = subprocess.run(PY + [str(VER / "qv_verifier"), "verify", str(bundle_path), "--content-only"],
                       capture_output=True, text=True, env=ENV, timeout=300, cwd="/")
    obs = {"exit": p.returncode}
    try:
        r = json.loads(p.stdout)
    except json.JSONDecodeError:
        obs["stdout_not_json"] = p.stdout[:300]
        obs["stderr_head"] = p.stderr[:300]
        return obs
    obs["verdict"] = r.get("verdict")
    obs["codes"] = r.get("codes")
    obs["checks"] = r.get("checks")
    obs["counts"] = r.get("counts")
    obs["has_results"] = "results" in r
    obs["results_key_value"] = r.get("results")
    obs["recomputed_results_key"] = "recomputed_results" in r
    return obs


VALIDATE_SNIPPET = (
    "import sys, json\n"
    "sys.path.insert(0, sys.argv[1])\n"
    "from qv_verifier.manifest import validate\n"
    "from qv_verifier.errors import QVError\n"
    "b = json.load(open(sys.argv[2], encoding='utf-8'))\n"
    "try:\n"
    "    validate(b['manifest']['body'])\n"
    "    print(json.dumps({'schema': 'accepted'}))\n"
    "except QVError as e:\n"
    "    print(json.dumps({'schema': 'rejected', 'code': e.code, 'detail': str(e.detail) if hasattr(e, 'detail') else str(e)}))\n"
)


def run_validate(bundle_path):
    """Manifest schema layer only (no signature/hash check): manifest.validate(body)."""
    p = subprocess.run(PY + ["-c", VALIDATE_SNIPPET, str(VER), str(bundle_path)],
                       capture_output=True, text=True, env=ENV, timeout=120, cwd="/")
    if p.returncode != 0:
        return {"exit": p.returncode, "stderr_tail": p.stderr.strip().splitlines()[-1:]}
    obs = json.loads(p.stdout)
    obs["exit"] = p.returncode
    return obs


def cases(fixture_dir):
    exp = json.loads((fixture_dir / "expected.json").read_text(encoding="utf-8"))
    return exp, exp["cases"]


def observe(fixture_dir, case):
    path = fixture_dir / case["input"]
    if case["op"] == "verify":
        return run_verify(path)
    if case["op"] == "validate":
        return run_validate(path)
    raise SystemExit(f"unknown op {case['op']}")


def main(argv):
    record = "--record" in argv
    ids = [a for a in argv if not a.startswith("--")]
    dirs = sorted(p.parent for p in HERE.glob("*/expected.json"))
    if ids:
        dirs = [d for d in dirs if d.name in ids]
    ok_all = True
    summary = {}
    for d in dirs:
        exp, cs = cases(d)
        block = {}
        for c in cs:
            obs = observe(d, c)
            block[c["name"]] = obs
            if not record:
                match = obs == exp["python"].get(c["name"])
                ok_all &= match
                summary.setdefault(d.name, []).append({"case": c["name"], "match": match})
        if record:
            exp["python"] = block
            (d / "expected.json").write_text(json.dumps(exp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            print("recorded", d.name)
    if record:
        return 0
    print(json.dumps({"python_pr71_root": str(PR71), "fixtures": summary, "all_match": ok_all},
                     indent=2, sort_keys=True))
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
