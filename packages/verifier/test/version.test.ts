// @verifies QV-27-REQ-006
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('qv-verify --version shows the pre-review banner', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../src/bin.ts', import.meta.url)), '--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^qv-verify 0\.\d+\.\d+\nExperimental — not for binding elections\n$/);
});
