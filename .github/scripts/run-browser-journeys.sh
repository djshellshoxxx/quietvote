#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# @verifies QV-30-REQ-014
# Run from the repository root after installing the pinned browser tooling.
# Preserve every independent journey's evidence when another journey fails.
set -u
export QV_REQUIRE_BROWSER=1
rc=0
for journey in run help a11y a11y-election verifier spoil-shares server registration device-settings vote-methods split-origin manifest-warnings result-disclosures display-time receipt-standing live-server key-single-flight browser-capabilities organizer-http.test; do
  echo "::group::Browser journey: $journey"
  node "packages/web/e2e/$journey.ts" || {
    rc=1
    echo "::error::Browser journey failed: $journey"
  }
  echo "::endgroup::"
done
exit "$rc"
