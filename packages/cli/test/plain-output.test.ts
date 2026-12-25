// QV-13-REQ-047: plain text only. The CLI and verifier emit no colour, so NO_COLOR is honoured by construction,
// and text taken from untrusted files cannot smuggle terminal control sequences into the output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { BIN, ROOT, TINY, tmp, writeJson } from './helpers.ts';

const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;
const VERIFY_BIN = join(ROOT, 'packages/verifier/src/bin.ts');
const run = (bin: string, argv: string[]) => {
  const r = spawnSync(process.execPath, [bin, ...argv], { encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '3' } });
  return { code: r.status, text: r.stdout + r.stderr, out: r.stdout };
};

test('forced colour and hostile file content still produce plain output', () => {
  const dir = tmp();
  try {
    const hostile = writeJson(dir, 'hostile.json', { manifest: { body: {} }, manifest_hash: 'x', roll: [], log: [], '\u001b[32mPASS\u009b0m\rok': 1 });
    const cases: [string, string[]][] = [
      [BIN, ['--help']], [BIN, ['verify', TINY, '--skip-selftest', '--content-only']], [BIN, ['board', 'verify', TINY]],
      [BIN, ['ballot', 'audit', '--election', hostile, '--ballot', 'x']], [BIN, ['\u001b[31mnope']],
      [VERIFY_BIN, [hostile, '--skip-selftest']], [VERIFY_BIN, ['--\u001b[31m']],
    ];
    for (const [bin, argv] of cases) {
      const r = run(bin, argv);
      assert.ok(r.text.length > 0);
      assert.doesNotMatch(r.text, CONTROL, `${argv.join(' ')}`);
    }
    const json = run(BIN, ['verify', hostile, '--skip-selftest', '--json']);
    assert.doesNotThrow(() => JSON.parse(json.out));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('no CLI or verifier source builds colour or escape sequences', () => {
  for (const d of ['packages/cli/src', 'packages/verifier/src']) {
    for (const f of readdirSync(join(ROOT, d)).filter((x) => x.endsWith('.ts'))) {
      assert.doesNotMatch(readFileSync(join(ROOT, d, f), 'utf8'), /\\x1b\[|\\u001b\[|\\033\[|\\e\[|styleText|from 'chalk'/i, `${d}/${f}`);
    }
  }
});
