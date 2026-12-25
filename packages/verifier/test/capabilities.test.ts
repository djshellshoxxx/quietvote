// The capability listing may claim only what these tests show over the public vectors.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { verifierCapabilities, verifierMain, verifyBundle } from '../src/index.ts';

const V = new URL('../../../test-vectors/v1/', import.meta.url);
const read = (name: string): any => JSON.parse(readFileSync(new URL(name, V), 'utf8'));

test('operation verify.election: every corpus election gets its expected verdict', async () => {
  assert.deepEqual(verifierCapabilities().operations, ['log.verify_election', 'verify.election']);
  for (const name of ['tiny-yesno-3v', 'small-approval-20v', 'log-layer-4v']) {
    const r = await verifyBundle(read(`elections/${name}/bundle.json`), { allowNoLog: true });
    assert.equal(r.verdict, read(`elections/${name}/expected-report.json`).verdict, name);
    assert.equal(r.checks.V13.status, 'not_run');
  }
});

test('operation log.verify_election: the composed verifier reaches the expected verdict on every log vector', async () => {
  const { vectors } = read('elections/log-layer-4v/vectors.json');
  for (const v of vectors) {
    const { bundle, board, receipts, observed, witnesses } = v.input;
    const r = await verifyBundle({ ...read(bundle.path), board: { ...read(board.path), ...board.replace } }, {
      allowNoLog: true, ...(receipts && { receipts }), ...(observed && { observedCheckpoints: observed }), ...(witnesses && { witnesses }),
    });
    const want = v.expect.ok ? v.expect.output.verdict : v.tags.find((t: string) => t.startsWith('verdict:')).slice(8);
    assert.equal(r.verdict, want, v.id);
  }
});

test('named limits are real: a gzip wrapper is refused; the raw export needs no witness policy', async () => {
  const bundle = { ...read('elections/log-layer-4v/bundle.json'), board: read('elections/log-layer-4v/board.json') };
  assert.equal((await verifyBundle(bundle)).verdict, 'PASS');
  const gz = await verifyBundle(gzipSync(JSON.stringify(bundle)));
  assert.equal(gz.verdict, 'FAIL');
  assert.equal(gz.findings[0]?.code, 'E_SCHEMA');
});

test('qv-verify --capabilities prints the listing and refuses other arguments', async () => {
  let out = '';
  const io = { out: (s: string) => { out += s; }, err: () => {} };
  assert.equal(await verifierMain(['--capabilities', '--json'], io), 0);
  assert.deepEqual(JSON.parse(out), verifierCapabilities());
  assert.deepEqual(Object.keys(JSON.parse(out)), ['implementation', 'version', 'status', 'operations', 'inputs', 'unsupported']);
  out = '';
  assert.equal(await verifierMain(['--capabilities'], io), 0);
  assert.match(out, /experimental, unaudited/);
  assert.equal(await verifierMain(['--capabilities', 'x.json'], io), 2);
});
