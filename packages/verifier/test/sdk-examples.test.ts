// docs/sdk/examples run over the public log-layer vectors, in TypeScript and Python.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const EXAMPLES = join(ROOT, 'docs/sdk/examples');
const read = (name: string): any => JSON.parse(readFileSync(join(ROOT, 'test-vectors/v1/elections/log-layer-4v', name), 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'qv-examples-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string, value: unknown): string => {
  writeFileSync(join(dir, name), JSON.stringify(value));
  return join(dir, name);
};

const bundle = read('bundle.json');
const board = read('board.json');
const bb = bundle.manifest.body.bb;
board.policy.witness_policy = {
  quorum: bb.witness_quorum, none_acknowledged: false,
  witnesses: bb.witnesses.map((w: any) => ({ name: w.name, alg: 'ed25519', pk_b64: Buffer.from(w.pk, 'hex').toString('base64') })),
};
const exported = file('export.json', { ...bundle, board });
const noLog = file('nolog.json', bundle);
const broken = file('broken.json', { ...bundle, board, manifest_hash: '00'.repeat(32) });
const receipts = (id: string): string => file(`${id}.json`, read('vectors.json').vectors.find((v: any) => v.id === id).input.receipts);
const good = receipts('log-honest-witnessed');
const forged = receipts('receipt-forged-promise');

const languages = [
  { name: 'TypeScript', command: process.execPath, verify: 'verify-export.ts', receipt: 'check-receipt.ts' },
  { name: 'Python', command: process.env.QV_PYTHON ?? 'python3', verify: 'verify_export.py', receipt: 'check_receipt.py' },
];

for (const l of languages) {
  const run = (script: string, ...args: string[]) => spawnSync(l.command, [join(EXAMPLES, script), ...args], {
    encoding: 'utf8', env: { ...process.env, PYTHONPATH: join(ROOT, 'verifier-py'), PYTHONDONTWRITEBYTECODE: '1' },
  });
  const expect = (status: number, script: string, ...args: string[]): void => {
    const r = run(script, ...args);
    assert.equal(r.status, status, `${script} ${args.join(' ')}: ${r.stdout}${r.stderr}`);
    if (status !== 2) assert.match(r.stdout + r.stderr, /EXPERIMENTAL AND UNAUDITED|cannot read/);
  };

  test(`${l.name}: verify an export offline; FAIL and INCOMPLETE are non-zero`, () => {
    expect(0, l.verify, exported);
    expect(1, l.verify, broken);
    expect(3, l.verify, noLog);
    expect(4, l.verify, join(dir, 'absent.json'));
    expect(2, l.verify);
  });

  test(`${l.name}: check my receipt; a forged or unchecked receipt is non-zero`, () => {
    expect(0, l.receipt, exported, good);
    expect(1, l.receipt, exported, forged);
    assert.notEqual(run(l.receipt, noLog, good).status, 0);
    assert.notEqual(run(l.receipt, exported, file('empty.json', [])).status, 0);
    expect(2, l.receipt, exported);
  });
}

test('every example is short and imports only public entry points', () => {
  for (const name of readdirSync(EXAMPLES).filter((n) => /\.(ts|py)$/.test(n))) {
    const source = readFileSync(join(EXAMPLES, name), 'utf8');
    assert.ok(source.trimEnd().split('\n').length < 40, `${name} is too long`);
    for (const m of source.matchAll(/^(?:import .* from '([^']+)'|from ([\w.]+) import|import (\w+))/gm)) {
      const from = (m[1] ?? m[2] ?? m[3])!;
      assert.ok(['node:fs', '@quietvote/verifier', 'qv_verifier.api', 'json', 'sys'].includes(from), `${name} imports ${from}`);
    }
  }
});
