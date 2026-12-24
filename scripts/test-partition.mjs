// SPDX-License-Identifier: AGPL-3.0-or-later
// Deterministic split of one workspace's test files across CI jobs (`--qv-partition=i/N`).
// Heaviest file first, each into the lightest part so far. Every file lands in exactly one part,
// so weights affect only balance, never which tests run. A file without a weight counts as DEFAULT.
// Weights: seconds on windows-2025 / node 22, hosted runs 50593890005 and 50594587956 (higher of the two).
const DEFAULT_WEIGHT = 5;
export const WEIGHTS = {
  'cli/all-clients-executable.test.ts': 720, 'cli/export-verify.test.ts': 290, 'cli/packet-executable.test.ts': 155,
  'cli/cli.test.ts': 135, 'cli/governance-executable.test.ts': 65, 'cli/audit-regressions.test.ts': 60,
  'cli/supplemental-author.test.ts': 60, 'cli/online.test.ts': 40, 'cli/ballot-status.test.ts': 40,
  'cli/online-spoil.test.ts': 35, 'cli/lifecycle.test.ts': 30, 'cli/audit.test.ts': 30,
  'server/events.test.ts': 335, 'server/imports.test.ts': 250, 'server/archive-migration.test.ts': 130,
  'server/pinned-roll.test.ts': 115, 'server/e2e.test.ts': 100, 'server/eligibility-property.test.ts': 85,
  'server/offline-backup-migration.test.ts': 45, 'server/archive-readonly.test.ts': 45,
  'server/migration-preflight.test.ts': 40, 'server/import-availability.test.ts': 40,
  'server/spoil-shares.test.ts': 40,
  // Newer files: local Linux time scaled by about 1.5.
  'server/startup-kill.test.ts': 50, 'server/rebuild.test.ts': 20, 'cli/org-export-import.test.ts': 20, 'server/b2-fixes.test.ts': 35, 'server/recorded-exports.test.ts': 35,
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
