// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-30-REQ-028 (partial: error-code and configuration references; API and CLI drift are checked in their packages)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { main, OUTPUT, render } from './reference.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SOURCES = ['packages/server/src', 'packages/protocol/src', 'packages/board/src', 'packages/crypto/src', 'packages/web/src/key'];

test('deploy/REFERENCE.md is what the source generates', () => {
  assert.equal(readFileSync(join(ROOT, OUTPUT), 'utf8').replaceAll('\r\n', '\n'), render(), `run node scripts/reference.mjs --write`);
});

test('a changed code, bound, default or key is reported as drift', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'qv-reference-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of SOURCES) cpSync(join(ROOT, dir), join(root, dir), { recursive: true });
  cpSync(join(ROOT, OUTPUT), join(root, OUTPUT));
  assert.equal(main(['--check'], root), 0);
  const changes = [
    ['packages/server/src/problem.ts', "LOG_FULL: 'Log full'", "LOG_FULL: 'Log is full'"],
    ['packages/server/src/config.ts', "o.maxHalts ?? 3, 100", 'o.maxHalts ?? 4, 100'],
    ['packages/server/src/config.ts', 'maxBallotBytes: 256 * 1024', 'maxBallotBytes: 512 * 1024'],
    ['packages/server/src/launcher-config.ts', "'loadShedding', 'onion'", "'onion'"],
    ['packages/board/src/errors.ts', "| 'QV_BOARD_FORK'", "| 'QV_BOARD_FORKED'"],
  ];
  for (const [file, from, to] of changes) {
    const original = readFileSync(join(root, file), 'utf8');
    assert.ok(original.includes(from), `${file} no longer contains ${from}`);
    writeFileSync(join(root, file), original.replace(from, to));
    assert.equal(main(['--check'], root), 1, to);
    writeFileSync(join(root, file), original);
  }
});

test('what cannot be read from the source is an error, not an omission', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'qv-reference-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of SOURCES) cpSync(join(ROOT, dir), join(root, dir), { recursive: true });
  const file = join(root, 'packages/server/src/launcher-config.ts');
  writeFileSync(file, readFileSync(file, 'utf8').replace("'port', ", "'port', 'notAnOption', "));
  assert.throws(() => render(root), /notAnOption is not a ServerOptions member/);
});
