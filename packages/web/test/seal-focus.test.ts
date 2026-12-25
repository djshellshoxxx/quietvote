// @verifies QV-13-REQ-022
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startVoterBallot } from './helpers/a8-ballot.ts';
import { button, dom, root, until } from './helpers/a8-dom.ts';

test('when sealing finishes, focus lands on the heading that holds the ballot code, not past it', async () => {
  await startVoterBallot('seal-focus');
  button('Review my choices').click(); button('Seal my ballot').click();
  await until(() => root.find((element) => element.id === 'cast-btn' && !element.disabled).length === 1, 'sealed ballot');
  const focused = dom.focused!;
  assert.equal(focused.tag, 'h2');
  assert.equal(focused.getAttribute('tabindex'), '-1');
  const code = focused.find((element) => element.getAttribute('class') === 'code');
  assert.equal(code.length, 1, 'the heading carries the code itself');
  assert.match(focused.textContent, /^Ballot code: /);
});
