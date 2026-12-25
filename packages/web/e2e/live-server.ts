// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-10-REQ-017
// @verifies QV-26-REQ-031
// @verifies QV-09-REQ-010 QV-09-REQ-020
// Built SPA and real server. Request gates delay connections; no API response, stream frame or signature is replaced.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bytesToHex, streamRng } from '@quietvote/crypto';
import { ballotCode, expectedLogId, logOrigin, signRecord } from '@quietvote/protocol';
import { ballotCodeDisplay } from '../src/util/crockford.ts';
import { World } from '../../server/test/helpers/world.ts';
import { buildSite } from '../src/build/site.ts';
import { EN } from '../src/i18n/en.ts';
import { defaultDeps, FLOOR_PARAMS, serializeContainer, wrapSeed } from '../src/key/keystore.ts';
import { browserTools, launchBrowser } from './browser.ts';

function signal(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
async function until(condition: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition() && Date.now() < deadline) await new Promise<void>((resolve) => setTimeout(resolve, 10));
  assert.ok(condition(), label);
}

test('production browser recovers real SSE gaps and updates an open Results view', { timeout: 180_000 }, async (t) => {
  try { browserTools({ required: true }); }
  catch (error) {
    if (process.env.QV_REQUIRE_BROWSER !== '1' && error instanceof Error && error.message.startsWith('Browser checks unavailable:')) {
      t.skip(error.message); return;
    }
    throw error;
  }
  const dist = mkdtempSync(join(tmpdir(), 'qv-live-browser-'));
  const world = new World({ seed: 'web-live-browser-server', n: 3, t: 2, voters: 4, server: { staticDir: dist, sseHeartbeatMs: 100 } });
  let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined, started = false;
  const held: ReturnType<typeof signal>[] = [];
  try {
    browser = await launchBrowser(); await buildSite(dist); await world.start(); started = true;
    await world.setupOrgAndElection(); await world.registerVoters();
    assert.equal((await world.publishManifest()).status, 201); await world.ceremony(); assert.equal((await world.open()).status, 201);
    const runtime = (await world.server.pool.get(world.electionId))!;
    const eventRoute = world.server.http.routes.find((route) => route.path === '/api/v1/elections/:id/events')!;
    const handler = eventRoute.handler;
    let next: { reached: ReturnType<typeof signal>; release: ReturnType<typeof signal> } | undefined;
    const blockNext = () => { assert.equal(next, undefined); const gate = { reached: signal(), release: signal() }; next = gate; held.push(gate.release); return gate; };
    eventRoute.handler = async (request) => {
      const gate = next; next = undefined;
      if (gate) { gate.reached.resolve(); await gate.release.promise; }
      return handler(request);
    };
    const page = await (await browser.newContext()).newPage(); page.setDefaultTimeout(30_000);
    const errors: string[] = [], external: string[] = [];
    const streams: { last: string | undefined; status: number }[] = [], requests: { method: string; path: string; search: string; document: boolean }[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (/Content Security|Trusted Type/i.test(message.text())) errors.push(message.text()); });
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (!request.url().startsWith(world.base) && !/^(data|blob):/.test(request.url())) external.push(request.url());
      requests.push({ method: request.method(), path: url.pathname, search: url.search, document: request.isNavigationRequest() });
    });
    page.on('response', (response) => {
      if (response.url().endsWith('/events')) streams.push({ last: response.request().headers()['last-event-id'], status: response.status() });
    });
    const nextRead = (from: number) => page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith('/log/entries') && url.searchParams.get('from') === String(from) && response.status() === 200;
    });
    const assertRead = async (read: ReturnType<typeof nextRead>, from: number) => {
      const body = await (await read).json() as { entries: { seq: number }[] };
      assert.ok(body.entries.length > 0); assert.equal(body.entries[0]!.seq, from);
    };
    const waiting = 'Results appear after voting closes and the trustees open the total.';
    const initial = blockNext(), before = runtime.log.size;
    await page.goto(`${world.base}/e/${world.electionId}/results`);
    await page.getByText(waiting, { exact: true }).waitFor(); await initial.reached.promise;
    assert.equal((await world.cast(0, { budget: ['yes'], chair: ['ann'] })).status, 201);
    const firstRead = nextRead(before); initial.release.resolve(); await assertRead(firstRead, before);
    await page.getByText('Live updates are on.', { exact: true }).waitFor();
    assert.equal(streams[0]!.last, undefined);
    console.log('ok - initial load/stream gap rereads the real signed append without a new event');

    const cursorless = blockNext(), beforeReconnect = runtime.log.size;
    world.server.sse.closeAll(); await page.getByText(/^Live updates paused\./).waitFor(); await cursorless.reached.promise;
    assert.equal((await world.cast(1, { budget: ['no'], chair: ['bob'] })).status, 201);
    const reconnectRead = nextRead(beforeReconnect); cursorless.release.resolve(); await assertRead(reconnectRead, beforeReconnect);
    await page.getByText('Live updates are on.', { exact: true }).waitFor(); assert.equal(streams[1]!.last, undefined);
    console.log('ok - reconnect before the first event ID recovers the missing signed append');

    const beforeLive = runtime.log.size, beforeLiveEvent = runtime.edb.lastEventId(), liveRead = nextRead(beforeLive);
    assert.equal((await world.cast(2, { budget: ['yes'], chair: ['cy'] })).status, 201); await assertRead(liveRead, beforeLive);
    const cursor = runtime.edb.lastEventId(), retained = blockNext(), beforeReplay = runtime.log.size;
    world.server.sse.closeAll(); await retained.reached.promise;
    assert.equal((await world.cast(3, { budget: ['no'], chair: ['ann'] })).status, 201);
    const replayRead = nextRead(beforeReplay); retained.release.resolve(); await assertRead(replayRead, beforeReplay);
    await page.getByText('Live updates are on.', { exact: true }).waitFor();
    const resumed = Number(streams[2]!.last);
    assert.ok(Number.isSafeInteger(resumed) && resumed > beforeLiveEvent && resumed <= cursor, 'resume names a real event received from the live append');
    assert.ok(runtime.edb.eventsAfter(beforeLiveEvent, 100).some((event) => event.id === resumed));
    assert.ok(world.server.sse.stats.resumed > 0);
    console.log('ok - real entry events refresh records and retained cursor resumes in a header');

    const expired = blockNext(), beforeClose = runtime.log.size;
    world.server.sse.closeAll(); await expired.reached.promise;
    assert.equal((await world.close()).status, 201); runtime.edb.pruneEvents();
    const closeRead = nextRead(beforeClose); expired.release.resolve(); await assertRead(closeRead, beforeClose);
    await page.getByText('Live updates are on.', { exact: true }).waitFor();
    assert.equal(streams[3]!.status, 410); assert.ok(streams[3]!.last !== undefined);
    assert.equal(streams[4]!.status, 200); assert.equal(streams[4]!.last, undefined);
    console.log('ok - expired real outbox returns 410; cursor is reset and the signed log reread');

    // A live status label or GET alone does not prove a DOM update. Publish a real tally while Results stays open.
    for (const trustee of [1, 2]) { assert.equal((await world.trusteeShares(trustee)).status, 201); world.tick(); }
    const draft = await world.get(`/api/v1/elections/${world.electionId}/tally/draft?decrypters=1,2`); assert.equal(draft.status, 200, draft.text);
    const coordinator = world.coord[0]!;
    assert.equal((await world.post('tally_result', coordinator, signRecord(coordinator.secretKey, coordinator.publicKey, world.params.ctx, draft.json.body))).status, 201);
    await page.getByRole('button', { name: 'Run checks', exact: true }).waitFor();
    await page.getByText('The result is not established. Export the evidence and report it.', { exact: true }).waitFor();
    assert.equal(await page.getByText(waiting, { exact: true }).count(), 0);
    assert.equal(requests.filter((request) => request.document).length, 1, 'live tally updates the open page without navigation/reload');
    assert.equal(await page.getByRole('table').count(), 0, 'ordinary server derived records still do not establish verified results');
    assert.ok(requests.every((request) => request.method === 'GET'));
    assert.ok(requests.filter((request) => request.path.endsWith('/events')).every((request) => request.search === ''));
    console.log('ok - published signed tally updates the open Results view while verification refusal stays intact');

    await page.getByRole('link', { name: 'Help and accessibility', exact: true }).click();
    await until(() => world.server.sse.stats.active === 0, 'route exit releases the real stream');
    assert.equal(runtime.inUse, 0); assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log('ok - leaving the election releases its stream; no page/CSP errors or external requests');
  } finally {
    for (const gate of held) gate.resolve();
    await browser?.close();
    if (started) await world.stop(); else rmSync(world.dir, { recursive: true, force: true });
    rmSync(dist, { recursive: true, force: true });
  }
});

