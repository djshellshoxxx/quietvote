// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-11 round 2: the 8-second "still working" text belongs to the route that started it. Leaving that route before 8 s
// must leave no stale text; the new route's own loading timer is the only one that can speak.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';
import { startApp } from '../src/ui/app.ts';
import { MemoryStorage } from '../src/key/storage.ts';
import { dom, drain, events, installDom, live, main, openStream, root, runDueTasks } from './helpers/a8-dom.ts';

const origin = 'https://quietvote.test';
const id = '0123456789abcdef0123456789abcdef';
const other = 'fedcba9876543210fedcba9876543210';
const location = installDom(origin, async (input: string, init?: RequestInit) => {
  const url = new URL(String(input), origin);
  if (url.pathname.endsWith('/events')) return openStream(init);
  return new Promise<Response>(() => { /* never answers */ });
});
location.pathname = `/e/${id}/rules`;
startApp({ root: root as unknown as HTMLElement, storage: new MemoryStorage(), build: { version: 'test', id: 'a8-loading-route' } });
await drain();

test('leaving a loading route before 8 seconds leaves no stale "still working" text', async () => {
  const slow = EN['qv.shell.loadingSlow'].message;
  dom.now = 4_000; runDueTasks(); await drain();
  location.pathname = `/e/${other}/rules`; events.dispatch('popstate'); await drain();
  assert.equal(live('polite').textContent, EN['qv.shell.loading'].message, 'the new route announces its own loading text');

  dom.now = 8_000; runDueTasks(); await drain();
  assert.equal(main().find((element) => element.textContent === slow).length, 0, 'the first route timer (due at 8 s) was cancelled');
  assert.notEqual(live('polite').textContent, slow);

  dom.now = 12_000; runDueTasks(); await drain();
  assert.equal(main().find((element) => element.tag === 'p' && element.textContent === slow).length, 1, 'the new route speaks at its own 8 seconds');
});
