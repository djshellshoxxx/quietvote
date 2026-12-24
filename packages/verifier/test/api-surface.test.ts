// The exported names of crypto, board, protocol and verifier are pinned in scripts/conformance/api-surface.json.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as verifier from '../src/index.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCRIPT = 'scripts/conformance/api-surface.mjs';

test('no unreviewed export change', () => {
  const r = spawnSync(process.execPath, [join(ROOT, SCRIPT)], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const locked = JSON.parse(readFileSync(join(ROOT, 'scripts/conformance/api-surface.json'), 'utf8'));
  // The runtime namespace agrees with the compiler's view, so the list is not empty or partial.
  assert.deepEqual(locked['@quietvote/verifier'].values, Object.keys(verifier).sort());
});

test('an added or removed export fails the check', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-surface-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const p of ['tsconfig.json', 'tsconfig.base.json', 'package.json', 'scripts/conformance', 'scripts/lib']) cpSync(join(ROOT, p), join(dir, p), { recursive: true });
  for (const p of ['crypto', 'board', 'protocol', 'verifier']) {
    mkdirSync(join(dir, 'packages', p), { recursive: true });
    for (const f of ['src', 'package.json']) cpSync(join(ROOT, 'packages', p, f), join(dir, 'packages', p, f), { recursive: true });
  }
  // A junction needs no symlink privilege on Windows; POSIX ignores the type.
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
  const index = join(dir, 'packages/verifier/src/index.ts');
  const source = readFileSync(index, 'utf8');
  writeFileSync(index, `${source.replace("export * from './capabilities.ts';\n", '')}export const unreviewed = 1;\n`);
  const r = spawnSync(process.execPath, [join(dir, SCRIPT)], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /values: added unreviewed/);
  assert.match(r.stderr, /values: removed verifierCapabilities/);
  assert.match(r.stderr, /types: removed VerifierCapabilities/);
});
