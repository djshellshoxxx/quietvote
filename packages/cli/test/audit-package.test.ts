// QV-19-REQ-013: the browser's downloadable audit package (web/src/flow/audit.ts, `qv-audit/1`) audits offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bytesToHex, ed25519Keypair, jcs, sha256, streamRng } from '@quietvote/crypto';
import { NO_SUPERSEDES, buildBallot } from '@quietvote/protocol';
import { electionContext } from '../src/common.ts';
import { TINY, qv, tmp, utf8 } from './helpers.ts';

async function webPackage() {
  const ec = await electionContext(TINY);
  const seed = sha256(utf8('vec-tiny/voter0'));
  const built = buildBallot(ec.params, seed, ed25519Keypair(seed).publicKey, NO_SUPERSEDES, { budget: ['yes'] }, streamRng('audit-package'));
  assert.ok(built.ok);
  const b = built.value;
  return { format: 'qv-audit/1', manifest_hash: bytesToHex(ec.params.mh), ctx: bytesToHex(ec.params.ctx), code: bytesToHex(b.code),
    body: b.body, reveal: { xi: bytesToHex(b.xi), selections: b.selections } };
}

test('audit package: text and link forms verify; altered or mismatched packages fail; nothing is cast', async () => {
  const dir = tmp();
  try {
    const pkg = await webPackage();
    const file = join(dir, 'audit.json');
    const run = async (content: string, extra: string[] = []) => {
      writeFileSync(file, content);
      return qv(['ballot', 'audit', '--election', TINY, '--ballot', file, ...extra]);
    };
    const text = new TextDecoder().decode(jcs(pkg));
    for (const form of [text, `qv-audit:${Buffer.from(jcs(pkg)).toString('base64url')}\n`]) {
      const r = await run(form, ['--code', pkg.code]);
      assert.equal(r.code, 0, r.out + r.err);
      assert.match(r.out, /AUDIT PASSED/);
      assert.match(r.out, /selection budget: yes/);
      assert.match(r.out, /not cast/);
    }
    const unpinned = await run(text, ['--json']);
    const j = JSON.parse(unpinned.out);
    assert.equal(j.ok, true);
    assert.equal(j.audit_only, true);
    assert.equal(j.code_compared, false);

    assert.equal((await run(text, ['--code', '00'.repeat(32)])).code, 1, 'differs from the code on the voting screen');
    const altered = [
      { ...pkg, reveal: { ...pkg.reveal, selections: { budget: ['no'] } } },
      { ...pkg, code: '11'.repeat(32) },
      { ...pkg, manifest_hash: '22'.repeat(32) },
    ];
    for (const bad of altered) {
      const r = await run(JSON.stringify(bad));
      assert.equal(r.code, 1, r.out + r.err);
      assert.match(r.out, /AUDIT FAILED/);
      assert.doesNotMatch(r.out, /selection budget/);
    }
    for (const bad of [{ ...pkg, extra: 1 }, { ...pkg, reveal: { xi: pkg.reveal.xi } }, { ...pkg, body: null }]) {
      assert.equal((await run(JSON.stringify(bad))).code, 4);
    }
    assert.equal((await run('qv-audit:!!!')).code, 4);
    assert.equal((await run(text, ['--code', 'xyz'])).code, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
