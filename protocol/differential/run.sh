#!/bin/sh
# Re-run all differential fixtures twice; outputs must be byte-identical.
# Both verifiers: Python from PR71_RO/verifier-py, TypeScript from TS_BUILD (read-only, npm-installed build).
# Each full run holds the heavy lock. Usage (worktree root): sh protocol/differential/run.sh
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
EVID=${EVID:-/tmp/claude-0/s/533104602673/scratchpad/evidence/B3-VERIFIER-DIFF}
LOCK=${LOCK:-/tmp/claude-0/s/533104602673/scratchpad/heavy.lock}
mkdir -p "$EVID"
flock -w 3600 "$LOCK" python3 -I -B "$HERE/run.py" > "$EVID/run1.json"; r1=$?
flock -w 3600 "$LOCK" python3 -I -B "$HERE/run.py" > "$EVID/run2.json"; r2=$?
cmp -s "$EVID/run1.json" "$EVID/run2.json" && same=IDENTICAL || same=DIFFERENT
echo "run1 exit=$r1 run2 exit=$r2 outputs=$same"
cat "$EVID/run1.json"
[ "$same" = IDENTICAL ] && [ "$r1" -eq 0 ] && [ "$r2" -eq 0 ]
