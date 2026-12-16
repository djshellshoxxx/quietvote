#!/bin/sh
# Re-run all differential fixtures twice; outputs must be byte-identical.
# Python side only (TypeScript side needs npm ci; see README.md).
# Usage: sh protocol/differential/run.sh   (from worktree root)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
EVID=${EVID:-/tmp/claude-0/s/533104602673/scratchpad/evidence/B3-VERIFIER-DIFF}
mkdir -p "$EVID"
PYTHONDONTWRITEBYTECODE=1 python3 -I -B "$HERE/run.py" > "$EVID/run1.json"; r1=$?
PYTHONDONTWRITEBYTECODE=1 python3 -I -B "$HERE/run.py" > "$EVID/run2.json"; r2=$?
cmp -s "$EVID/run1.json" "$EVID/run2.json" && same=IDENTICAL || same=DIFFERENT
echo "run1 exit=$r1 run2 exit=$r2 outputs=$same"
cat "$EVID/run1.json"
[ "$same" = IDENTICAL ] && [ "$r1" -eq 0 ] && [ "$r2" -eq 0 ]
