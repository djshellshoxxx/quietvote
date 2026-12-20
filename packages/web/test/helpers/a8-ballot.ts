// SPDX-License-Identifier: AGPL-3.0-or-later
// Real startApp on the A8 DOM adapter, booted into a voter's ballot (unlocked key, Vote view) against a FakeBoard.
import { streamRng } from '@quietvote/crypto';
import { defaultContests, setup } from '../../../protocol/test/helpers/sim.ts';
import { startApp } from '../../src/ui/app.ts';
import { EN } from '../../src/i18n/en.ts';
import { MemoryStorage } from '../../src/key/storage.ts';
import { defaultDeps, FLOOR_PARAMS, wrapSeed } from '../../src/key/keystore.ts';
import { keySlot } from '../../src/flow/onboarding.ts';
import { FakeBoard } from './fake-board.ts';
import { button, drain, dom, events, get, hasButton, installDom, main, openStream, resetDom, root, until, type Element } from './a8-dom.ts';

export const passphrase = 'correct horse battery staple';
const origin = 'https://quietvote.test';
let current: URL | undefined;

export function field(label: string): Element {
  const name = get((element) => element.tag === 'label' && element.textContent.trim() === label, label);
  return name.attrs.has('for') ? get((element) => element.id === name.attrs.get('for')) : name.children.find((element) => element.tag === 'input')!;
}

/** Path change plus popstate, as the SPA's router expects. */
export async function navigate(path: string): Promise<void> {
  if (!current) throw new Error('ballot harness not started');
  current.pathname = path; events.dispatch('popstate'); await drain();
}

export type BallotContests = ReturnType<typeof defaultContests>;

/** Boots the SPA for one voter with an unlocked key and waits for the Vote view's "Review my choices" button. */
const realDateNow = Date.now;
export async function startVoterBallot(seed: string, contests?: BallotContests, options: { startBeforeCloseMs?: number; unlock?: boolean } = {}) {
  resetDom();
  Date.now = realDateNow;
  const sim = await setup({ seed, n: 3, t: 2, voters: 4, minCounted: 3, ...(contests ? { contests } : {}) });
  if (options.startBeforeCloseMs !== undefined) {
    // A controllable clock: the app's Date.now and the fake timers read the same virtual time.
    dom.now = Date.parse(sim.manifest.voting_close) - options.startBeforeCloseMs;
    Date.now = () => dom.now;
  }
  const board = new FakeBoard(sim);
  current = installDom(origin, async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), origin);
    if (url.pathname.endsWith('/events')) return openStream(init);
    return board.fetch(url.pathname + url.search, init);
  });
  const wrapped = await wrapSeed(sim.voters[0]!.secretKey.slice(), passphrase, { ...defaultDeps(), rng: streamRng(`${seed}-key`) }, FLOOR_PARAMS);
  const storage = new MemoryStorage();
  await storage.putKey(keySlot(board.apiId), wrapped.container);
  current.pathname = `/e/${board.apiId}/key`;
  startApp({ root: root as unknown as HTMLElement, storage, build: { version: 'test', id: seed } });
  await drain();
  if (options.unlock === false) {
    // Locked: the Vote view must show the locked notice and never a ballot.
    await navigate(`/e/${board.apiId}/vote`);
    await until(() => main().textContent.includes(EN['qv.key.locked'].message), 'locked vote view');
    return { sim, board, storage, apiId: board.apiId };
  }
  field('Passphrase').value = passphrase; button('Unlock key').click();
  await until(() => hasButton('Download key file'), 'unlock');
  await until(() => main().textContent.includes('You are on the voter list.'), 'voter list');
  await navigate(`/e/${board.apiId}/vote`);
  await until(() => hasButton('Review my choices'), 'ballot');
  return { sim, board, storage, apiId: board.apiId };
}
