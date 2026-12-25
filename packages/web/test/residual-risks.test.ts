// @verifies QV-04-REQ-014
// @verifies QV-19-REQ-038
// What nothing here can protect against is said, in the open, before enrolling and before casting.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';
import { navigate, startVoterBallot } from './helpers/a8-ballot.ts';
import { button, root, until, type Element } from './helpers/a8-dom.ts';

const RISKS = ['qv.risk.twoKeys', 'qv.key.residual', 'qv.privacy.nc3'] as const;
const folded = (node: Element): boolean => node.tag === 'details' || (node.parent !== undefined && folded(node.parent));
function assertInTheOpen(where: string): void {
  for (const key of RISKS) {
    const shown = root.find((element) => element.textContent === EN[key].message && !folded(element));
    assert.ok(shown.length > 0, `${where}: ${key} is not on the page outside collapsed details`);
  }
}

test('the residual risks are visible before enrolling and before casting', async () => {
  const ballot = await startVoterBallot('residual-risks');
  assertInTheOpen('choosing');
  button('Review my choices').click();
  assertInTheOpen('reviewing');
  button('Seal my ballot').click();
  await until(() => root.find((element) => element.id === 'cast-btn' && !element.disabled).length === 1, 'sealed ballot');
  assertInTheOpen('before casting');
  await navigate(`/e/${ballot.apiId}/key`);
  await until(() => root.textContent.includes(EN['qv.vote.keyWhat'].message), 'key page');
  assertInTheOpen('before enrolling');
});
