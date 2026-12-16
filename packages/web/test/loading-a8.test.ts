// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-11 (WCAG 4.1.3): the loading text is a status message, and after 8 seconds it says the work is still running.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';
import { startApp } from '../src/ui/app.ts';
import { MemoryStorage } from '../src/key/storage.ts';
import { dom, drain, installDom, main, openStream, root, runDueTasks } from './helpers/a8-dom.ts';

const origin = 'https://quietvote.test';
const id = '0123456789abcdef0123456789abcdef';
const location = installDom(origin, async (input: string, init?: RequestInit) => {
  const url = new URL(String(input), origin);
  if (url.pathname.endsWith('/events')) return openStream(init);
  return new Promise<Response>(() => { /* the election never answers: the view stays in its loading state */ });
});
location.pathname = `/e/${id}/rules`;
startApp({ root: root as unknown as HTMLElement, storage: new MemoryStorage(), build: { version: 'test', id: 'a8-loading' } });
await drain();

test('the loading text is a status message and becomes a slow-connection message after 8 seconds', async () => {
  const loading = EN['qv.shell.loading'].message, slow = EN['qv.shell.loadingSlow'].message;
  const status = main().find((element) => element.tag === 'p' && element.textContent === loading)[0];
  assert.ok(status, 'the loading text is shown while the election loads');
  assert.equal(status.getAttribute('role'), 'status', 'the loading text is announced as a status');

  dom.now = 7999; runDueTasks(); await drain();
  assert.equal(main().find((element) => element.textContent === slow).length, 0, 'not slow before 8 seconds');
  dom.now = 8000; runDueTasks(); await drain();
  const slowStatus = main().find((element) => element.attrs.get('role') === 'status' && element.textContent === slow)[0];
  assert.ok(slowStatus, 'after 8 seconds the status says the work is still running');
});
