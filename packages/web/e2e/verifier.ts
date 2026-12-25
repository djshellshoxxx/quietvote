// Production browser regressions for proof-gated results and the offline verifier under actual serving policies.
import assert from 'node:assert/strict';
import { closeSync, ftruncateSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { signRecord } from '@quietvote/protocol';
import { buildServer } from '../../server/src/index.ts';
import { bundleOf, castBallot, clone, closeElection, publishTally, setup } from '../../protocol/test/helpers/sim.ts';
import { buildSite, csp } from '../src/build/site.ts';
import { fixtureWitnesses, witnessedBoard } from '../test/helpers/witnessed-board.ts';
import { supplementalAuthorFixture } from '../test/helpers/supplemental-author.ts';
import { FakeBoard } from '../test/helpers/fake-board.ts';
import { launchBrowser } from './browser.ts';

const dir = mkdtempSync(join(tmpdir(), 'qv-verifier-browser-'));
const dist = join(dir, 'site'); await buildSite(dist);
const sim = await setup({ seed: 'b3-browser-results', n: 3, t: 2, voters: 4, minCounted: 3, boundLog: true, witnessQuorum: 2, witnesses: fixtureWitnesses('b3-browser-results') });
for (let i = 0; i < 4; i++) castBallot(sim, i, { budget: ['yes'], chair: ['ann'] });
closeElection(sim); publishTally(sim, [1, 2]);
const good = bundleOf(sim);
const forged = clone(good);
const tally = forged.log.find((e) => (e.entry as any).body?.type === 'tally')!;
const body = (tally.entry as any).body; body.contests[0].options[0].T++;
const coord = sim.coord[0]!; tally.entry = signRecord(coord.secretKey, coord.publicKey, sim.params!.ctx, body);
const goodFile = join(dir, 'good.json'), badFile = join(dir, 'bad.json'), bareFile = join(dir, 'content-only.json');
writeFileSync(bareFile, JSON.stringify({ ...good, allowNoLog: true }));
writeFileSync(goodFile, JSON.stringify({ ...good, board: witnessedBoard(sim, good) })); writeFileSync(badFile, JSON.stringify(forged));
// Repeated real proofs keep the ballot loop busy without generating a costly large election.
// The added envelopes are outside the close window and must still be checked before rejection.
const large = clone(good);
const envelope = good.log.find((e) => (e.entry as any).intent === 'cast')!;
for (let i = 0; i < 80; i++) large.log.push({ seq: large.log.at(-1)!.seq + 1, entry: clone(envelope.entry) });
const largeFile = join(dir, 'large.json'); writeFileSync(largeFile, JSON.stringify(large));
const supplemental = await supplementalAuthorFixture();
const supplementalFile = join(dir, 'supplemental.json'); writeFileSync(supplementalFile, supplemental.untrustedText);
let board = new FakeBoard(sim);
let extraAuthor: typeof supplemental.author | undefined;
let waitForExport: Promise<void> | undefined;
let exportRequested: (() => void) | undefined;
let waitForElection: Promise<void> | undefined;
let electionRequested: (() => void) | undefined;
let waitForCharts: Promise<void> | undefined;
let chartsRequested: (() => void) | undefined;
let streamEvents = false;
const eventClients = new Set<ServerResponse>();
const policies = [...readFileSync(join(dist, '_headers'), 'utf8').matchAll(/^  Content-Security-Policy: (.+)$/gm)].map((m) => m[1]!);
assert.equal(policies.length, 2, 'common and standalone policies emitted');
const mime: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
const site = createServer(async (rq, rs) => {
  const u = new URL(rq.url ?? '/', 'http://x');
  if (u.pathname.startsWith('/api/')) {
    if (u.pathname.endsWith('/export.json') && u.searchParams.get('board') === '1') {
      if (waitForExport) { exportRequested?.(); await waitForExport; }
      const bundle = board.bundle();
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ ...bundle, board: witnessedBoard(board.sim, bundle, extraAuthor) })); return;
    }
    if (u.pathname === `/api/v1/elections/${board.apiId}/events` && streamEvents) {
      rs.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      rs.write(': connected\n\n'); eventClients.add(rs);
      rq.on('close', () => { eventClients.delete(rs); rs.end(); }); return;
    }
    if (u.pathname === `/api/v1/elections/${board.apiId}` && waitForElection) { electionRequested?.(); await waitForElection; }
    const chunks: Buffer[] = []; for await (const c of rq) chunks.push(Buffer.from(c));
    const r = await board.fetch(u.pathname + u.search, { method: rq.method ?? 'GET', headers: rq.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks).toString() } : {}) });
    rs.writeHead(r.status, { 'Content-Type': r.headers.get('Content-Type') ?? 'application/json' }); rs.end(Buffer.from(await r.arrayBuffer())); return;
  }
  if (/^\/assets\/charts-[^/]+\.js$/.test(u.pathname) && waitForCharts) { chartsRequested?.(); await waitForCharts; }
  const file = u.pathname.startsWith('/assets/') || u.pathname === '/verifier.html' ? u.pathname : '/index.html';
  rs.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': file === '/verifier.html' ? policies : csp().header });
  rs.end(readFileSync(join(dist, file)));
});
await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
const real = buildServer({ dataDir: join(dir, 'server'), staticDir: dist, port: 0, host: '127.0.0.1', minFreeBytes: 0, logSink: () => {} });
const address = await real.start();
const browser = await launchBrowser();
const errors: string[] = [], thirdParty: string[] = [];
let checks = 0;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security|Trusted Type|inline script|inline style/i.test(m.text())) errors.push(m.text()); });
  page.on('request', (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith(address.url) && !/^(?:data:|blob:)/.test(r.url())) thirdParty.push(r.url()); });
  const offline = async (base: string) => {
    await page.goto(`${base}/verifier.html`);
    // QV-10-REQ-014: the self-test names its sample and the expected failures, and states no verdict of its own.
    await page.getByRole('button', { name: 'Run verifier self-test', exact: true }).click();
    const selfTest = page.locator('#self-test-out');
    await selfTest.getByText('Self-test passed: the known-bad sample was rejected as expected.', { exact: true }).waitFor({ timeout: 30000 });
    assert.deepEqual(await selfTest.getByRole('listitem').allTextContents(), ['Every ballot: voter on the list, signature and proofs valid: failed', 'Locked ballots add up to the published total: failed']);
    assert.equal(await selfTest.getByRole('heading').count(), 0, 'a self-test must not look like an election result');
    assert.equal(await page.locator('#out').textContent(), ''); assert.equal(await page.getByRole('status').textContent(), 'Self-test passed: the known-bad sample was rejected as expected.'); checks++;
    await page.getByLabel('Election bundle file (JSON)').setInputFiles(bareFile);
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'Incomplete: more evidence is needed', exact: true }).waitFor({ timeout: 30000 });
    assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0); checks++;
    await page.getByLabel('Election bundle file (JSON)').setInputFiles(goodFile);
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).waitFor({ timeout: 30000 });
    assert.ok(await page.getByText('not run', { exact: false }).count() > 0); checks++;
    await page.getByLabel('Election ID you were told', { exact: false }).fill('0000-0000-0000-0000-0000');
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor({ timeout: 30000 });
    assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0); checks++;
    await page.getByLabel('Election ID you were told', { exact: false }).fill('');
    await page.getByLabel('Election bundle file (JSON)').setInputFiles(badFile);
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor({ timeout: 30000 }); checks++;
  };
  await offline(origin); // all matching generated _headers policies enforced together
  await offline(address.url); // actual server StaticAssets policy, no routing interception
  // Independently supplied public pins are opt-in on both upload surfaces.
  for (const path of ['/verify', '/verifier.html']) {
    await page.goto(`${origin}${path}`);
    const input = page.getByLabel('Additional public signing keys (optional)', { exact: true });
    await page.getByLabel('Election bundle file (JSON)').setInputFiles(supplementalFile);
    assert.equal(await input.inputValue(), '');
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor({ timeout: 30000 });
    await input.fill(supplemental.key);
    assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).waitFor({ timeout: 30000 });
    await input.fill('ab'.repeat(32));
    assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor({ timeout: 30000 }); checks++;
  }
  // The real standalone page yields during cryptographic work. Cancellation and retry must remain usable.
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`${origin}/verifier.html`);
    const requests: string[] = [];
    const recordRequest = (r: import('playwright').Request): void => { requests.push(r.url()); };
    page.on('request', recordRequest);
    await page.getByLabel('Election bundle file (JSON)').setInputFiles(largeFile);
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.waitForFunction(() => document.getElementById('progress-detail')?.textContent?.startsWith('Checking ballot proofs:'));
    assert.equal(await page.getByRole('button', { name: 'Run checks' }).isDisabled(), true);
    assert.equal(await page.getByRole('progressbar').getAttribute('aria-label'), 'Verification work in current stage');
    await page.getByRole('button', { name: 'Cancel verification' }).click();
    await page.locator('#out').getByText('Verification cancelled. No report was produced.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('status').textContent(), 'Verification cancelled. No report was produced.');
    assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Run checks' }).isEnabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Run checks' }).evaluate((e) => e === document.activeElement), true);
    await page.getByLabel('Election bundle file (JSON)').setInputFiles(goodFile);
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).waitFor({ timeout: 30000 });
    await page.getByLabel('Election ID you were told', { exact: false }).fill('changed');
    assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0, 'anchor edits invalidate a previous result');
    assert.deepEqual(requests, [], 'standalone verification/cancel/retry makes no network requests');
    page.off('request', recordRequest); checks++;
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  // The SPA uses the same cooperative verifier. Cancel and navigation stop work;
  // an obsolete completion must never replace a subsequent result or page.
  await page.goto(`${origin}/verify`);
  await page.getByLabel('Election bundle file (JSON)').setInputFiles(largeFile);
  await page.getByRole('button', { name: 'Run checks' }).click();
  await page.locator('progress[data-stage="ballots"]').waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: 'Run checks' }).isDisabled(), true);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByText('Verification cancelled. No report was produced.', { exact: true }).first().waitFor();
  assert.equal(await page.getByRole('progressbar').isVisible(), false);
  assert.equal(await page.getByRole('button', { name: 'Run checks' }).isEnabled(), true);
  assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0);
  await page.getByLabel('Election bundle file (JSON)').setInputFiles(goodFile);
  await page.getByRole('button', { name: 'Run checks' }).click();
  await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).waitFor({ timeout: 30000 });
  await page.getByLabel('Election bundle file (JSON)').setInputFiles(largeFile);
  await page.getByRole('button', { name: 'Run checks' }).click();
  await page.locator('progress[data-stage="ballots"]').waitFor({ state: 'visible' });
  await page.locator('.site-nav a[href="/help"]').click();
  await page.getByRole('heading', { name: 'Help and accessibility', exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0);
  checks++;
  // Hold an old read until a replacement run has finished, then deliver success and rejection separately.
  for (const reject of [false, true]) {
    await page.goto(`${origin}/verifier.html`);
    await page.evaluate(() => {
      const original = File.prototype.text;
      File.prototype.text = function () {
        if (this.name !== 'delayed.json') return original.call(this);
        return new Promise<string>((resolve, reject) => {
          (globalThis as any).__qvReleaseRead = async (fail: boolean) => {
            if (fail) reject(new Error('delayed read rejected'));
            else resolve(await original.call(this));
          };
        });
      };
    });
    await page.getByLabel('Election bundle file (JSON)').setInputFiles({ name: 'delayed.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(good)) });
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.waitForFunction(() => typeof (globalThis as any).__qvReleaseRead === 'function');
    await page.getByLabel('Election bundle file (JSON)').setInputFiles(badFile);
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor({ timeout: 30000 });
    await page.evaluate(async (fail) => { await (globalThis as any).__qvReleaseRead(fail); await new Promise<void>((resolve) => setTimeout(resolve, 0)); }, reject);
    assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0);
    await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Run checks' }).isEnabled(), true); checks++;
  }
  // A page lifetime ending during work invalidates completion (including pages retained in browser history).
  await page.goto(`${origin}/verifier.html`);
  await page.getByLabel('Election bundle file (JSON)').setInputFiles(largeFile);
  await page.getByRole('button', { name: 'Run checks' }).click();
  await page.waitForFunction(() => document.getElementById('progress-detail')?.textContent?.startsWith('Checking ballot proofs:'));
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await page.locator('#out').getByText('Verification stopped. Run checks to start again.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('status').textContent(), 'Verification stopped. Run checks to start again.');
  assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0); checks++;
  await page.goto(`${origin}/e/${board.apiId}/results`);
  await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).waitFor({ timeout: 30000 });
  assert.ok(await page.getByRole('table').count() > 0);
  assert.ok(await page.locator('svg.qv-bar-svg').count() > 0, 'positive control: the pinned chart renders'); checks++;
  // Live result keys are used only by an explicit run; edits discard a pending board response.
  board = new FakeBoard(supplemental.sim); extraAuthor = supplemental.author;
  await page.goto(`${origin}/e/${board.apiId}/results`);
  await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor({ timeout: 30000 });
  const liveKeys = page.getByLabel('Additional public signing keys (optional)', { exact: true });
  assert.equal(await liveKeys.inputValue(), '');
  await liveKeys.fill(supplemental.key);
  assert.equal(await page.getByRole('table').count(), 0);
  await page.getByRole('button', { name: 'Run checks' }).click();
  await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).waitFor({ timeout: 30000 });
  assert.ok(await page.getByRole('table').count() > 0);
  let releaseExport!: () => void;
  waitForExport = new Promise<void>((resolve) => { releaseExport = resolve; });
  const exportPending = new Promise<void>((resolve) => { exportRequested = resolve; });
  await page.getByRole('button', { name: 'Run checks' }).click(); await exportPending;
  await liveKeys.fill('ab'.repeat(32));
  const exportDelivered = page.waitForResponse((r) => r.url().includes('/export.json?board=1'));
  releaseExport(); waitForExport = undefined; await exportDelivered; await page.waitForLoadState('networkidle');
  assert.equal(await page.getByRole('heading', { name: 'Supplied checks passed', exact: true }).count(), 0);
  assert.equal(await page.getByRole('table').count(), 0);
  await page.getByRole('button', { name: 'Run checks' }).click();
  await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor({ timeout: 30000 }); checks++;
  extraAuthor = undefined;
  const forgedSim = { ...sim, log: forged.log };
  board = new FakeBoard(forgedSim);
  await page.goto(`${origin}/e/${board.apiId}/results`);
  await page.getByText('The result is not established. Export the evidence and report it.', { exact: true }).waitFor({ timeout: 30000 });
  assert.equal(await page.getByRole('table').count(), 0, 'forged tally never renders numbers'); checks++;
  await page.goto(`${origin}/verify`);
  await page.getByLabel('Election bundle file (JSON)').setInputFiles(goodFile);
  await page.getByLabel('Election ID', { exact: false }).fill('0000-0000-0000-0000-0000');
  await page.getByRole('button', { name: 'Run checks' }).click();
  await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor({ timeout: 30000 }); checks++;
  const requested = new Promise<void>((resolve) => { electionRequested = resolve; });
  let release!: () => void; waitForElection = new Promise<void>((resolve) => { release = resolve; });
  const slow = await browser.newPage();
  await slow.goto(`${origin}/e/${board.apiId}`); await requested;
  await slow.getByRole('link', { name: 'Help and accessibility', exact: true }).click();
  await slow.getByRole('heading', { name: 'Help and accessibility', exact: true }).waitFor();
  const delivered = slow.waitForResponse((r) => r.url() === `${origin}/api/v1/elections/${board.apiId}/log/entries?from=0&limit=1000`);
  release(); waitForElection = undefined; await delivered; await slow.waitForLoadState('networkidle');
  await slow.getByRole('heading', { name: 'Help and accessibility', exact: true }).waitFor();
  assert.ok(slow.url().endsWith('/help')); await slow.close(); checks++;
  board = new FakeBoard(sim);
  const noStorage = await browser.newContext();
  await noStorage.addInitScript(() => { indexedDB.open = () => { throw new DOMException('storage blocked for regression test', 'SecurityError'); }; });
  const readOnly = await noStorage.newPage();
  await readOnly.goto(`${origin}/e/${board.apiId}/rules`);
  await readOnly.getByRole('heading', { name: 'Rules and privacy', exact: true }).waitFor({ timeout: 30000 });
  await readOnly.goto(`${origin}/e/${board.apiId}/results`);
  await readOnly.getByRole('heading', { name: 'Supplied checks passed', exact: true }).waitFor({ timeout: 30000 });
  assert.ok(await readOnly.getByRole('table').count() > 0); await noStorage.close(); checks++;
  // Keep the real lazy-module HTTP response pending while SSE triggers a verified log reread.
  streamEvents = true;
  let releaseCharts!: () => void;
  waitForCharts = new Promise<void>((resolve) => { releaseCharts = resolve; });
  const chartPending = new Promise<void>((resolve) => { chartsRequested = resolve; });
  const racing = await browser.newPage();
  await racing.goto(`${origin}/e/${board.apiId}/results`, { waitUntil: 'domcontentloaded' }); await chartPending;
  // The head preload now requests charts before verification starts. Its duplicate is added only after proof checks,
  // so this milestone proves the append races an actual pending results run instead of merely an eager download.
  const originalPins = (readFileSync(join(dist, 'index.html'), 'utf8').match(/rel="modulepreload"/g) ?? []).length;
  await racing.waitForFunction((n) => document.querySelectorAll('link[rel="modulepreload"]').length > n, originalPins, { timeout: 30000 });
  assert.ok(eventClients.size > 0, 'live stream is connected while the import gate waits');
  const appendedSeq = board.entries.length;
  board = new FakeBoard({ ...sim, log: [...sim.log, { seq: appendedSeq, entry: tally.entry }] });
  // The stream's initial refresh may already have snapshotted an empty response
  // at this cursor. Wait for the appended entry, not just that earlier URL.
  const firstRead = racing.waitForResponse(async (response) => {
    if (!response.url().includes(`/log/entries?from=${appendedSeq}&`) || response.status() !== 200) return false;
    const page = await response.json() as { entries: { seq: number }[] };
    return page.entries.some((entry) => entry.seq === appendedSeq);
  });
  for (const client of eventClients) client.write(`id: 1\nevent: entry\ndata: ${JSON.stringify({ seq: appendedSeq, type: 'notice', author: 'AA', leaf_hash: 'AA' })}\n\n`);
  await firstRead;
  // A second read from the new end proves that the first append has reached LiveElection.records.
  const freshEndRead = racing.waitForResponse((r) => r.url().includes(`/log/entries?from=${appendedSeq + 1}&`));
  for (const client of eventClients) client.write(`id: 2\nevent: phase\ndata: ${JSON.stringify({ from: 'TALLIED', to: 'TALLIED', seq: appendedSeq })}\n\n`);
  await freshEndRead;
  releaseCharts(); waitForCharts = undefined;
  await racing.getByText('The result is not established. Export the evidence and report it.', { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(await racing.getByRole('table').count(), 0, 'an append during chart import is reverified before counts render');
  await racing.close(); streamEvents = false; for (const client of eventClients) client.end(); eventClients.clear(); checks++;
  const tooLarge = join(dir, 'oversized.json'); const fd = openSync(tooLarge, 'w'); ftruncateSync(fd, 64 * 1024 * 1024 + 1); closeSync(fd);
  for (const path of ['/verify', '/verifier.html']) {
    await page.goto(`${origin}${path}`);
    await page.getByLabel('Election bundle file (JSON)').setInputFiles(tooLarge);
    await page.getByRole('button', { name: 'Run checks' }).click();
    await page.getByRole('heading', { name: 'A check failed', exact: true }).waitFor({ timeout: 30000 });
    await page.getByText('file exceeds 67108864 bytes', { exact: true }).waitFor(); checks++;
  }
  const entryHtml = readFileSync(join(dist, 'index.html'), 'utf8');
  const chunk = /rel="modulepreload" href="\/(assets\/chunk-[^"]+\.js)"/.exec(entryHtml)?.[1];
  assert.ok(chunk, 'static shared module has an integrity preload');
  const bytes = readFileSync(join(dist, chunk));
  writeFileSync(join(dist, chunk), Buffer.concat([bytes, Buffer.from(';globalThis.__qvTamper=true;')]));
  const tamperPage = await browser.newPage();
  const blocked = tamperPage.waitForEvent('console', { predicate: (m) => /integrity|valid digest/i.test(m.text()), timeout: 10000 });
  await tamperPage.goto(origin); await blocked;
  assert.equal(await tamperPage.evaluate(() => Object.hasOwn(globalThis, '__qvTamper')), false);
  await tamperPage.close(); writeFileSync(join(dist, chunk), bytes); checks++;
  // W15: serve changed lazy-module bytes under the trusted build's original HTML and SRI pin.
  const lazy = /rel="modulepreload" href="\/(assets\/charts-[^"]+\.js)" integrity="sha384-/.exec(entryHtml)?.[1];
  assert.ok(lazy, 'lazy chart has an integrity preload');
  const lazyBytes = readFileSync(join(dist, lazy));
  writeFileSync(join(dist, lazy), Buffer.concat([Buffer.from('globalThis.__qvLazyTamper=true;'), lazyBytes]));
  board = new FakeBoard(sim);
  const fresh = await browser.newContext();
  try {
    const lazyPage = await fresh.newPage();
    const pageErrors: string[] = []; lazyPage.on('pageerror', (e) => pageErrors.push(e.message));
    let fetches = 0; lazyPage.on('request', (r) => { if (r.url() === `${origin}/${lazy}`) fetches++; });
    const blocked = lazyPage.waitForEvent('console', { predicate: (m) => /integrity|valid digest/i.test(m.text()) && m.text().includes(lazy), timeout: 10000 });
    await lazyPage.goto(`${origin}/e/${board.apiId}/results`); await blocked;
    await lazyPage.getByRole('heading', { name: 'Supplied checks passed', exact: true }).waitFor({ timeout: 30000 });
    assert.ok(await lazyPage.getByRole('table').count() > 0, 'table remains available when the chart is blocked');
    assert.equal(await lazyPage.locator('svg.qv-bar-svg').count(), 0);
    assert.equal(await lazyPage.evaluate(() => Object.hasOwn(globalThis, '__qvLazyTamper')), false, 'tampered lazy code never executes');
    assert.ok(fetches > 0, 'tampered bytes were actually requested');
    assert.deepEqual(pageErrors, []);
  } finally {
    await fresh.close(); writeFileSync(join(dist, lazy), lazyBytes);
  }
  checks++;
  // The supported platform floor includes browsers that ignore modulepreload without emitting an error event.
  const older = await browser.newContext();
  try {
    await older.addInitScript(() => {
      const supports = DOMTokenList.prototype.supports;
      DOMTokenList.prototype.supports = function (token: string): boolean { return token === 'modulepreload' ? false : supports.call(this, token); };
    });
    const olderPage = await older.newPage();
    await olderPage.goto(`${origin}/e/${board.apiId}/results`);
    await olderPage.getByRole('heading', { name: 'Supplied checks passed', exact: true }).waitFor({ timeout: 30000 });
    assert.ok(await olderPage.getByRole('table').count() > 0, 'unsupported preload falls back to the table');
    assert.equal(await olderPage.locator('svg.qv-bar-svg').count(), 0);
  } finally { await older.close(); }
  checks++;
  assert.deepEqual(errors, [], 'no CSP, Trusted Types, or uncaught page errors');
  assert.deepEqual(thirdParty, []); checks++;
  console.log(`verifier browser: ${checks}/${checks} passed (generated policies, real server, proof gate, anchor, skipped checks, static and lazy SRI, unsupported preload fallback, stale navigation, blocked storage, size bounds, live append during chart import, offline cancellation/retry/stale reads)`);
} finally {
  await browser.close(); await real.stop(); await new Promise<void>((resolve) => site.close(() => resolve())); rmSync(dir, { recursive: true, force: true });
}
