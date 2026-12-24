// QV-ADR-027 N-37c (with QV-ADR-024): trustees are CLI-only. The web client may verify public DKG/tally records, post organizer
// markers and relay records a trustee already signed with `qv-trustee`; it must never produce trustee material (dealings, shares,
// complaints, key confirmations, partial decryptions). `scripts/check-deps.mjs` already refuses trustee/CLI package imports; these
// checks cover the trustee-secret functions that live in the shared protocol and crypto packages.
// Recovered from PR #27 (b2f043e) and extended: re-exports, namespace and dynamic imports, crypto producers, completeness.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import * as crypto from '@quietvote/crypto';
import * as protocol from '@quietvote/protocol';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

/** Functions that need a trustee secret, create or reconstruct one, or build a trustee-only record body. */
const PRODUCERS = new Set([
  'dkgCommitFor', 'dkgDeal', 'dkgMakeShares', 'dkgReceiveShare', 'dkgMakeComplaint', 'dkgFinalShare', 'dkgKeyconf', 'trusteeDecryptTally', 'trusteeDecryptSpoiled',
  'pokProve', 'shareKeyProve', 'dhProve', 'decProve', 'spoilDecProve', 'encryptShare', 'decryptShare', 'decryptShareWithDh', 'reconstructSecret',
  'elgamalDecryptToPoint', 'polyEval', 'feldmanCommit',
]);
/** Same naming pattern, but public verification, combination, encoding, or the voter's own ballot proofs. */
const ALLOWED = new Set([
  'adjudicateDkg', 'dealingCommitHash', 'dealingDigest', 'checkDealing', 'verifyKeyconf', 'decryptAggregates', 'decryptSpoiled', 'collectSpoilShares',
  'shareKey', 'shareToHex', 'shareFromHex', 'cdsProve', 'limitProve', 'shareKeyVerify', 'feldmanVerifyShare', 'publicKeyShare', 'combineShares',
]);
const SUSPECT = /prove$|deal|share|decrypt|keyconf|complaint|reconstruct|dkg|trustee/i;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const SHARED = /^@quietvote\/(?:protocol|crypto)(?:\/|$)|\/(?:protocol|crypto)\/src\//;

/** Returns why `src` crosses the trustee boundary, or [] when it does not. */
function trusteeViolations(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
    if (/^@quietvote\/(?:trustee|cli)(?:\/|$)|\/(?:trustee|cli)\/src\//.test(m[1]!)) out.push('imports the trustee/CLI package');
  }
  for (const m of src.matchAll(/(?:import|export)\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    if (!SHARED.test(m[2]!)) continue;
    for (const name of m[1]!.split(',').map((s) => s.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!)) if (PRODUCERS.has(name)) out.push(`uses ${name}`);
  }
  // Whole-module access cannot be checked by name.
  for (const m of src.matchAll(/(?:import|export)\s*\*\s*(?:as\s+\w+\s*)?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    if (SHARED.test((m[1] ?? m[2])!)) out.push('whole-module access to a shared package');
  }
  return out;
}

test('N-37c: no web source reaches a trustee-secret function or the trustee/CLI packages', () => {
  const all = files(SRC);
  assert.ok(all.length > 20, 'scanned the web sources');
  for (const f of all) assert.deepEqual(trusteeViolations(readFileSync(f, 'utf8')), [], f.slice(SRC.length));
});

test('N-37c negative: the scan catches each forbidden form', () => {
  const P = '@quietvote/protocol';
  assert.equal(ALLOWED.has('dkgCommitFor'), false, 'dkgCommitFor builds a trustee Round-0 dkg-commit record body');
  assert.deepEqual(trusteeViolations(`import { dkgCommitFor } from '${P}';`), ['uses dkgCommitFor']);
  assert.deepEqual(trusteeViolations(`import { dkgDeal, verifyKeyconf } from '${P}';`), ['uses dkgDeal']);
  assert.deepEqual(trusteeViolations(`import {\n  check,\n  trusteeDecryptTally as td,\n} from '../../protocol/src/tally.ts';`), ['uses trusteeDecryptTally']);
  assert.deepEqual(trusteeViolations(`export { decProve as p } from '@quietvote/crypto';`), ['uses decProve']);
  for (const whole of [`import * as P from '${P}';`, `export * from '${P}';`, `export * as P from '${P}';`, `const m = await import('${P}');`]) {
    assert.deepEqual(trusteeViolations(whole), ['whole-module access to a shared package'], whole);
  }
  for (const pkg of [`import { x } from '@quietvote/trustee';`, `import { x } from '../../trustee/src/trustee.ts';`, `await import('@quietvote/cli');`, `import '@quietvote/trustee';`]) {
    assert.deepEqual(trusteeViolations(pkg), ['imports the trustee/CLI package'], pkg);
  }
  for (const p of PRODUCERS) assert.deepEqual(trusteeViolations(`import { ${p} } from '${P}';`), [`uses ${p}`]);
  assert.deepEqual(trusteeViolations(`import { adjudicateDkg, verifyKeyconf, decryptAggregates } from '${P}';`), [], 'verifiers and combiners stay allowed');
});

test('N-37c: every suspiciously named shared export is classified, so a new trustee producer cannot slip past the scan', () => {
  const runtime = new Set([...Object.entries(protocol), ...Object.entries(crypto)].filter(([, v]) => typeof v === 'function').map(([k]) => k));
  const unclassified = [...runtime].filter((n) => SUSPECT.test(n) && !PRODUCERS.has(n) && !ALLOWED.has(n));
  assert.deepEqual(unclassified, []);
  assert.deepEqual([...PRODUCERS, ...ALLOWED].filter((n) => !runtime.has(n)), [], 'no stale names');
  assert.deepEqual([...PRODUCERS].filter((n) => ALLOWED.has(n)), []);
});

/** Record bodies only a trustee signs. Organizer/coordinator `marker` records stay allowed. */
const TRUSTEE_RECORD = /(?:['"]?type['"]?)\s*:\s*['"](dkg-commit|dkg-dealing|dkg-shares|dkg-complaint|dkg-keyconf|spoil-share)['"]/;

test('N-37c: the web builds no trustee-signed record body and has no trustee route', () => {
  for (const f of files(SRC)) assert.ok(!TRUSTEE_RECORD.test(readFileSync(f, 'utf8')), `${f.slice(SRC.length)} builds a trustee record body`);
  assert.ok(TRUSTEE_RECORD.test(`const b = { proto: PROTO_ID, type: 'dkg-keyconf', j: 1 };`), 'negative control');
  assert.ok(TRUSTEE_RECORD.test(`const c = { "type": "dkg-commit", i: 1, h: "00" };`), 'negative control: double-quoted dkg-commit');
  assert.ok(!TRUSTEE_RECORD.test(`const marker = { proto: PROTO_ID, type: 'marker', name: 'dkg-open' };`), 'organizer markers stay allowed');
  assert.ok(!/trustee/i.test(readFileSync(join(SRC, 'ui/route.ts'), 'utf8')));
});
