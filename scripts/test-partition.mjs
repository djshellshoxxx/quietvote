// SPDX-License-Identifier: AGPL-3.0-or-later
// Deterministic split of one workspace's test files across CI jobs (`--qv-partition=i/N`).
// Heaviest file first, each into the lightest part so far. Every file lands in exactly one part,
// so weights affect only balance, never which tests run. A file without a weight counts as DEFAULT.
// Weights: seconds per file on windows-2025, the higher of node 22 and 24: the sum of its top-level test times plus 1 s
// to start it, from the hosted jobs of 2026-12-24. Files under 8 s, and files not yet measured, count as DEFAULT.
const DEFAULT_WEIGHT = 5;
export const WEIGHTS = {
  'cli/all-clients-executable.test.ts': 744, 'cli/export-verify.test.ts': 349, 'cli/packet-executable.test.ts': 180,
  'cli/cli.test.ts': 152, 'cli/audit-regressions.test.ts': 77, 'cli/supplemental-author.test.ts': 67,
  'cli/governance-executable.test.ts': 65, 'cli/online.test.ts': 53, 'cli/org-export-import.test.ts': 47,
  'cli/ballot-status.test.ts': 44, 'cli/mirror.test.ts': 42, 'cli/audit.test.ts': 40, 'cli/online-spoil.test.ts': 39,
  'cli/lifecycle.test.ts': 34, 'cli/private-files-windows.test.ts': 30, 'cli/tally-check.test.ts': 22,
  'cli/invites-create.test.ts': 19, 'cli/spoil-collect.test.ts': 19, 'cli/recorded-exports.test.ts': 18,
  'cli/org-export.test.ts': 15, 'cli/organizations.test.ts': 14, 'cli/audit-package.test.ts': 12,
  'cli/verify-pin.test.ts': 11, 'cli/invites-review.test.ts': 10, 'cli/keyfile-compatibility.test.ts': 9,
  'cli/lifecycle-security.test.ts': 9, 'cli/vectors-conformance-runner.test.ts': 9,
  'cli/archive-migration-passthrough.test.ts': 8, 'cli/private-files.test.ts': 8,
  'server/archive-migration.test.ts': 166, 'server/imports.test.ts': 122, 'server/pinned-roll.test.ts': 117,
  'server/eligibility-property.test.ts': 90, 'server/e2e.test.ts': 84, 'server/startup-kill.test.ts': 73,
  'server/offline-backup-migration.test.ts': 44, 'server/archive-readonly.test.ts': 43, 'server/rebuild.test.ts': 42,
  'server/req-egress-default.test.ts': 42, 'server/recorded-exports.test.ts': 39,
  'server/supplemental-event-recovery.test.ts': 35, 'server/spoil-shares.test.ts': 33,
  'server/replay-completion-review.test.ts': 31, 'server/admin-org-boundary.test.ts': 30,
  'server/b2-fixes.test.ts': 30, 'server/import-availability.test.ts': 26, 'server/self-audit-scheduler.test.ts': 25,
  'server/ballot-limits.test.ts': 24, 'server/consolidation.test.ts': 24, 'server/lifecycle-model.test.ts': 24,
  'server/migrations.test.ts': 24, 'server/req-append-faults.test.ts': 23, 'server/archive-maintenance.test.ts': 22,
  'server/egress.test.ts': 20, 'server/events.test.ts': 20, 'server/migration-preflight.test.ts': 19,
  'server/negative.test.ts': 18, 'server/verifier-archive.test.ts': 18,
  'server/s1-spoil-then-cast-rewrap.test.ts': 17, 'server/invite-issuance-roll-commit.test.ts': 16,
  'server/launcher.test.ts': 16, 'server/runtime-anchor.test.ts': 16, 'server/backup-security-floor.test.ts': 15,
  'server/registration-review.test.ts': 15, 'server/req-checkpoint-latency.test.ts': 15,
  'server/req-roll-check-and-client-clock.test.ts': 15, 'server/keyless-receipts.test.ts': 14,
  'server/metrics-rejected.test.ts': 14, 'server/tally-crash-window.test.ts': 14,
  'server/operation-response-recovery.test.ts': 13, 'server/s1-placeholder-rewrap.test.ts': 13,
  'server/startup-guards.test.ts': 13, 'server/gossip.test.ts': 12, 'server/privacy-markers.test.ts': 12,
  'server/req-secrecy-and-unlinkability.test.ts': 12, 'server/webhook-bridge-recovery.test.ts': 12,
  'server/archive-rollback-delete.test.ts': 11, 'server/audit.test.ts': 11, 'server/offline-backup.test.ts': 11,
  'server/outbox-postcommit-review.test.ts': 11, 'server/req-route-inventory.test.ts': 10,
  'server/req-storage.test.ts': 10, 'server/admin.test.ts': 9, 'server/adr027-policy.test.ts': 9,
  'server/disk-guard.test.ts': 9, 'server/req-trustee-custody.test.ts': 9, 'server/alert-rules.test.ts': 8,
  'server/append-outbox-atomicity.test.ts': 8, 'server/delete-authoritative-state.test.ts': 8,
  'server/migration-backup-retention.test.ts': 8, 'server/pause-resume.test.ts': 8,
  'server/startup-unclean.test.ts': 8,
};

/** @returns the files of part `index` (1-based) of `total`, sorted. */
export function partition(workspace, files, index, total) {
  if (!Number.isInteger(total) || !Number.isInteger(index) || total < 1 || index < 1 || index > total) {
    throw new RangeError('partition must be i/N with 1 <= i <= N');
  }
  const weight = (file) => WEIGHTS[`${workspace}/${file.replace(/^test\//, '')}`] ?? DEFAULT_WEIGHT;
  const parts = Array.from({ length: total }, () => ({ load: 0, files: [] }));
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : a > b ? 1 : 0))) {
    const lightest = parts.reduce((best, part) => (part.load < best.load ? part : best));
    lightest.load += weight(file);
    lightest.files.push(file);
  }
  return parts[index - 1].files.sort();
}
