// @verifies QV-10-REQ-005
// @verifies QV-31-REQ-004
// @verifies QV-13-REQ-023
// @verifies QV-13-REQ-031
// @verifies QV-13-REQ-032
// @verifies QV-13-REQ-035
// @verifies QV-13-REQ-069
// Browser e2e against a stub API (FakeBoard: real protocol simulation, Merkle log, signed checkpoints).
// Uses pinned Playwright and Chromium; QV_CHROMIUM overrides the binary.
// QV_REQUIRE_BROWSER=1 fails if browser tooling is unavailable. Run: npm run e2e -w @quietvote/web
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { bytesToHex, streamRng } from '@quietvote/crypto';
import { ballotCode, type CastEnvelope } from '@quietvote/protocol';
import { buildSite, csp } from '../src/build/site.ts';
import { EN } from '../src/i18n/en.ts';
import { defaultDeps, parseContainer, serializeContainer, unwrapSeed, wrapSeed, FLOOR_PARAMS } from '../src/key/keystore.ts';
import { FakeBoard, sharedSim } from '../test/helpers/fake-board.ts';
import { launchBrowser } from './browser.ts';

const dist = mkdtempSync(join(tmpdir(), 'qv-e2e-'));
await buildSite(dist);
const sim = await sharedSim();
const board = new FakeBoard(sim);
const policy = csp().header;
const MIME: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
const external: string[] = [];
let unavailableEventResponses = 0;

