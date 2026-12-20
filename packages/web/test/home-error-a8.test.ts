// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-07/A8-08 (WCAG 3.3.1 Error Identification): the join-field error is shown next to the field and associated with it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from '../src/ui/app.ts';
import { MemoryStorage } from '../src/key/storage.ts';
import { dom, drain, get, installDom, live, openStream, root } from './helpers/a8-dom.ts';

const origin = 'https://quietvote.test';
const location = installDom(origin, async (input: string, init?: RequestInit) => {
  const url = new URL(String(input), origin);
  if (url.pathname.endsWith('/events')) return openStream(init);
  return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
});
location.pathname = '/';
startApp({ root: root as unknown as HTMLElement, storage: new MemoryStorage(), build: { version: 'test', id: 'a8-home-error' } });
await drain();

const badLink = 'That is not an election address on this server.';

test('a failing join address is announced, marked invalid, and described by its visible error message', async () => {
  const input = get((element) => element.tag === 'input' && element.attrs.get('type') === 'text', 'address field');
  const before = dom.focused;
  input.value = 'not an election address';
  get((element) => element.tag === 'button' && element.textContent === 'Open election', 'Open election').click();
  await drain();

  const message = root.find((element) => element.tag === 'p' && element.textContent === badLink)[0];
  assert.ok(message, 'the error text is rendered next to the field');
  assert.ok(message.id, 'the error message has an id');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.ok((input.getAttribute('aria-describedby') ?? '').split(/\s+/).includes(message.id), 'the field is described by the error message');
  assert.equal(live('urgent').textContent, badLink, 'the assertive announcement is kept');
  assert.equal(dom.focused, before, 'focus stays on the field after a failed submit (APG alert rule, A8-08)');
});
