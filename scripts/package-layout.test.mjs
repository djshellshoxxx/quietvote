// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-08-REQ-001
// The repository holds exactly these eight packages, and the layering check of docs/08 section 5 passes on them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['board', 'cli', 'crypto', 'protocol', 'server', 'trustee', 'verifier', 'web'];
const manifest = (path) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));

test('packages/ holds exactly the eight specified packages, each a named workspace', () => {
  assert.deepEqual(readdirSync(join(ROOT, 'packages'), { withFileTypes: true }).map(e => e.name).sort(), PACKAGES);
  assert.deepEqual(manifest('package.json').workspaces, ['packages/*']);
  for (const name of PACKAGES) assert.equal(manifest(`packages/${name}/package.json`).name, `@quietvote/${name}`);
});

test('the section 5 layering check passes on the repository', () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/check-deps.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /check-deps: 8 packages/);
});