const server = createServer(async (rq, rs) => {
  const url = new URL(rq.url ?? '/', 'http://x');
  if (url.pathname.startsWith('/api/')) {
    const r = await board.fetch(url.pathname + url.search, { method: rq.method ?? 'GET', headers: rq.headers as Record<string, string>, body: await new Promise<string | null>((res) => { const c: Buffer[] = []; rq.on('data', (d: Buffer) => c.push(d)); rq.on('end', () => res(c.length ? Buffer.concat(c).toString() : null)); }) }).catch(() => new Response('{}', { status: 502 }));
    if (url.pathname.endsWith('/events') && r.status === 404) unavailableEventResponses++;
    rs.writeHead(r.status, { 'Content-Type': r.headers.get('Content-Type') ?? 'application/json' });
    rs.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  let file = url.pathname.startsWith('/assets/') || url.pathname === '/verifier.html' ? url.pathname : '/index.html';
  if (!existsSync(join(dist, file))) file = '/index.html';
  const body = readFileSync(join(dist, file));
  rs.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': file === '/verifier.html' ? "default-src 'none'" : policy, 'Cross-Origin-Opener-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' });
  rs.end(body);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

const PASS = 'correct horse battery staple';
const keyFile = join(dist, 'voter.qvkey');
const w = await wrapSeed(sim.voters[0]!.secretKey.slice(), PASS, { ...defaultDeps(), rng: streamRng('e2e') }, FLOOR_PARAMS);
writeFileSync(keyFile, serializeContainer(w.container));
const rivalKeyFile = join(dist, 'rival-organizer.qvkey');
const rivalKey = await wrapSeed(sim.voters[1]!.secretKey.slice(), PASS, { ...defaultDeps(), rng: streamRng('e2e-rival') }, FLOOR_PARAMS);
writeFileSync(rivalKeyFile, serializeContainer(rivalKey.container));

const browser = await launchBrowser();
let failed = 0;
// QV-31-REQ-004: every request any page of this journey makes, including the refusal and lost-response paths.
type Captured = { method: string; url: string; headers: Record<string, string>; body: string | null };
const captured: Captured[] = [];
const consoleLines: string[] = [];
const newContext = async (options?: import('playwright').BrowserContextOptions): Promise<import('playwright').BrowserContext> => {
  const context = await browser.newContext(options);
  context.on('request', (r) => captured.push({ method: r.method(), url: r.url(), headers: r.headers(), body: r.postData() }));
  context.on('console', (m) => consoleLines.push(m.text()));
  return context;
};
// Round 2 MAJOR-3 evidence: the review-screen choices are held in page memory only. After the review renders, no
// browser storage (localStorage, sessionStorage, every IndexedDB database and store) may contain the chosen labels.
const dumpStorage = async (p: import('playwright').Page) => {
  return p.evaluate(async () => {
    const readDb = (name: string): Promise<Record<string, unknown[]>> => new Promise((resolve, reject) => {
      const req = indexedDB.open(name);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const names = [...db.objectStoreNames];
        const out: Record<string, unknown[]> = {};
        if (names.length === 0) { db.close(); resolve(out); return; }
        const tx = db.transaction(names, 'readonly');
        for (const store of names) {
          const all = tx.objectStore(store).getAll();
          all.onsuccess = () => { out[store] = all.result as unknown[]; };
        }
        tx.oncomplete = () => { db.close(); resolve(out); };
        tx.onerror = () => reject(tx.error);
      };
    });
    const idb: Record<string, unknown> = {};
    for (const info of await indexedDB.databases()) if (info.name) idb[info.name] = await readDb(info.name);
    return { localStorage: { ...localStorage }, sessionStorage: { ...sessionStorage }, indexedDB: idb };
  });
};
// A label stored inside a string value (a JSON string in localStorage, say) appears escaped (\"YES\") in the dump text,
// and as a plain JSON string ("YES") when it is an object value or array element. Look for both forms.
const storedChoiceLabels = (dump: unknown): string[] => {
  const text = JSON.stringify(dump);
  return ['YES', 'P'].filter((label) => text.includes(`"${label}"`) || text.includes(`\\"${label}\\"`));
};
const assertChoicesNotStored = async (p: import('playwright').Page): Promise<void> => {
  // Positive control: the check must see a planted value, otherwise a pass proves nothing.
  await p.evaluate(() => sessionStorage.setItem('qv-e2e-probe', '"YES"'));
  const planted = storedChoiceLabels(await dumpStorage(p));
  await p.evaluate(() => sessionStorage.removeItem('qv-e2e-probe'));
  if (!planted.includes('YES')) throw new Error('storage check did not detect a planted value');
  const dump = await dumpStorage(p);
  const found = storedChoiceLabels(dump);
  if (found.length > 0) throw new Error(`chosen option ${found.join(', ')} found in browser storage`);
  console.log('    storage databases:', Object.keys(dump.indexedDB).join(', ') || '(none)', '; localStorage keys:', Object.keys(dump.localStorage).length, '; sessionStorage keys:', Object.keys(dump.sessionStorage).length);
};

// DOM secret-absence check: inspect document.documentElement.outerHTML (excluding only public .code Crockford displays
// whose random base32 groups can incidentally contain short option tokens) and every form control for ballot choice labels
// or contest controls.
const ALL_CONTEST_IDS = sim.manifest.contests.map((c) => c.id);
const ALL_OPTION_IDS = sim.manifest.contests.flatMap((c) => c.options.map((o) => o.id));
const ALL_CHOICE_LABELS = sim.manifest.contests.flatMap((c) => c.options.map((o) => o.label));
const MULTI_CHAR_CHOICE_LABELS = ALL_CHOICE_LABELS.filter((label) => label.length >= 2);
const SINGLE_CHAR_CHOICE_LABELS = ALL_CHOICE_LABELS.filter((label) => label.length === 1);
const ALL_CONTEST_TITLES = sim.manifest.contests.map((c) => c.title);

const findBallotChoicesInDom = async (p: import('playwright').Page): Promise<{ htmlHits: string[]; controlHits: string[] }> => {
  return p.evaluate(({ contestIds, optionIds, allLabels, multiCharLabels, singleCharLabels, contestTitles }) => {
    const htmlHits: string[] = [];
    const controlHits: string[] = [];

    const clone = document.documentElement.cloneNode(true) as HTMLElement;
    for (const el of clone.querySelectorAll('.code')) el.textContent = '';
    const html = clone.outerHTML;
    for (const label of multiCharLabels) {
      if (new RegExp(`(?<![A-Za-z0-9])${label}(?![A-Za-z0-9])`).test(html)) htmlHits.push(`label:${label}`);
    }
    for (const label of singleCharLabels) {
      if (html.includes(`>${label}<`)) htmlHits.push(`tag:${label}`);
    }
    for (const title of contestTitles) {
      if (title.length > 6 && html.includes(title)) htmlHits.push(`contest:${title}`);
    }
    for (const bdi of clone.querySelectorAll('bdi')) {
      const text = (bdi.textContent ?? '').trim();
      if (allLabels.includes(text)) htmlHits.push(`bdi:${text}`);
    }

    const labelSet = new Set(allLabels);
    const optionIdSet = new Set(optionIds);
    const contestIdSet = new Set(contestIds);
    for (const control of document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')) {
      if (contestIdSet.has(control.name)) controlHits.push(`name:${control.name}`);
      const val = control.value;
      const defVal = 'defaultValue' in control ? control.defaultValue : '';
      if (optionIdSet.has(val) || labelSet.has(val)) controlHits.push(`value:${val}`);
      if (optionIdSet.has(defVal) || labelSet.has(defVal)) controlHits.push(`defaultValue:${defVal}`);
      const labels = 'labels' in control && control.labels ? [...control.labels] : [];
      for (const lbl of labels) {
        const text = (lbl.textContent ?? '').trim();
        if (labelSet.has(text)) controlHits.push(`controlLabel:${text}`);
      }
      if (control instanceof HTMLSelectElement) {
        for (const opt of control.options) {
          const text = opt.text.trim();
          if (labelSet.has(text) || optionIdSet.has(opt.value)) controlHits.push(`selectOption:${text}`);
        }
      }
    }
    return { htmlHits: [...new Set(htmlHits)], controlHits: [...new Set(controlHits)] };
  }, {
    contestIds: ALL_CONTEST_IDS,
    optionIds: ALL_OPTION_IDS,
    allLabels: ALL_CHOICE_LABELS,
    multiCharLabels: MULTI_CHAR_CHOICE_LABELS,
    singleCharLabels: SINGLE_CHAR_CHOICE_LABELS,
    contestTitles: ALL_CONTEST_TITLES,
  });
};

const assertNoBallotChoicesInDom = async (p: import('playwright').Page, phase: string): Promise<void> => {
  const { htmlHits, controlHits } = await findBallotChoicesInDom(p);
  if (htmlHits.length > 0 || controlHits.length > 0) {
    throw new Error(`ballot choice leakage in DOM ${phase}: html=${JSON.stringify(htmlHits)} controls=${JSON.stringify(controlHits)}`);
  }
};

// QV-10-REQ-005: no option label of this election, chosen or not, may remain in any channel once the ballot is
// sealed. Ballot-code symbols (.code and its spoken form) are removed first: codes spell single letters such as P.
const OPTION_LABELS = sim.manifest.contests.flatMap((c) => c.options.map((o) => o.label));
const whole = (label: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u');
const selectionLeaks = async (p: import('playwright').Page): Promise<string[]> => {
  const dom = await p.evaluate(() => {
    const root = document.documentElement.cloneNode(true) as HTMLElement;
    const spoken = [...document.querySelectorAll('.code .sr-only')].map((e) => e.textContent ?? '');
    for (const e of root.querySelectorAll('.code, script, style')) e.remove();
    const out: string[] = [document.title];
    const walk = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) out.push(node.textContent ?? '');
      if (node instanceof Element) for (const a of node.attributes) out.push(a.value);
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) out.push(node.value);
      node.childNodes.forEach(walk);
    };
    walk(root);
    return { text: out.join('\n'), spoken };
  });
  let tree = await p.locator('body').ariaSnapshot();
  for (const part of dom.spoken) tree = tree.split(part.trim()).join('');
  const channels = { dom: dom.text, 'accessibility tree': tree, url: decodeURIComponent(p.url()), storage: JSON.stringify(await dumpStorage(p)).replace(/\\"/g, '"'), console: consoleLines.join('\n') };
  // Storage holds base64 where a bare letter can stand alone, so there a label counts only as a whole JSON string.
  return Object.entries(channels).flatMap(([channel, text]) => OPTION_LABELS.filter((label) => channel === 'storage' ? text.includes(`"${label}"`) : whole(label).test(text)).map((label) => `${label} in ${channel}`));
};
const assertNoSelections = async (p: import('playwright').Page, where: string): Promise<void> => {
  const found = await selectionLeaks(p);
  if (found.length) throw new Error(`${where}: option labels after sealing: ${found.join('; ')}`);
};
// Screenshot-equivalent for colour and icon: the screen's markup, without codes and digits, must not depend on the choice.
const shape = (p: import('playwright').Page): Promise<string> => p.evaluate(() => {
  const main = document.querySelector('main')!.cloneNode(true) as HTMLElement;
  for (const e of main.querySelectorAll('.code')) e.remove();
  return main.outerHTML.replace(/\d+/g, '0');
});

// QV-13-REQ-031 (2.1.4): no printable key on its own does anything.
const noSingleKeyShortcuts = async (p: import('playwright').Page, where: string): Promise<void> => {
  const state = (): Promise<string> => p.evaluate(() => `${location.href}|${document.querySelectorAll('dialog').length}|${document.querySelector('main')!.innerHTML}`);
  await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const before = await state();
  for (const key of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`-=[]\\;\',./~!@#$%^&*()_+{}|:"<>?') await p.keyboard.press(key);
  if (await state() !== before) throw new Error(`${where}: a single character key changed the page`);
};
// QV-13-REQ-032 (2.5.3 label in name, 2.5.7 no drag) and QV-13-REQ-035 (1.3.5 input purpose) for the screen as shown.
const checkControls = async (p: import('playwright').Page, where: string): Promise<void> => {
  const controls = p.locator('button:visible, a[href]:visible, summary:visible, input:visible, select:visible, textarea:visible');
  const count = await controls.count();
  if (count === 0) throw new Error(`${where}: no controls found`);
  const flat = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();
  for (const control of await controls.all()) {
    const info = await control.evaluate((e) => ({
      visible: e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement
        ? (e.labels?.[0] ? [...e.labels[0].childNodes].filter((n) => !(n instanceof HTMLSelectElement || n instanceof HTMLTextAreaElement)).map((n) => n.textContent).join(' ') : '')
        : (e as HTMLElement).innerText,
      draggable: (e as HTMLElement).draggable && !(e instanceof HTMLAnchorElement), type: (e as HTMLInputElement).type, autocomplete: e.getAttribute('autocomplete'), html: e.outerHTML.slice(0, 120),
    }));
    if (info.draggable) throw new Error(`${where}: draggable control ${info.html}`);
    if (info.type === 'password' && info.autocomplete !== 'new-password' && info.autocomplete !== 'current-password') throw new Error(`${where}: passphrase field without a purpose token ${info.html}`);
    const snapshot = await control.ariaSnapshot();
    // A disclosure summary is listed as its text rather than as a named role.
    const name = /"((?:[^"\\]|\\.)*)"/.exec(snapshot)?.[1]?.replace(/\\(.)/g, '$1') ?? (info.html.startsWith('<summary') ? snapshot : '');
    if (!flat(name)) throw new Error(`${where}: control without an accessible name ${info.html}`);
    if (!flat(name).includes(flat(info.visible))) throw new Error(`${where}: accessible name "${name}" lacks the visible label "${info.visible}"`);
  }
};

// QV-13-REQ-069: what the client writes to files is the same in every locale.
const downloads: { name: string; text: string }[] = [];
const keep = (p: import('playwright').Page): void => { p.on('download', (d) => { void d.path().then((path) => downloads.push({ name: d.suggestedFilename(), text: readFileSync(path, 'utf8') })); }); };
const step = async (name: string, f: () => Promise<void>): Promise<void> => {
  try {
    await f();
    console.log('ok  -', name);
  } catch (e) {
    failed++;
    console.log('FAIL-', name, e instanceof Error ? e.message.split('\n')[0] : e);
  }
};
try {
  // An Arabic-region device outside UTC: exported files must not change with it (QV-13-REQ-069).
  const context = await newContext({ locale: 'ar-EG', timezoneId: 'Asia/Kabul', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  keep(page);
  await page.clock.install();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => { if ((m.type() === 'error' && !/404/.test(m.text())) || /Content Security|Trusted Type/i.test(m.text())) errors.push(m.text()); });
  page.on('request', (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) external.push(r.url()); });
  const base = `${origin}/e/${board.apiId}`;
  // C-STEPPER: an ordered list named by the progress text, with exactly one item marked aria-current="step".
  const currentStep = async (n: number, timeout?: number): Promise<void> => {
    const list = page.getByRole('list', { name: `Step ${n} of 4` });
    await list.waitFor(timeout === undefined ? {} : { timeout });
    const items = list.getByRole('listitem');
    if (await items.count() !== 4) throw new Error('stepper should list 4 steps');
    if (await list.locator('[aria-current="step"]').count() !== 1 || await items.nth(n - 1).getAttribute('aria-current') !== 'step') throw new Error(`step ${n} should be the only current step`);
  };
  await step('home shows How this works', async () => {
    await page.goto(origin + '/');
    await page.getByRole('heading', { name: 'How this works' }).waitFor({ timeout: 10000 });
    await checkControls(page, 'home');
  });
  await step('first entry shows the guarantees, non-claims and visibility legend before any ballot control', async () => {
    // Overview, the invite landing page and a direct ballot link, each as a first visit on a clean device.
    for (const view of ['', '/key', '/vote']) {
      const context = await newContext();
      try {
        const p = await context.newPage();
        await p.goto(base + view);
        const panel = p.locator('.first-entry .privacy-panel');
        await panel.waitFor({ timeout: 30000 });
        for (const key of ['qv.privacy.claimed.head', 'qv.privacy.notclaimed.head', 'qv.vis.title'] as const) {
          if (!await panel.getByRole('heading', { name: EN[key].message, exact: true }).isVisible()) throw new Error(`${view}: ${key} heading is not visible`);
        }
        const lists = panel.locator('ul.privacy-list');
        if (await lists.count() !== 2) throw new Error(`${view}: expected a guarantee list and a not-protected list`);
        for (const [list, keys] of [[0, ['qv.privacy.g1', 'qv.privacy.g3', 'qv.privacy.public']],
          [1, ['qv.privacy.nc2', 'qv.privacy.nc3', 'qv.privacy.nc4', 'qv.privacy.nc5', 'qv.privacy.nc6', 'qv.privacy.nc7']]] as const) {
          for (const key of keys) if (!await lists.nth(list).getByText(EN[key].message, { exact: true }).isVisible()) throw new Error(`${view}: ${key} is not visible`);
        }
        for (const key of ['qv.vis.public', 'qv.vis.org', 'qv.vis.trustees', 'qv.vis.server'] as const) {
          if (!await panel.locator('dl.visibility dt').getByText(EN[key].message, { exact: true }).isVisible()) throw new Error(`${view}: legend entry ${key} is not visible`);
          if (!await panel.locator('dl.visibility').getByText(EN[`${key}Body`].message, { exact: true }).isVisible()) throw new Error(`${view}: legend text ${key} is not visible`);
        }
        if (await p.getByLabel('YES', { exact: true }).count() || await p.getByRole('button', { name: 'Seal my ballot' }).count()) throw new Error(`${view}: a ballot control is offered at first entry`);
      } finally { await context.close(); }
    }
  });
  await step('organizer: concurrent imports keep one key, download backup and prepare editable election settings', async () => {
    const context = await newContext();
    let p = await context.newPage();
    const rival = await context.newPage();
    const late = await context.newPage();
    try {
      // All tabs observe an empty slot. Distinct backups expose any overwrite.
      for (const [tab, file] of [[p, keyFile], [rival, rivalKeyFile], [late, rivalKeyFile]] as const) {
        await tab.goto(origin + '/new');
        await tab.getByLabel('Organizer key file', { exact: true }).setInputFiles(file);
        await tab.getByLabel('Passphrase', { exact: true }).fill(PASS);
      }
      await Promise.all([p, rival].map((tab) => tab.getByRole('button', { name: 'Import organizer key', exact: true }).click()));
      // Wait for completion, then assert the result separately: an unexpected error
      // should fail with its UI state instead of hanging on success-only text.
      const idle = (tab: typeof p) => tab.locator('section[aria-busy="false"]').waitFor({ timeout: 30000 });
      await Promise.all([p, rival].map(idle));
      const winners = await Promise.all([p, rival].map((tab) => tab.getByText('Organizer public key (hex)', { exact: true }).count()));
      if (winners[0]! + winners[1]! !== 1) throw new Error('concurrent organizer imports did not select exactly one winner');
      const loser = winners[0] ? rival : p;
      if (await loser.getByText('Your key is locked.', { exact: true }).count() !== 1) throw new Error('losing organizer import did not report the locked key');
      const winnerIndex = winners[0] ? 0 : 1;
      const expectedPk = bytesToHex(sim.voters[winnerIndex]!.publicKey);
      const expectedBackup = serializeContainer(winnerIndex === 0 ? w.container : rivalKey.container);
      if (winners[1]) p = rival;
      if (await p.locator('code').textContent() !== expectedPk) throw new Error('organizer key mismatch');
      // Force the preflight collision as well as the concurrent installation race.
      await late.getByRole('button', { name: 'Import organizer key', exact: true }).click();
      await idle(late);
      if (await late.getByText('Your key is locked.', { exact: true }).count() !== 1) throw new Error('late organizer import did not report the locked key');
      for (const tab of [p, loser, late]) {
        if (await tab.getByLabel('Passphrase', { exact: true }).inputValue() !== '') throw new Error('organizer passphrase retained');
        if (await tab.getByLabel('Organizer key file', { exact: true }).inputValue() !== '') throw new Error('organizer file selection retained');
        for (const name of ['Create key', 'Import organizer key']) {
          if (await tab.getByRole('button', { name, exact: true }).isEnabled()) throw new Error('existing organizer could be replaced');
        }
      }
      // A losing tab must read the winner, never restore its own imported key.
      for (const tab of [loser, late]) {
        await tab.getByLabel('Passphrase', { exact: true }).fill(PASS);
        await tab.getByRole('button', { name: 'Unlock key', exact: true }).click();
        await idle(tab);
        if (await tab.locator('code').textContent() !== expectedPk) throw new Error('losing tab did not unlock the installed organizer');
      }
      const download = p.waitForEvent('download');
      await p.getByRole('button', { name: 'Download key file', exact: true }).click();
      const backup = await download;
      if (backup.suggestedFilename() !== 'organizer.qvkey') throw new Error('organizer backup name mismatch');
      const backupPath = await backup.path();
      if (!backupPath) throw new Error('organizer backup download missing');
      const backupText = readFileSync(backupPath, 'utf8');
      if (backupText !== expectedBackup) throw new Error('organizer backup changed after competing imports or unlock');
      const restored = await unwrapSeed(parseContainer(backupText), PASS);
      try {
        if (bytesToHex(restored.publicKey) !== expectedPk) throw new Error('organizer backup does not authenticate the installed key');
      } finally { restored.seed.fill(0); }
      await checkControls(p, 'organizer setup');
      await p.getByLabel('Name of decision', { exact: true }).fill('Council');
      await p.getByLabel('Voting method', { exact: true }).selectOption('k-of-n');
      await p.getByLabel('Question', { exact: true }).fill('Choose the council');
      await p.getByLabel('Options (one per line)', { exact: true }).fill('A\nB\nC\nD');
      await p.getByLabel('Maximum choices (k)', { exact: true }).fill('3');
      await p.getByLabel('Most ballots one voter may cast (1 turns revoting off)', { exact: true }).fill('20');
      await p.getByLabel('Require at least this many voters (0 for none)', { exact: true }).fill('3');
      await p.getByLabel('Voting opens', { exact: true }).fill('2027-03-01T08:00');
      await p.getByLabel('Voting closes', { exact: true }).fill('2027-03-14T17:00');
      await p.getByLabel('Voter public keys', { exact: true }).fill(sim.rollHex.join('\n'));
      await p.getByLabel('Trustees', { exact: true }).fill(sim.trusteeKeys.map((key, i) => `T${i + 1},${bytesToHex(key.publicKey)}`).join('\n'));
      await p.getByRole('button', { name: 'Freeze election', exact: true }).click();
      await p.getByRole('button', { name: 'Create organization', exact: true }).waitFor();
      await p.getByRole('button', { name: 'Publish election', exact: true }).waitFor();
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const sent = p.waitForRequest('**/api/v1/orgs', { timeout: 30000 });
      await p.route('**/api/v1/orgs', async (route) => {
        await held;
        await route.fulfill({ status: 403, contentType: 'application/problem+json', body: JSON.stringify({ code: 'REGISTRATION_CLOSED' }) }).catch(() => undefined);
      });
      await p.getByLabel('Organization name', { exact: true }).fill('Council');
      const publicationPass = p.getByLabel('Passphrase', { exact: true }).last();
      await publicationPass.fill(PASS);
      try {
        await p.getByRole('button', { name: 'Create organization', exact: true }).click();
        await sent;
        if (await publicationPass.inputValue() !== '') throw new Error('enrollment retained the passphrase during its pending network request');
      } finally { release(); }
      await p.getByText('The request may have reached the server. Re-enter your passphrase and retry with the same organization details. Keep this page open.').waitFor();
    } finally { await context.close(); }
  });
  await step('overview: step indicator and Election ID check', async () => {
    await page.goto(`${base}#inv=AAAAAAAAAAAAAAAAAAAAAA`);
    await currentStep(1, 20000);
    // QV-10-REQ-002: the first entry to an election shows the panel without any action.
    await page.locator('.first-entry').getByRole('heading', { name: 'What this does not protect', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Yes, it matches' }).click();
    await page.getByText('Election ID confirmed on this device.').waitFor();
  });
  // The stub election is OPEN with its roll committed, so registration is closed (QV-09: 403 REGISTRATION_CLOSED). The
  // imported key is already on the roll: the accepted journey is importing it without an invite (QV-04 §new device).
  const importKey = async (p: typeof page, url: string): Promise<void> => {
    await p.goto(url);
    await p.getByLabel('Use a key file I saved before').check();
    await p.getByLabel('Key file', { exact: true }).setInputFiles(keyFile);
    await p.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await p.getByRole('button', { name: 'Create key' }).click();
  };
  await step('invite link after roll commit: registration refusal is shown, not hidden', async () => {
    const p = await (await newContext()).newPage();
    try {
      await importKey(p, `${base}/key#inv=AAAAAAAAAAAAAAAAAAAAAA`);
      await p.getByRole('alert').waitFor({ timeout: 30000 });
      if (await p.getByRole('group', { name: 'Confirm your key backup', exact: true }).count()) throw new Error('an authenticated key-file import was not recognized as restoration');
      if (await p.getByText('Your key is registered.').count()) throw new Error('refused registration reported as success');
    } finally {
      await p.context().close();
    }
  });
  await step('import key file and unlock', async () => {
    await page.goto(`${base}/key`);
    await page.getByLabel('Passphrase', { exact: true }).first().waitFor();
    await checkControls(page, 'voting key');
    await importKey(page, `${base}/key`);
    await currentStep(2);
    await page.getByText('You are on the voter list.').waitFor({ timeout: 30000 });
    if (await page.getByRole('group', { name: 'Confirm your key backup', exact: true }).count()) throw new Error('returning voters without an invitation were forced through enrollment');
    if (await page.getByText('Your key is registered.').count()) throw new Error('import without registration reported as a new registration');
  });
  await step('vote: choose, review, seal; buttons enabled only after the code shows', async () => {
    await page.getByRole('link', { name: 'Vote' }).first().click();
    await currentStep(3);
    await page.getByText('Your choices stay secret. Everyone can see that you voted.').waitFor();
    await page.getByLabel('YES', { exact: true }).check();
    await page.getByLabel('P', { exact: true }).check();
    await noSingleKeyShortcuts(page, 'ballot');
    await checkControls(page, 'ballot');
    // QV-13-REQ-032 (2.5.2): pressing and dragging off a button does nothing; only a completed click acts.
    const review = page.getByRole('button', { name: 'Review my choices' });
    await review.hover();
    await page.mouse.down();
    if (await page.getByRole('button', { name: 'Seal my ballot' }).count()) throw new Error('review triggered on the down event');
    await page.mouse.move(1, 1);
    await page.mouse.up();
    if (await page.getByRole('button', { name: 'Seal my ballot' }).count()) throw new Error('an abandoned press still triggered');
    // QV-13-REQ-035 (1.3.4): both orientations keep the action usable.
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      if (!await review.isVisible() || !await review.isEnabled() || await page.evaluate((w) => document.documentElement.scrollWidth > w, viewport.width)) throw new Error(`ballot unusable at ${viewport.width}x${viewport.height}`);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    // QV-10-REQ-002: one action opens the guarantee panel in place; selections and focus survive it.
    const privacy = page.getByRole('link', { name: 'Privacy and limits', exact: true });
    await privacy.click();
    const dialog = page.getByRole('dialog', { name: 'Privacy and limits' });
    await dialog.getByRole('heading', { name: 'What this does not protect', exact: true }).waitFor();
    if (!await dialog.getByRole('button', { name: 'Done', exact: true }).evaluate((el) => el === document.activeElement)) throw new Error('privacy dialog did not focus its close button');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    if (!await privacy.evaluate((el) => el === document.activeElement)) throw new Error('focus did not return to the privacy link');
    if (!await page.getByLabel('YES', { exact: true }).isChecked()) throw new Error('privacy dialog lost a selection');
    await page.setViewportSize({ width: 320, height: 640 });
    await privacy.click();
    if (await page.evaluate(() => { const d = document.querySelector('dialog')!; return d.scrollWidth > d.clientWidth + 1; })) throw new Error('privacy dialog does not reflow at 320 px');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: 'Review my choices' }).click();
    // An in-place re-render removes the clicked button; focus must land on the new content, not fall back to <body>.
    if (await page.evaluate(() => document.activeElement === document.body)) throw new Error('focus fell back to body after review render');
    const reviewDom = await findBallotChoicesInDom(page);
    if (!reviewDom.htmlHits.includes('bdi:YES') || !reviewDom.htmlHits.includes('bdi:P')) throw new Error(`DOM secret check positive control failed on review: ${JSON.stringify(reviewDom)}`);
    await assertChoicesNotStored(page);
    await page.getByRole('button', { name: 'Seal my ballot' }).click();
    await page.getByText('Double-check that this vote says what you chose').waitFor({ timeout: 30000 });
    if (await page.getByRole('button', { name: 'Send my vote' }).isDisabled()) throw new Error('send disabled after code shown');
    await assertNoBallotChoicesInDom(page, 'after seal');
    // Positive control: a label planted in an accessible name is found.
    await page.locator('main').evaluate((e) => e.setAttribute('aria-label', 'picked YES'));
    if (!(await selectionLeaks(page)).includes('YES in dom')) throw new Error('selection check did not detect a planted label');
    await page.locator('main').evaluate((e) => e.removeAttribute('aria-label'));
    await assertNoSelections(page, 'sealed');
    await checkControls(page, 'sealed');
    // QV-13-REQ-023: the code is exposed to assistive technology spelled in groups, and Copy announces success.
    const code = page.locator('main bdi.code').last();
    const shown = (await code.locator('[aria-hidden=true]').allTextContents()).join('');
    const spoken = shown.split('-').map((group) => [...group].join(' '));
    const tree = await code.locator('..').ariaSnapshot();
    if (spoken.length < 4 || !spoken.every((group) => tree.includes(group)) || tree.includes(shown)) throw new Error(`ballot code is not spelled by group in the accessibility tree: ${tree}`);
    await code.locator('..').getByRole('button', { name: 'Copy', exact: true }).click();
    await page.getByRole('status').filter({ hasText: EN['qv.shell.copied'].message }).waitFor();
    if (await page.evaluate(() => navigator.clipboard.readText()) !== shown) throw new Error('Copy did not copy the shown code');
  });
  await step('optional double-check, then seal again', async () => {
    await page.getByRole('button', { name: 'Double-check this vote' }).click();
    await page.getByText('Practice vote opened').waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: EN['qv.audit.download'].message, exact: true }).click();
    const audit = page.getByRole('table', { name: 'Do these match what you picked?', exact: true });
    await audit.getByRole('rowheader', { name: 'Adopt the budget?', exact: true }).locator('..').getByRole('cell', { name: 'YES', exact: true }).waitFor();
    await audit.getByRole('rowheader', { name: 'Board', exact: true }).locator('..').getByRole('cell', { name: 'P', exact: true }).waitFor();
    const auditDom = await findBallotChoicesInDom(page);
    if (!auditDom.htmlHits.includes('bdi:YES') || !auditDom.htmlHits.includes('bdi:P')) throw new Error(`DOM secret check positive control failed on audit: ${JSON.stringify(auditDom)}`);
    const beforeQuestion = await audit.evaluate((table) => {
      const group = [...document.querySelectorAll('fieldset')].find((field) => field.querySelector('legend')?.textContent === 'Do these match what you picked?');
      return group !== undefined && Boolean(table.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    if (!beforeQuestion) throw new Error('decoded choices must appear before the voter is asked to confirm them');
    await page.getByRole('radio', { name: 'Yes', exact: true }).check();
    await page.getByRole('button', { name: 'Seal a new ballot' }).click();
    await page.getByRole('button', { name: 'Seal my ballot' }).click();
    await page.getByRole('button', { name: 'Send my vote' }).waitFor({ timeout: 30000 });
    await assertNoBallotChoicesInDom(page, 'after audit -> seal new ballot');
  });
  let firstReceipt = '';
  await step('send: friendly confirmation and recorded in the log', async () => {
    const before = board.entries.length;
    await page.getByRole('button', { name: 'Send my vote' }).click();
    await page.getByText('Your vote was recorded. Here is your receipt.').waitFor({ timeout: 30000 });
    if (board.entries.length <= before) throw new Error('log did not grow');
    await assertNoBallotChoicesInDom(page, 'after cast');
    await assertNoSelections(page, 'receipt');
    await checkControls(page, 'receipt');
    firstReceipt = await shape(page);
    await page.getByRole('button', { name: EN['qv.receipt.save'].message, exact: true }).click();
  });
  await step('Receipt to Vote refreshes the cast chain and records a revote without SSE', async () => {
    const casts = (): CastEnvelope[] => board.entries.map((entry) => entry.record).filter((record): record is CastEnvelope => typeof record === 'object' && record !== null && 'intent' in record && record.intent === 'cast');
    const before = casts();
    const previous = before.at(-1);
    if (!previous) throw new Error('the first cast is missing from the log');
    if (unavailableEventResponses === 0) throw new Error('the unavailable SSE scenario was not exercised');
    await page.getByRole('link', { name: 'Check inclusion now', exact: true }).click();
    await page.getByRole('heading', { name: 'Check a receipt', exact: true }).waitFor();
    await page.getByRole('link', { name: 'Vote', exact: true }).first().click();
    await page.getByLabel('NO', { exact: true }).check();
    await page.getByLabel('Q', { exact: true }).check();
    await page.getByRole('button', { name: 'Review my choices' }).click();
    await page.getByRole('button', { name: 'Seal my ballot' }).click();
    await page.getByRole('button', { name: 'Send my vote' }).click();
    await page.getByText('Your vote was recorded. Here is your receipt.').waitFor({ timeout: 30000 });
    await assertNoBallotChoicesInDom(page, 'after revote cast');
    await assertNoSelections(page, 'receipt after a different choice');
    if (await shape(page) !== firstReceipt) throw new Error('the receipt screen markup depends on what was chosen');
    const after = casts();
    if (after.length !== before.length + 1) throw new Error('revote did not append exactly one cast');
    if (after.at(-1)!.body.supersedes !== bytesToHex(ballotCode(sim.params!.ctx, previous.body))) throw new Error('revote did not supersede the first recorded ballot');
  });
  await step('Clear this device Cancel preserves the stored key and it still unlocks', async () => {
    await page.getByRole('button', { name: 'Clear this device', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Clear this device', exact: true });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('link', { name: 'Your voting key', exact: true }).click();
    await page.getByRole('button', { name: 'Unlock key', exact: true }).waitFor();
    await page.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await page.getByRole('button', { name: 'Unlock key', exact: true }).click();
    await page.getByText('You are on the voter list.').waitFor({ timeout: 30000 });
    await page.getByRole('link', { name: 'Vote', exact: true }).first().click();
    await page.getByLabel('YES', { exact: true }).waitFor();
  });
  await step('idle timeout visibly locks the active ballot session', async () => {
    // Select choices before idle lock so positive control confirms active form controls exist and lock wipes them.
    await page.getByLabel('YES', { exact: true }).check();
    await page.getByLabel('P', { exact: true }).check();
    const beforeLock = await findBallotChoicesInDom(page);
    if (beforeLock.controlHits.length === 0 || beforeLock.htmlHits.length === 0) throw new Error(`DOM secret check positive control failed before lock: ${JSON.stringify(beforeLock)}`);
    // Playwright owns the browser clock. No Date/document.hidden replacement or application test hook.
    await page.clock.fastForward(10 * 60_000 + 15_001);
    await page.getByRole('main').getByText('Your key is locked.', { exact: true }).waitFor();
    if (await page.getByRole('button', { name: 'Review my choices' }).count()) throw new Error('locked ballot controls remain active');
    await assertNoBallotChoicesInDom(page, 'after idle lock');
  });
  await step('confirmed device clearing removes the key and saved receipts', async () => {
    await page.getByRole('link', { name: 'Your voting key', exact: true }).click();
    await page.getByRole('button', { name: 'Unlock key', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Clear this device', exact: true }).click();
    await page.getByRole('dialog', { name: 'Clear this device', exact: true }).getByRole('button', { name: 'Remove my key, receipts and drafts from this browser', exact: true }).click();
    await page.getByRole('button', { name: 'Create key', exact: true }).waitFor();
    if (await page.getByRole('button', { name: 'Unlock key', exact: true }).count()) throw new Error('stored key remains after confirmed clear');
    await page.getByRole('link', { name: 'Check a receipt', exact: true }).click();
    await page.getByText('No receipts are saved on this device.', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Vote', exact: true }).first().click();
    await page.getByRole('main').getByText('Your key is locked.', { exact: true }).waitFor();
  });
  await step('lost response: IndexedDB recovery survives reload with a locked key and uses only reads', async () => {
    const p = await (await newContext()).newPage();
    try {
      await importKey(p, `${base}/key`);
      await p.getByText('You are on the voter list.').waitFor({ timeout: 30000 });
      await p.getByRole('link', { name: 'Vote', exact: true }).first().click();
      await p.getByLabel('YES', { exact: true }).check();
      await p.getByRole('button', { name: 'Review my choices' }).click();
      await p.getByRole('button', { name: 'Seal my ballot' }).click();
      await p.getByRole('button', { name: 'Send my vote' }).waitFor({ timeout: 30000 });
      board.faults = ['drop-response'];
      const before = board.entries.length;
      const postCount = (): number => board.requests.filter((r) => r.method === 'POST').length;
      const posts = postCount();
      await p.getByRole('button', { name: 'Send my vote' }).click();
      await p.getByText('Your ballot was sent but the record has not confirmed it yet. Do not vote again yet. You can check again safely.').waitFor({ timeout: 30000 });
      if (postCount() !== posts + 1 || board.entries.length !== before + 1) throw new Error('ambiguous send was automatically retried');
      await p.reload();
      await p.getByRole('heading', { name: 'Waiting for confirmation', exact: true }).waitFor();
      if (await p.getByRole('button', { name: 'Review my choices' }).count()) throw new Error('unresolved send allowed a new ballot');
      await p.getByRole('button', { name: 'Check inclusion now', exact: true }).click();
      await p.getByText(/Included in the public record at entry/).waitFor();
      if (postCount() !== posts + 1) throw new Error('reload recovery sent a mutation');
      await p.getByRole('button', { name: 'Continue', exact: true }).click();
      await p.getByRole('main').getByText('Your key is locked.', { exact: true }).waitFor();
    } finally { board.faults = []; await p.context().close(); }
  });
  await step('exported files are ASCII, locale independent and use RFC 3339 UTC times', async () => {
    const names = downloads.map((d) => d.name);
    for (const expected of [/^qv-audit\.json$/, /^qv-receipt-/]) if (!names.some((n) => expected.test(n))) throw new Error(`no ${expected} download was captured: ${names.join(', ')}`);
    for (const { name, text } of downloads) {
      // The one exception is the dash that the signed checkpoint note format itself requires before a signature line.
      if (!/^[\x20-\x7e\r\n]*$/.test(text.replace(/(?<=\\n)\u2014 /g, ''))) throw new Error(`${name} is not plain ASCII: ${JSON.stringify(text.match(/.{0,80}[^\x20-\x7e\r\n].{0,40}/s)?.[0])}`);
      const visit = (value: unknown, key: string): void => {
        if (value && typeof value === 'object') { for (const [k, v] of Object.entries(value)) visit(v, k); return; }
        if (typeof value === 'string' && (/(_at|_time|^time|^opens|^closes|^voting_)/.test(key) || /\d{4}-\d\d-\d\dT/.test(value)) && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value)) throw new Error(`${name}: ${key} is not an RFC 3339 UTC time: ${value}`);
      };
      visit(JSON.parse(text), '');
    }
  });
  await step('captured traffic of the whole journey carries no diagnostics', async () => {
    // A script error and a rejected promise must not produce any request.
    const context = await newContext();
    try {
      const p = await context.newPage();
      await p.goto(base + '/vote');
      await p.locator('.first-entry').waitFor();
      await p.waitForLoadState('networkidle');
      const count = captured.length;
      await p.evaluate(() => { setTimeout(() => { throw new Error('qv-probe-error'); }); void Promise.reject(new Error('qv-probe-rejection')); });
      await p.waitForTimeout(500);
      const sent = captured.slice(count).filter((r) => !/\/events$/.test(new URL(r.url).pathname) && !/\/log\//.test(r.url));
      if (sent.length) throw new Error(`a script error caused requests: ${sent.map((r) => r.url).join(', ')}`);
    } finally { await context.close(); }
    const web = captured.filter((r) => !/^(data|blob):/.test(r.url));
    const bad = web.filter((r) => {
      const url = new URL(r.url);
      const read = r.method === 'GET' && !url.search.match(/[?&](?!from=|to=|limit=|seq=|size=|first=|second=|leaf=|leaf_hash=|tree_size=|old=|new=)/);
      const write = r.method === 'POST' && /^\/api\/v1\/(orgs|elections\/[^/]+\/(log\/entries|registrations|voters))$/.test(url.pathname);
      const headers = Object.keys(r.headers).filter((h) => !/^(accept(-language|-encoding)?|user-agent|referer|origin|content-type|content-length|cache-control|pragma|sec-.*|upgrade-insecure-requests|connection|host|priority|idempotency-key|qv-read-key|last-event-id|authorization|if-.*)$/.test(h));
      return url.origin !== origin || !(read || write) || headers.length > 0 || /qv-probe|stack|userAgent|navigator|Mozilla\/|TypeError|ReferenceError/.test(`${r.url}\n${r.body ?? ''}`);
    });
    if (bad.length) throw new Error(`unexpected traffic: ${bad.map((r) => `${r.method} ${r.url} ${Object.keys(r.headers).join(',')}`).join(' | ')}`);
    const posts = web.filter((r) => r.method === 'POST');
    if (web.length < 20 || posts.length < 3) throw new Error(`capture is implausibly small: ${web.length} requests, ${posts.length} posts`);
    console.log(`    ${web.length} requests, ${posts.length} posts`);
  });
  await step('no CSP / Trusted Types violations and no third-party requests', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
    if (external.length) throw new Error(external.join(','));
  });
} finally {
  await browser.close();
  server.close();
}
if (failed > 0) process.exit(1);
