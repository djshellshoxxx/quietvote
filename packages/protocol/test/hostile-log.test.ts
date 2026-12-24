// Hostile log and receipt input (helpers/hostile-log.ts) on the TypeScript verifier. The comparator runs the same table
// on both verifiers (npm run verifiers:compare).
import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyElection } from '../src/index.ts';
import { hostileLogCases } from './helpers/hostile-log.ts';

for (const c of hostileLogCases()) {
  test(`hostile log input: ${c.id}`, async () => {
    const r = await verifyElection(structuredClone(c.bundle), { log: structuredClone(c.log) });
    const findings = [...new Set(r.findings.filter((f) => f.cls !== 'L').map((f) => `${f.code}${f.cls === 'F' ? '!' : ''}`))].sort();
    const detail = JSON.stringify(r.findings.filter((f) => f.cls !== 'L'));
    if (c.codeOpen) assert.equal(findings.some((f) => f.endsWith('!')), c.verdict === 'FAIL', detail);
    else assert.deepEqual(findings, [...c.findings].sort(), detail);
    assert.equal(r.verdict, c.verdict, detail);
    assert.deepEqual(Object.entries(r.checks).filter(([, s]) => s === 'fail').map(([k]) => k).sort(), [...c.failed].sort(), detail);
  });
}
