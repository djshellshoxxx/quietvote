// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-01 (WCAG 3.3.1, inline over-selection error) and A8-02 (WCAG 4.1.3 counter, limit linked to its contest).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultContests } from '../../protocol/test/helpers/sim.ts';
import { startVoterBallot, type BallotContests } from './helpers/a8-ballot.ts';
import { byId, drain, live, root, type Element } from './helpers/a8-dom.ts';

const board = defaultContests().find((c) => c.id === 'board')!;
const contests: BallotContests = [
  { ...board, id: 'panel', title: 'Panel', options: ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id.toUpperCase() })), selection_limit: 3 },
  board,
];
await startVoterBallot('a8-ballot-selection', contests);

/** The fieldset whose legend is the contest title. */
function fieldsetFor(title: string): Element {
  const found = root.find((element) => element.tag === 'fieldset' && element.find((child) => child.tag === 'legend' && child.textContent === title).length > 0)[0];
  assert.ok(found, `fieldset ${title}`);
  return found;
}
const describedBy = (element: Element): string[] => (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
const counterOf = (fieldset: Element): Element => {
  const counter = fieldset.find((element) => element.tag === 'p' && element.attrs.has('aria-live'))[0];
  assert.ok(counter, 'selection counter');
  return counter;
};

test('a fourth choice is refused with an inline message inside its contest, and announced', async () => {
  const panel = fieldsetFor('Panel');
  const boxes = panel.find((element) => element.tag === 'input' && element.attrs.get('type') === 'checkbox');
  assert.equal(boxes.length, 4);
  for (const box of boxes.slice(0, 3)) box.toggle(true);
  boxes[3]!.toggle(true);
  assert.equal(boxes[3]!.checked, false, 'the over-selected box is unchecked again');

  await drain();
  const message = "You can choose up to 3. You've chosen 4.";
  const error = panel.find((element) => element.tag === 'p' && element.textContent === message)[0];
  assert.ok(error, 'the refusal is rendered inside the contest');
  assert.ok(error.id, 'the refusal has an id');
  assert.ok(describedBy(panel).includes(error.id), 'the contest is described by the refusal');
  assert.equal(live('urgent').textContent, message, 'the refusal is still announced');
  assert.equal(counterOf(panel).textContent, '3 of 3 selected');

  boxes[0]!.toggle(false);
  assert.equal(describedBy(panel).includes(error.id), false, 'a valid change clears the refusal');
  assert.equal(error.textContent, '');
});

// The counter's politeness (audit A8-02 second half) is not asserted here: a polite counter region is a second polite
// region, which QV-13-REQ-021 and the B3-18 test forbid. That needs an owner decision, so it is not implemented.
test('the selection limit is linked to its contest', async () => {
  const boardFieldset = fieldsetFor('Board');
  const described = describedBy(boardFieldset).map((id) => byId(id).textContent).join(' ');
  assert.match(described, /Choose up to 2 options/);
});
