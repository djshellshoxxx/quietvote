// @verifies QV-02-REQ-033
// Snapshot of "Rules at a glance": the only inputs are the manifest and the catalog.
process.env.TZ = 'UTC';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Manifest } from '@quietvote/protocol';
import { createTranslator } from '../src/i18n/index.ts';
import { rulesGlance } from '../src/ui/rules-glance.ts';
import { Node, installDom } from './helpers/text-dom.ts';

installDom();
const tr = createTranslator('en');
const manifest = {
  t: 2, n: 3, trustees: [{ name: 'Ada' }, { name: 'Ben' }, { name: 'Cy' }], ballots: { max_per_voter: 4 },
  voting_open: '2027-01-02T09:00:00Z', voting_close: '2027-01-09T17:00:00Z', quorum: { type: 'fraction', basis: 'roll', num: 1, den: 2 },
  contests: [
    { id: 'q', title: 'Adopt?', method: 'yes-no', options: [], rule: { type: 'threshold', num: 2, den: 3, basis: 'yes+no', strict: false } },
    { id: 'c', title: 'Committee', method: 'k-of-n', selection_limit: 2, options: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
  ],
} as unknown as Manifest;
const lines = (m: Manifest): string[] => (rulesGlance(m, tr) as unknown as Node).find((n) => n.tag === 'li')
  .map((n) => n.textContent.replace(/[\u2068\u2069]/g, '').replace(/\u202f/g, ' '));

test('every line comes from the manifest', () => {
  assert.deepEqual(lines(manifest), [
    'Who can vote: keys on the voter list. One ballot counts for each key.',
    'Adopt?: Choose one',
    'Committee: Choose up to 2 options',
    'Adopt?: passes with at least 2/3 of yes and no votes.',
    'Quorum: at least 1/2 of the voter list.',
    'Opens Sat, Jan 2, 2027, 09:00 UTC (UTC+00:00, UTC) 2027-01-02T09:00:00Z',
    'Closes Sat, Jan 9, 2027, 17:00 UTC (UTC+00:00, UTC) 2027-01-09T17:00:00Z',
    'Nobody can open a single ballot alone. Opening needs 2 of the 3 trustees (Ada, Ben, and Cy) working together, and they open only the combined total.',
    'You can vote again before the vote closes. Only your newest ballot counts.',
    'Ballots each voter may send: 4.',
    'Visible to everyone who can see this election: that you voted, when, and your ballot code. Not visible: what you chose.',
    'Download the election bundle and run it through the standalone verifier or the command-line verifier. Do not rely on this page alone.',
  ]);
});

test('a different manifest changes the page; one-ballot elections promise no change of vote', () => {
  const one = lines({ ...manifest, ballots: { max_per_voter: 1, max_spoils_per_voter: 0 }, quorum: undefined as never });
  assert.ok(one.includes('Quorum: none.'));
  assert.ok(!one.some((line) => /vote again|Ballots each voter/.test(line)));
});
