#!/bin/bash
# Fails if any package in the workspace depends on the test-only mock crate, with all
# features enabled on any target, using normal (non-dev, non-build) edges only.
# Run from the rust/ directory.
set -eu
out=$(cargo tree --locked --workspace --all-features --target all -e normal -i quietvote-crypto-mock-testonly)
lines=$(printf '%s\n' "$out" | grep -c . || true)
if [ "$lines" -ne 1 ]; then
  echo "FAIL: quietvote-crypto-mock-testonly has dependents:" >&2
  printf '%s\n' "$out" >&2
  exit 1
fi
echo "OK: no workspace package depends on quietvote-crypto-mock-testonly (normal edges)"