test('organizer admin view shows status and pauses voting only after confirmation', { timeout: 180_000 }, async (t) => {
  try { browserTools({ required: true }); }
  catch (error) {
    if (process.env.QV_REQUIRE_BROWSER !== '1' && error instanceof Error && error.message.startsWith('Browser checks unavailable:')) {
      t.skip(error.message); return;
    }
    throw error;
  }
  const say = (key: keyof typeof EN): string => EN[key].message;
  const dist = mkdtempSync(join(tmpdir(), 'qv-admin-browser-'));
  const world = new World({ seed: 'web-admin-browser', n: 3, t: 2, voters: 3, server: { staticDir: dist } });
  const build = world.buildManifest.bind(world);
  world.buildManifest = () => { const m = build(); m.coordinator.m = 1; m.bb.log_id = expectedLogId(logOrigin(m)); return m; };
  let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined, started = false;
  try {
    browser = await launchBrowser(); await buildSite(dist); await world.start(); started = true;
    // QV-26-REQ-031: the real static server answers two different clients with the same bytes.
    for (const path of ['/', `/e/${world.electionId}`, `/e/${world.electionId}/vote`, '/new', '/verifier.html']) {
      const read = async (headers: Record<string, string>): Promise<Buffer> => {
        const response = await fetch(`${world.base}${path}`, { headers });
        assert.equal(response.status, 200, path); assert.match(response.headers.get('content-type') ?? '', /^text\/html/);
        return Buffer.from(await response.arrayBuffer());
      };
      const first = await read({ 'user-agent': 'first', 'accept-language': 'en', cookie: 'visit=1' });
      const second = await read({ 'user-agent': 'second', 'accept-language': 'ar', 'x-forwarded-for': '203.0.113.9' });
      assert.ok(first.length > 200 && first.equals(second), `${path} differs between two requests`);
    }
    await world.setupOrgAndElection(); await world.registerVoters();
    assert.equal((await world.publishManifest()).status, 201); await world.ceremony(); assert.equal((await world.open()).status, 201);
    // QV-10-REQ-017: a real election with two ballots that choose differently, so a mapping would have something to show.
    const contests = world.params.manifest.contests;
    const pick = (n: number): Record<string, string[]> => Object.fromEntries(contests.map((c) => [c.id, [c.options[n]!.id]]));
    for (const voter of [0, 1]) assert.equal((await world.cast(voter, pick(voter))).status, 201);
    const casts = (await world.fetchLog()).filter((entry) => entry.rec?.intent === 'cast');
    assert.equal(casts.length, 2);
    // Anything that would identify one ballot: its code, its signature and its ciphertext.
    const ballotMarks = casts.flatMap((entry) => {
      const code = ballotCode(world.params.ctx, entry.rec.body);
      return [bytesToHex(code), ballotCodeDisplay(code), ballotCodeDisplay(code, true), String(entry.rec.sig), String(entry.rec.body.contests[0].sel[0].a)];
    });
    assert.ok(ballotMarks.every((mark) => mark.length >= 16), 'every ballot marker is a real value');
    const voterKeys = world.voters.map((voter) => bytesToHex(voter.publicKey));
    const assertNoMapping = async (where: string): Promise<void> => {
      const view = `${await page.content()}\n${await page.locator('body').ariaSnapshot()}`;
      for (const mark of ballotMarks) assert.ok(!view.includes(mark), `${where}: a ballot is identifiable on an organizer screen`);
      for (const key of voterKeys) assert.ok(!view.includes(key), `${where}: a named voter's participation is listed`);
    };
    const passphrase = 'correct horse battery staple';
    const wrapped = await wrapSeed(world.coord[0]!.secretKey.slice(), passphrase, { ...defaultDeps(), rng: streamRng('admin-browser-key') }, FLOOR_PARAMS);
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); page.setDefaultTimeout(30_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (/Content Security|Trusted Type/i.test(message.text())) errors.push(message.text()); });
    // Signed entries carry the client's time, so the browser clock follows the fixture server's.
    await page.clock.setFixedTime(new Date(world.clock));
    await page.goto(`${world.base}/new`);
    const keys = page.locator('section').filter({ has: page.getByRole('heading', { name: say('qv.org.keyTitle'), exact: true }) });
    await keys.getByLabel(say('qv.org.keyFile'), { exact: true }).setInputFiles({ name: 'organizer.qvkey', mimeType: 'application/json', buffer: Buffer.from(serializeContainer(wrapped.container)) });
    await keys.getByLabel(say('qv.key.passphrase'), { exact: true }).fill(passphrase);
    await keys.getByRole('button', { name: say('qv.org.importKey'), exact: true }).click();
    await keys.getByRole('button', { name: say('qv.key.download'), exact: true }).waitFor();

    await page.goto(`${world.base}/e/${world.electionId}/admin`);
    await page.getByLabel(say('qv.admin.pin'), { exact: true }).fill(bytesToHex(world.mh));
    await page.getByRole('button', { name: say('qv.spoil.refresh'), exact: true }).click();
    const status = page.locator('section').filter({ has: page.getByRole('heading', { name: say('qv.org.dashboard'), exact: true }) });
    await status.getByText(say('qv.status.open'), { exact: true }).waitFor();
    assert.equal(await status.locator('[aria-current=step]').count(), 0, 'closing waits for the signed time');
    // The console reports how many ballot records exist, which is no finer than the public record.
    await status.getByText('2', { exact: true }).first().waitFor();
    // Positive control: a planted ballot code is noticed.
    await page.locator('main').evaluate((main, code) => main.setAttribute('data-probe', code), ballotMarks[1]!);
    await assert.rejects(assertNoMapping('probe'), /ballot is identifiable/);
    await page.locator('main').evaluate((main) => main.removeAttribute('data-probe'));
    await assertNoMapping('open election');

    const controls = page.locator('section').filter({ has: page.getByRole('heading', { name: say('qv.console.controls'), exact: true }) });
    await controls.getByLabel(say('qv.console.controls'), { exact: true }).selectOption('pause');
    await controls.getByLabel(say('qv.console.reason'), { exact: true }).selectOption('AVAILABILITY');
    const review = controls.getByRole('button', { name: say('qv.console.reviewControl'), exact: true });
    const dialog = page.getByRole('dialog', { name: say('qv.console.pause'), exact: true });
    const controlPass = controls.getByLabel(`${say('qv.key.passphrase')} (${say('qv.console.controls')})`, { exact: true });
    await controlPass.fill(passphrase);
    await review.focus(); await page.keyboard.press('Enter');
    await dialog.getByText(say('qv.console.pauseEffect'), { exact: true }).waitFor();
    assert.equal(await dialog.getByRole('button', { name: say('qv.key.cancel'), exact: true }).evaluate((e) => document.activeElement === e), true, 'the safe choice is focused');
    await page.keyboard.press('Escape');
    await controls.getByText(say('qv.console.notSent'), { exact: true }).waitFor();
    await dialog.waitFor({ state: 'detached' });

    await controlPass.fill(passphrase);
    await review.click();
    await dialog.getByRole('button', { name: say('qv.console.pause'), exact: true }).click();
    await status.getByText(say('qv.status.paused'), { exact: true }).waitFor();
    await assertNoMapping('paused election');

    // Heuristics for this view only; not a conformance review.
    const audit = await page.evaluate(() => {
      const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
      return {
        unnamed: [...document.querySelectorAll<HTMLInputElement>('main input, main select, main textarea')].filter((e) => !e.labels?.length).length,
        emptyButtons: [...document.querySelectorAll('main button')].filter((e) => !e.textContent?.trim()).length,
        duplicateIds: ids.length - new Set(ids).size, headings: document.querySelectorAll('h1').length,
      };
    });
    assert.deepEqual(audit, { unnamed: 0, emptyButtons: 0, duplicateIds: 0, headings: 1 });
    for (const width of [320, 768]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate((w) => document.documentElement.scrollWidth <= w, width), `${width}px overflow`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close(); if (started) await world.stop(); rmSync(dist, { recursive: true, force: true });
  }
});
