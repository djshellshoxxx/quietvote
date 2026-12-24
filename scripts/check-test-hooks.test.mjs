// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-11-REQ-016
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compare, scanBuild } from './check-test-hooks.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-test-hooks.mjs');
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('the production web build carries no hook and entry points expose only the listed known gaps', () => {
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /KNOWN GAP \(QV-11-REQ-016 not met\)/);
  assert.doesNotMatch(r.stdout, /: web:/);
});

test('a marker in a build, a new hook or a release run fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-hooks-'));
  writeFileSync(join(dir, 'app.js'), 'const x={allowWeak:!0}');
  assert.deepEqual(scanBuild(dir), ['web:app.js:allowWeak']);
  assert.equal(run('--web', dir).status, 1);
  assert.deepEqual(compare(['a', 'b'], ['a', 'c']), { added: ['b'], gone: ['c'] });
  writeFileSync(join(dir, 'app.js'), 'ok');
  assert.equal(run('--release', '--web', dir).status, 1);
  assert.throws(() => scanBuild(mkdtempSync(join(tmpdir(), 'qv-hooks-'))));
});
