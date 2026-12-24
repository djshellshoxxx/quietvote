// QV-19-REQ-013: the browser's downloadable audit package (web/src/flow/audit.ts, `qv-audit/1`) audits offline.
// The input is produced by the web package's own sealing and export functions, so a format change there is seen here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bytesToHex, ed25519Keypair, sha256, streamRng } from '@quietvote/crypto';
import { NO_SUPERSEDES } from '@quietvote/protocol';
import { auditLink, auditText, buildAuditPackage } from '../../web/src/flow/audit.ts';
import { requestFor, sealBallot } from '../../web/src/flow/seal.ts';
import { electionContext } from '../src/common.ts';
import { TINY, qv, tmp, utf8 } from './helpers.ts';

async function webPackage() {
  const ec = await electionContext(TINY);
  const seed = sha256(utf8('vec-tiny/voter0'));
  const selections = { budget: ['yes'] };
  const response = sealBallot(requestFor(ec.params, {
    voterPk: bytesToHex(ed25519Keypair(seed).publicKey), nonceKey: bytesToHex(sha256(utf8('test nonce key'))),
    supersedes: NO_SUPERSEDES, selections, attempt: 0,
  }), streamRng('audit-package'));
  assert.ok(response.ok, response.ok ? '' : response.error);
  return buildAuditPackage(ec.params, response.sealed, selections);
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
    const text = auditText(pkg);
    for (const form of [text, `${auditLink(pkg)}\n`]) {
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
