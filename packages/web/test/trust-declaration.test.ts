// @verifies QV-07-REQ-004
// @verifies QV-02-REQ-004
// The declaration reads the signed manifest and nothing else; what it does not say is shown as "not stated".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Manifest } from '@quietvote/protocol';
import { createTranslator } from '../src/i18n/index.ts';
import { singlePoint, trustDeclaration } from '../src/ui/trust.ts';
import { Node, installDom } from './helpers/text-dom.ts';

installDom();
const tr = createTranslator('en');
const manifest = (o: { t?: number; n?: number; stewards?: number; quorum?: number; witnesses?: number; max?: number }): Manifest => ({
  t: o.t ?? 2, n: o.n ?? 3, trustees: Array.from({ length: o.n ?? 3 }, (_, i) => ({ name: `T${i + 1}` })),
  coordinator: { keys: Array.from({ length: o.stewards ?? 2 }, (_, i) => `k${i}`), m: 1 },
  bb: { witness_quorum: o.quorum ?? 0, ...(o.witnesses ? { witnesses: Array.from({ length: o.witnesses }, () => ({})) } : {}) },
  ballots: { max_per_voter: o.max ?? 1 }, roll: { scheme: 'ed25519-roll-v1' },
}) as unknown as Manifest;
const plain = (s: string): string => s.replace(/[\u2068\u2069]/g, '');
const shown = (m: Manifest): string[] => (trustDeclaration(m, tr, new Node('a') as unknown as HTMLElement) as unknown as Node)
  .find((n) => n.tag === 'li' || n.tag === 'p').map((n) => plain(n.textContent));
const trustees = (t: number, n: number): string => `Nobody can open a single ballot alone. Opening needs ${t} of the ${n} trustees`;

const cases = [
  { name: 'two stewards, no witnesses, one ballot', o: {}, stewardWarning: false, solo: false, witnesses: '0 of 0', tier: '0', revote: false },
  { name: 'one steward', o: { stewards: 1 }, stewardWarning: true, solo: false, witnesses: '0 of 0', tier: '0', revote: false },
  { name: 'one trustee', o: { t: 1, n: 1 }, stewardWarning: false, solo: true, witnesses: '0 of 0', tier: '0', revote: false },
  { name: 'one witness needed', o: { quorum: 1, witnesses: 1 }, stewardWarning: false, solo: false, witnesses: '1 of 1', tier: 'not stated', revote: false },
  { name: 'two of three witnesses, revoting', o: { quorum: 2, witnesses: 3, max: 4 }, stewardWarning: false, solo: false, witnesses: '2 of 3', tier: 'not stated', revote: true },
  { name: 'listed witnesses that nobody has to hear from', o: { witnesses: 2, stewards: 1, max: 2 }, stewardWarning: true, solo: false, witnesses: '0 of 2', tier: '0', revote: true },
  { name: 'five trustees', o: { t: 3, n: 5 }, stewardWarning: false, solo: false, witnesses: '0 of 0', tier: '0', revote: false },
];

for (const c of cases) {
  test(`trust declaration: ${c.name}`, () => {
    const lines = shown(manifest(c.o));
    const has = (text: string): boolean => lines.some((l) => l.startsWith(text));
    assert.ok(has(trustees(c.o.t ?? 2, c.o.n ?? 3)), lines.join('\n'));
    assert.ok(has('Overlap between operator, stewards and trustees: not stated.'));
    assert.ok(has(`Witnesses needed to sign the record: ${c.witnesses}.`), lines.join('\n'));
    assert.ok(has(`Witness tier: ${c.tier}.`), lines.join('\n'));
    assert.equal(has('Single point of failure'), c.stewardWarning);
    assert.equal(has('Organizer can read individual ballots'), c.solo);
    assert.ok(has(c.revote ? 'You can vote again before the vote closes' : 'This election allows one ballot'), lines.join('\n'));
    assert.ok(has('Who can vote: keys on the voter list.'));
    assert.equal(singlePoint(manifest(c.o), tr) !== null, c.stewardWarning, 'the same warning is used in the election header');
  });
}
