// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-06 (WCAG 4.1.2 / 2.5.3, per-contest Change control) and A8-09 (WCAG 2.4.3 / 1.3.1, review heading and focus).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultContests } from '../../protocol/test/helpers/sim.ts';
import { startVoterBallot, type BallotContests } from './helpers/a8-ballot.ts';
import { button, dom, drain, hasButton, root, type Element } from './helpers/a8-dom.ts';

const board = defaultContests().find((c) => c.id === 'board')!;
const contests: BallotContests = [
  { ...board, id: 'panel', title: 'Panel', options: ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id.toUpperCase() })), selection_limit: 3 },
  board,
];
await startVoterBallot('a8-ballot-review', contests);

function fieldsetFor(title: string): Element {
  const found = root.find((element) => element.tag === 'fieldset' && element.find((child) => child.tag === 'legend' && child.textContent === title).length > 0)[0];
  assert.ok(found, `fieldset ${title}`);
  return found;
}
const checkedIn = (title: string): string[] => fieldsetFor(title)
  .find((element) => element.tag === 'input' && element.checked).map((element) => element.attrs.get('value') ?? '');

test('review focuses its heading and offers one Change control per contest that returns with the same choices', async () => {
  fieldsetFor('Panel').find((element) => element.tag === 'input')[0]!.toggle(true);
  const panelBoxes = fieldsetFor('Panel').find((element) => element.tag === 'input');
  panelBoxes[2]!.toggle(true);
  fieldsetFor('Board').find((element) => element.tag === 'input')[1]!.toggle(true);

  button('Review my choices').click(); await drain();

  const heading = root.find((element) => element.tag === 'h2' && element.textContent === 'Review your choices')[0];
  assert.ok(heading, 'the review has an h2 heading "Review your choices"');
  assert.equal(dom.focused, heading, 'entering review moves focus to that heading');

  const changes = root.find((element) => element.tag === 'button' && (element.attrs.get('aria-label') ?? '').startsWith('Change choice for '));
  // The translator wraps interpolated values in invisible bidi isolates (U+2066-U+2069); they are not part of the name.
  assert.deepEqual(changes.map((element) => element.attrs.get('aria-label')?.replace(/[\u2066-\u2069]/g, '')), ['Change choice for Panel', 'Change choice for Board']);

  changes[0]!.click(); await drain();
  assert.ok(hasButton('Review my choices'), 'a Change control returns to the selection screen');
  assert.deepEqual(checkedIn('Panel'), ['a', 'c'], 'the contest keeps its prior choices');
  assert.deepEqual(checkedIn('Board'), ['q'], 'the other contests keep theirs');
});
