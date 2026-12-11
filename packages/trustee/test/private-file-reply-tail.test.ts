// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Keep experimental module mocking inside a dedicated child on supported Node versions.
test('trustee native bridge enforces JSON reply-tail framing and preserves cleanup', () => {
  const fixture = fileURLToPath(new URL('./helpers/windows-private-reply-tail.mjs', import.meta.url));
  const env = { ...process.env };
  delete env['NODE_TEST_CONTEXT'];
  const result = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--test', '--test-concurrency=1', '--test-reporter=tap', fixture], {
    encoding: 'utf8', timeout: 10_000, env,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /tests 10/);
  assert.match(result.stdout, /pass 10/);
  assert.match(result.stdout, /skipped 0/);
});

test('trustee Windows private-file helpers stay byte-identical to cli helpers', () => {
  for (const name of ['windows-private-files.ts', 'windows-private-files.ps1']) {
    const trusteeFile = new URL(`../src/${name}`, import.meta.url);
    const cliFile = new URL(`../../cli/src/${name}`, import.meta.url);
    assert.equal(
      readFileSync(trusteeFile, 'utf8'),
      readFileSync(cliFile, 'utf8'),
      `expected packages/trustee/src/${name} to match packages/cli/src/${name}`,
    );
  }
});
