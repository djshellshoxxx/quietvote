#!/usr/bin/env python3
"""Derive the differential fixture inputs from the PR #71 read-only vector tree.

Licence: inputs are copied or mechanically derived from PR #71 head 891092b
(test-vectors/v1, source path listed per fixture). Licence unresolved; see
the repository NOTICE in protocol/differential/README.md.

Usage: python3 -I -B protocol/differential/derive_inputs.py [PR71_RO]
Writes only under protocol/differential/<id>/input/. Reads PR71_RO read-only.
"""
import copy
import json
import os
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
PR71 = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else os.environ.get(
    "PR71_RO", "/tmp/claude-0/s/533104602673/scratchpad/wt/pr71-ro"))
VEC = PR71 / "test-vectors" / "v1"
BASE = VEC / "elections" / "tiny-yesno-3v" / "bundle.json"


def load(p):
    return json.loads(pathlib.Path(p).read_text(encoding="utf-8"))


def dump(rel, obj):
    out = HERE / rel
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("wrote", out.relative_to(HERE))


def mutant_bundle(name):
    return load(VEC / "mutations" / f"{name}.json")["bundle"]


base = load(BASE)

# D-92: manifest coordinator signature removed (anchor still matches).
dump("D-92/input/bundle.json", mutant_bundle("manifest-signature-removed"))
# D-93: published T altered so decrypt fails; shares/combination still verify.
dump("D-93/input/bundle.json", mutant_bundle("count-altered"))
# D-94: published result flipped; tally otherwise consistent.
dump("D-94/input/bundle.json", mutant_bundle("result-flipped"))

# D-95 (PY-01): manifest carries spoil_trustee_decrypt (synthetic; no vector exists).
# Signature is not re-made: the schema layer is what is observed (run.py calls validate()).
for label, val in (("false", False), ("true", True)):
    b = copy.deepcopy(base)
    b["manifest"]["body"]["spoil_trustee_decrypt"] = val
    dump(f"D-95/input/bundle-flag-{label}.json", b)

# D-96 (PY-02): no tally record in the log (synthetic: base with tally entries removed).
b = copy.deepcopy(base)
b["log"] = [e for e in b["log"] if (e.get("entry") or {}).get("body", {}).get("type") != "tally"]
dump("D-96/input/bundle-no-tally.json", b)
# D-96 boundary: malformed (unknown-field) tally is FAIL, not INCOMPLETE (vector mutations/unknown-field-in-tally).
dump("D-96/input/bundle-unknown-field-tally.json", mutant_bundle("unknown-field-in-tally"))

# B1-05: bidi probes in a manifest text field (no signature layer is exercised by validate()).
# U+061C ARABIC LETTER MARK: register claims TS and Python differ; PR #71 head: both accept (see INDEX.md stale-register table).
# U+202E RIGHT-TO-LEFT OVERRIDE: control, both reject.
for label, ch in (("061c", "\u061c"), ("202e", "\u202e")):
    b = copy.deepcopy(base)
    b["manifest"]["body"]["title"] = "Probe " + ch + " title"
    dump(f"B1-05/input/bundle-title-{label}.json", b)

# B1-08: probes from the 2026-10-28 audit (B1-08). At PR #71 head 891092b both verifiers reject them; kept as regression probes.
for label, created in (("created-after-open", "2026-11-02T00:00:00Z"),
                       ("feb30", "2026-02-30T12:00:00Z")):
    b = copy.deepcopy(base)
    b["manifest"]["body"]["created"] = created
    dump(f"B1-08/input/bundle-{label}.json", b)
