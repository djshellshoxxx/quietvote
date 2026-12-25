// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-27-REQ-015
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findDeprecations, renderDeprecations } from './deprecations.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'deprecations.mjs');
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('the committed DEPRECATIONS.md matches the code', () => {
  const r = run();
  assert.equal(r.status, 0, r.stderr);
});

test('annotations in each language are listed and drift fails until rewritten', () => {
  const root = mkdtempSync(join(tmpdir(), 'qv-dep-'));
  for (const [path, text] of [['packages/a/src/x.ts', '/** @deprecated use y */\n'], ['rust/c/src/lib.rs', '#[deprecated]\nfn a() {}\n'], ['verifier-py/m.py', 'warnings.warn("old", DeprecationWarning)\n'], ['packages/a/test/x.ts', '// @deprecated ignored\n']]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  assert.deepEqual(findDeprecations(root).map(d => d.path), ['packages/a/src/x.ts', 'rust/c/src/lib.rs', 'verifier-py/m.py']);
  writeFileSync(join(root, 'DEPRECATIONS.md'), renderDeprecations([]));
  assert.equal(run('--root', root).status, 1);
  assert.equal(run('--root', root, '--write').status, 0);
  assert.equal(run('--root', root).status, 0);
  assert.equal(run('--bad').status, 2);
});
