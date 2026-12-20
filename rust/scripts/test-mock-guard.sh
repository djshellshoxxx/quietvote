#!/bin/bash
# Guard tests for the test-only mock. Run from the rust/ directory.
# The guard is accidental-use protection, not a security boundary: anyone who controls
# the build environment can still build a binary. These checks catch casual enablement.
set -u
pkg=quietvote-crypto-mock-testonly
refusal='quietvote-crypto-mock-testonly: feature `test-only-mock` is test-only and is refused for the release profile'
fail=0
check() { # check <expect: fail|pass> <label> <env assignments...> -- cargo args...
  local expect=$1 label=$2 tdir rc
  local -a envs=()
  shift 2
  while [ "$1" != "--" ]; do envs+=("$1"); shift; done; shift
  if ! tdir=$(mktemp -d); then
    fail=1
    return
  fi
  env "${envs[@]}" CARGO_TARGET_DIR="$tdir" cargo "$@" --locked >"$tdir/out.log" 2>&1
  rc=$?
  if { [ "$expect" = fail ] && [ "$rc" -ne 0 ] && grep -Fxq -- "  $refusal" "$tdir/out.log"; } ||
     { [ "$expect" = pass ] && [ "$rc" -eq 0 ]; }; then
    echo "OK    $label (exit $rc, expected $expect)"
  else
    echo "WRONG $label (exit $rc, expected $expect; failure must be the release guard refusal)" >&2
    cat "$tdir/out.log" >&2
    fail=1
  fi
  rm -rf "$tdir"
}
check fail "release + feature" -- check --release -p $pkg --features test-only-mock -j 2
check fail "release + feature, env debug-assertions bypass" CARGO_PROFILE_RELEASE_DEBUG_ASSERTIONS=true -- check --release -p $pkg --features test-only-mock -j 2
check fail "release + feature, RUSTFLAGS debug-assertions bypass" RUSTFLAGS="-C debug-assertions=on" -- check --release -p $pkg --features test-only-mock -j 2
check pass "release, feature off" -- check --release -p $pkg -j 2
exit $fail
