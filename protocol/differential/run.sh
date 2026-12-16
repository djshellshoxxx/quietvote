#!/bin/sh
# Re-run all differential fixtures twice; outputs must be byte-identical.
# Both verifiers: Python from PR71_RO/verifier-py, TypeScript from TS_BUILD (read-only, npm-installed build).
# Defaults for both: the repository root. EVID: output directory (default: a fresh temp directory).
# LOCK: optional lock file; when set, each run holds it via flock (serialises heavy runs on shared machines).
# Usage (repository root): sh protocol/differential/run.sh
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
EVID=${EVID:-$(mktemp -d "${TMPDIR:-/tmp}/qv-differential.XXXXXX")}
LOCK=${LOCK:-}
mkdir -p "$EVID"
locked() { if [ -n "$LOCK" ]; then flock -w 3600 "$LOCK" "$@"; else "$@"; fi; }
r1=0; locked python3 -I -B "$HERE/run.py" > "$EVID/run1.json" || r1=$?
r2=0; locked python3 -I -B "$HERE/run.py" > "$EVID/run2.json" || r2=$?
cmp -s "$EVID/run1.json" "$EVID/run2.json" && same=IDENTICAL || same=DIFFERENT
echo "run1 exit=$r1 run2 exit=$r2 outputs=$same"
cat "$EVID/run1.json"
[ "$same" = IDENTICAL ] && [ "$r1" -eq 0 ] && [ "$r2" -eq 0 ]
