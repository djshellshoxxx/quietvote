// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-11 (WCAG 4.1.3): the loading text is announced through the page's one polite region, and after 8 seconds the
// visible text and the announcement say the work is still running (en.ts qv.shell.loadingSlow). A role on the
// paragraph would add a third live region, which QV-13-REQ-021 and the B3-18 test forbid.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';
import { startApp } from '../src/ui/app.ts';
import { MemoryStorage } from '../src/key/storage.ts';
import { dom, drain, installDom, live, main, openStream, root, runDueTasks } from './helpers/a8-dom.ts';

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

test('the loading text is announced politely and becomes a slow-connection message after 8 seconds', async () => {
  const loading = EN['qv.shell.loading'].message, slow = EN['qv.shell.loadingSlow'].message;
  assert.equal(main().find((element) => element.tag === 'p' && element.textContent === loading).length, 1, 'the loading text is shown while the election loads');
  assert.equal(live('polite').textContent, loading, 'the loading text is announced in the shared polite region');
  assert.equal(live('urgent').textContent, '', 'loading is not an assertive alert');

  dom.now = 7999; runDueTasks(); await drain();
  assert.equal(main().find((element) => element.textContent === slow).length, 0, 'not slow before 8 seconds');
  dom.now = 8000; runDueTasks(); await drain();
  assert.equal(main().find((element) => element.tag === 'p' && element.textContent === slow).length, 1, 'after 8 seconds the visible text says the work is still running');
  assert.equal(live('polite').textContent, slow, 'and the same message is announced');
});
