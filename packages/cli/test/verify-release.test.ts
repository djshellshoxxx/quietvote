// @verifies QV-19-REQ-025 (partial: hash list only; no signature is ever accepted)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { jcs } from '@quietvote/crypto';
import { run } from '../src/main.ts';

const hex = (algo: string, data: string) => createHash(algo).update(data).digest('hex');
const FILES: Record<string, string> = { 'qv-linux': 'binary', 'assets/app.js': 'app', 'verifier.html': '<p>', 'sbom.cdx.json': '{}', 'provenance.intoto.jsonl': 'p' };
const manifest = (): Record<string, unknown> => ({
  schema: 'qv-release/1', version: '0.0.1', channel: 'nightly', created: '2027-01-15T12:00:00Z',
  git: { repo: 'r', commit: 'a'.repeat(40), tag: 'v0.0.1', tag_signed: false },
  protocol: { versions: ['qv-proto/1'], min_client_protocol: 'qv-proto/1' },
  node: { version: '24.0.0', sha256: 'b'.repeat(64) },
  artifacts: [{ name: 'qv-linux', sha256: hex('sha256', 'binary'), size: 6 }],
  client_assets: [{ path: 'assets/app.js', sha384: hex('sha384', 'app') }],
  verifier_page: { sha256: hex('sha256', '<p>') },
  sbom: [{ name: 'sbom.cdx.json', sha256: hex('sha256', '{}') }],
  provenance: [{ name: 'provenance.intoto.jsonl', sha256: hex('sha256', 'p') }],
  builds: [{ builder: 'test', digest: 'c' }],
});

function release(m: unknown = manifest(), files = FILES): string {
  const dir = mkdtempSync(join(tmpdir(), 'qv-release-'));
  for (const [path, data] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), data); }
  writeFileSync(join(dir, 'release-manifest.json'), typeof m === 'string' ? m : jcs(m));
  return dir;
}

async function qv(...argv: string[]) {
  let out = '';
  const code = await run(['verify-release', ...argv], { out: (s: string) => { out += s; }, err: (s: string) => { out += s; }, env: {}, stdinText: async () => '' } as never);
  return { code, out };
}

test('matching hashes are INCOMPLETE with an explicit refusal, never a pass, even with signature files present', async () => {
  const dir = release();
  writeFileSync(join(dir, 'release-manifest.json.minisig'), 'not checked');
  const r = await qv(dir, '--json');
  assert.equal(r.code, 3, r.out);
  const j = JSON.parse(r.out);
  assert.equal(j.verdict, 'INCOMPLETE');
  assert.equal(j.files_matched, 5);
  assert.equal(j.maintainer_signatures, 'not_checked');
  assert.equal(j.sigstore, 'not_checked');
  assert.match(j.refusal, /NOT verified/);
  assert.match((await qv(dir)).out, /Maintainer signatures: not checked/);
});

test('changed, missing, resized, unlisted and linked files fail', async () => {
  const cases: [string, (d: string) => void, RegExp][] = [
    ['changed', (d) => writeFileSync(join(d, 'assets/app.js'), 'APP'), /hash_mismatch: assets\/app\.js/],
    ['resized', (d) => writeFileSync(join(d, 'qv-linux'), 'binary!'), /size_mismatch: qv-linux/],
    ['missing', (d) => unlinkSync(join(d, 'verifier.html')), /missing: verifier\.html/],
    ['unlisted', (d) => writeFileSync(join(d, 'assets/extra.js'), 'x'), /unlisted: assets\/extra\.js/],
    ['linked', (d) => { unlinkSync(join(d, 'sbom.cdx.json')); symlinkSync(join(d, 'qv-linux'), join(d, 'sbom.cdx.json')); }, /not_regular: sbom\.cdx\.json/],
  ];
  for (const [name, change, expected] of cases) {
    if (name === 'linked' && process.platform === 'win32') continue;
    const dir = release();
    change(dir);
    const r = await qv(dir);
    assert.equal(r.code, 1, name);
    assert.match(r.out, expected, name);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a malformed, open-schema, non-canonical or unsafe manifest is refused', async () => {
  const change = (f: (m: any) => void) => { const m = manifest(); f(m); return m; };
  const bad: unknown[] = [
    '{', JSON.stringify(manifest(), null, 2),
    change((m) => { m.extra = 'x'; }), change((m) => { delete m.sbom; }), change((m) => { m.schema = 'qv-release/2'; }),
    change((m) => { m.artifacts[0].name = '../x'; }), change((m) => { m.artifacts[0].name = '/etc/hostname'; }),
    change((m) => { m.client_assets[0].path = 'qv-linux'; }), change((m) => { m.artifacts[0].sha256 = 'A'.repeat(64); }),
    change((m) => { m.artifacts[0].size = -1; }),
  ];
  for (const [i, m] of bad.entries()) assert.equal((await qv(release(m))).code, 4, `case ${i}`);
});

test('a URL, a missing manifest and no argument are refused', async () => {
  assert.equal((await qv('https://example.invalid/r')).code, 4);
  assert.equal((await qv(mkdtempSync(join(tmpdir(), 'qv-empty-')))).code, 4);
  assert.equal((await qv()).code, 2);
});
