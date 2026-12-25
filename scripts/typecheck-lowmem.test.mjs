// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-30-REQ-013
// Runs without node_modules. The file-set equality itself is enforced by every run of the script.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileSetDifference, workspaceIncludes } from './typecheck-lowmem.mjs';

test('the per-workspace includes are exactly the root tsconfig include', () => {
  const config = JSON.parse(readFileSync(new URL('../tsconfig.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(config).sort(), ['extends', 'include'], 'root tsconfig changed: review the low-memory check');
  assert.equal(config.extends, './tsconfig.base.json');
  assert.deepEqual(config.include, ['packages/*/src', 'packages/*/test']);
  const names = workspaceIncludes().map((part) => part.name);
  for (const name of ['board', 'cli', 'crypto', 'protocol', 'server', 'trustee', 'verifier', 'web']) assert.ok(names.includes(name), name);
});

test('a dropped or added file is reported', () => {
  assert.deepEqual(fileSetDifference(['/a.ts', '/b.ts'], ['/a.ts', '/a.ts', '/c.ts']), { missing: ['/b.ts'], extra: ['/c.ts'] });
  assert.deepEqual(fileSetDifference(['/a.ts'], ['/a.ts']), { missing: [], extra: [] });
});
