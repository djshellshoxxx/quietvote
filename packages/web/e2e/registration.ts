// Production browser + real server enrollment before manifest/DKG, QV-ADR-028.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { b64u, unb64u } from '@quietvote/board';
import { sha256, streamRng } from '@quietvote/crypto';
import { World, kp } from '../../server/test/helpers/world.ts';
import { buildSite } from '../src/build/site.ts';
import { defaultDeps, FLOOR_PARAMS, serializeContainer, wrapSeed } from '../src/key/keystore.ts';
import { browserTools, launchBrowser } from './browser.ts';

test('production browser requires restored backups or explicit local waivers before enrollment; no raw token is sent', { timeout: 180_000 }, async (t) => {
  try { browserTools({ required: true }); }
  catch (error) {
    if (process.env.QV_REQUIRE_BROWSER !== '1' && error instanceof Error && error.message.startsWith('Browser checks unavailable:')) { t.skip(error.message); return; }
    throw error;
  }
  const dist = mkdtempSync(join(tmpdir(), 'qv-registration-browser-'));
  const w = new World({ seed: 'browser-registration', n: 3, t: 2, voters: 0, server: { staticDir: dist } });
  let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined, started = false;
  try {
    browser = await launchBrowser(); await buildSite(dist); await w.start(); started = true; await w.setupOrgAndElection();
    const issued = await w.signed('POST', `/api/v1/elections/${w.electionId}/invites`, { count: 3 }, w.owner, w.idemKey());
    assert.equal(issued.status, 201); const codes: string[] = issued.json.invites.map((invite: { code: string }) => invite.code), code = codes[0]!;
    const key = kp('browser-registration', 'first-voter'), passphrase = 'correct horse battery staple';
    const wrapped = await wrapSeed(key.secretKey.slice(), passphrase, { ...defaultDeps(), rng: streamRng('registration-browser-wrap') }, FLOOR_PARAMS);
    const file = join(w.dir, 'voter.qvkey'); writeFileSync(file, serializeContainer(wrapped.container));
    const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
    page.setDefaultTimeout(30_000); await page.clock.install({ time: w.clock });
    const errors: string[] = [], external: string[] = [], registrations: Record<string, string>[] = [];
    // Messages are also announced in a hidden live region, a moment later: look only at the visible copy.
    const shown = (p: typeof page) => p.locator('#main');
    const watch = (p: typeof page): void => {
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('console', (m) => { if (/Content Security|Trusted Type/i.test(m.text())) errors.push(m.text()); });
      p.on('request', (r) => {
        if (!r.url().startsWith(w.base) && !/^(data|blob):/.test(r.url())) external.push(r.url());
        assert.ok(codes.every((raw) => !r.url().includes(raw) && !(r.postData() ?? '').includes(raw)), 'raw fragment tokens never enter an HTTP request');
        if (r.method() === 'POST' && r.url().endsWith('/registrations')) registrations.push(r.postDataJSON());
      });
    };
    const saved = (p: typeof page) => p.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open('quietvote-v1', 1); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      try {
        const tx = db.transaction(['keys', 'settings'], 'readonly');
        const keys = tx.objectStore('keys').getAll(), settings = tx.objectStore('settings').get('settings');
        await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
        return { keys: keys.result, acknowledgements: settings.result?.backupAcknowledgements ?? {} };
      } finally { db.close(); }
    });
    watch(page);
    await page.goto(`${w.base}/e/${w.electionId}#inv=${code}`);
    await page.getByLabel('Use a key file I saved before', { exact: true }).check();
    await page.getByLabel('Key file', { exact: true }).setInputFiles(file);
    await page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
    await page.getByRole('button', { name: 'Create key', exact: true }).click();
    await shown(page).getByText('Your key is registered. The organizer will add it to the voter list.', { exact: true }).waitFor();
    const rt = (await w.server.pool.get(w.electionId))!;
    assert.equal(rt.edb.voterCount(), 1); assert.equal(rt.log.size, 0);
    assert.equal(registrations.length, 1); assert.equal(registrations[0]!['invite_code'], b64u(sha256(unb64u(code)!)));
    assert.deepEqual(Object.values((await saved(page)).acknowledgements), ['restored'], 'actual file import is restoration evidence');
    await page.reload();
    await page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
    await page.getByRole('button', { name: 'Unlock key', exact: true }).click();
    await shown(page).getByText('Your key is registered. The organizer will add it to the voter list.', { exact: true }).waitFor();
    assert.equal(registrations.length, 2); assert.deepEqual(registrations[1], registrations[0]); assert.equal(rt.edb.voterCount(), 1);

    const checkedContext = await browser.newContext();
    try {
      const checked = await checkedContext.newPage(); checked.setDefaultTimeout(30_000); watch(checked); await checked.clock.install({ time: w.clock });
      await checked.goto(`${w.base}/e/${w.electionId}#inv=${codes[1]}`);
      await checked.getByRole('radio', { name: 'Create a new voting key on this device', exact: true }).check();
      await checked.getByLabel('Passphrase', { exact: true }).fill(passphrase);
      await checked.getByRole('button', { name: 'Create key', exact: true }).click();
      await shown(checked).getByText('Check a saved key file or accept the risk before enrolling.', { exact: true }).waitFor();
      assert.equal(registrations.length, 2); assert.deepEqual((await saved(checked)).acknowledgements, {});
      const downloaded = checked.waitForEvent('download'), backupPath = join(w.dir, 'checked-backup.qvkey');
      await checked.getByRole('button', { name: 'Download key file', exact: true }).click();
      await (await downloaded).saveAs(backupPath);
      assert.equal(registrations.length, 2, 'a download alone cannot enroll');
      for (const [backup, password] of [[file, passphrase], [backupPath, 'not this backup password']]) {
        await checked.getByLabel('Saved key file', { exact: true }).setInputFiles(backup!);
        await checked.getByLabel('Passphrase for this backup', { exact: true }).fill(password!);
        await checked.getByRole('button', { name: 'Check saved key file', exact: true }).click();
        await shown(checked).getByText('That file could not restore this voting key. Check the file and passphrase.', { exact: true }).waitFor();
        assert.equal(registrations.length, 2); assert.deepEqual((await saved(checked)).acknowledgements, {});
        assert.deepEqual((await saved(checked)).keys, [JSON.parse(readFileSync(backupPath, 'utf8'))], 'checking a backup never overwrites the active key');
      }
      await checked.getByLabel('Saved key file', { exact: true }).setInputFiles(backupPath);
      await checked.getByLabel('Passphrase for this backup', { exact: true }).fill(passphrase);
      await checked.getByRole('button', { name: 'Check saved key file', exact: true }).click();
      await shown(checked).getByText('Your key is registered. The organizer will add it to the voter list.', { exact: true }).waitFor();
      assert.equal(registrations.length, 3); assert.equal(rt.edb.voterCount(), 2);
      const acknowledgements = (await saved(checked)).acknowledgements;
      assert.deepEqual(Object.values(acknowledgements), ['restored']);
      const [context, publicKey] = JSON.parse(Object.keys(acknowledgements)[0]!);
      assert.ok(context.includes(w.electionId)); assert.equal(publicKey.length, 64, 'proof binds the full public key');
      assert.deepEqual(Object.keys(registrations[2]!).sort(), ['alg', 'invite_code', 'pk', 'pop']);
    } finally { await checkedContext.close(); }

    const sessionContext = await browser.newContext();
    try {
      await sessionContext.addInitScript(() => { IDBFactory.prototype.open = () => { throw new DOMException('storage refused for backup journey', 'SecurityError'); }; });
      const session = await sessionContext.newPage(); session.setDefaultTimeout(30_000); watch(session); await session.clock.install({ time: w.clock });
      await session.goto(`${w.base}/e/${w.electionId}#inv=${codes[2]}`);
      await session.getByRole('button', { name: 'Use this page only', exact: true }).click();
      await session.getByRole('radio', { name: 'Create a new voting key on this device', exact: true }).check();
      await session.getByLabel('Passphrase', { exact: true }).fill(passphrase);
      await session.getByRole('button', { name: 'Create key', exact: true }).click();
      await shown(session).getByText('Check a saved key file or accept the risk before enrolling.', { exact: true }).waitFor();
      const waiver = session.getByLabel('I understand I may lose access without a working backup.', { exact: true });
      assert.equal(await waiver.isChecked(), false);
      await session.getByRole('button', { name: 'Continue without checking a backup', exact: true }).click();
      assert.equal(registrations.length, 3, 'unchecked waiver is not consent');
      await waiver.check(); await session.getByRole('button', { name: 'Continue without checking a backup', exact: true }).click();
      await shown(session).getByText('You chose to continue without checking a backup. This note stays on this device.', { exact: true }).waitFor();
      assert.equal(registrations.length, 3, 'session storage still requires its independent Download action');
      await session.getByRole('button', { name: 'Download key file', exact: true }).click();
      await shown(session).getByText('Your key is registered. The organizer will add it to the voter list.', { exact: true }).waitFor();
      assert.equal(registrations.length, 4); assert.equal(rt.edb.voterCount(), 3); assert.equal(rt.log.size, 0);
      assert.deepEqual(Object.keys(registrations[3]!).sort(), ['alg', 'invite_code', 'pk', 'pop'], 'waiver stays client-only');
    } finally { await sessionContext.close(); }

    rt.edb.db.exec("UPDATE election SET registration_scheme='legacy-raw-v1'");
    await page.reload();
    await shown(page).getByText('This election needs an updated invitation. Contact its organizer.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Create key', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Unlock key', exact: true }).count(), 0);
    assert.equal(registrations.length, 4, 'legacy scheme is refused before credential transmission');
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
  } catch (error) {
    // Say what each page showed: a timeout alone does not tell a slow page from a wrong one.
    for (const context of browser?.contexts() ?? []) for (const open of context.pages()) {
      t.diagnostic(`page at failure: ${(await open.evaluate(() => document.body.innerText).catch((e: unknown) => String(e))).replace(/\s+/g, ' ').slice(0, 1200)}`);
    }
    throw error;
  } finally {
    await browser?.close(); if (started) await w.stop(); else rmSync(w.dir, { recursive: true, force: true });
    rmSync(dist, { recursive: true, force: true });
  }
});
