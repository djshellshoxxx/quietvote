// @verifies QV-13-REQ-008
// @verifies QV-13-REQ-067
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { argNames, parse } from '../src/i18n/icu.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? sources(`${dir}/${entry.name}`) : /\.(ts|css|html|json|webmanifest)$/.test(entry.name) ? [`${dir}/${entry.name}`] : []);

// QV-13-REQ-008: no CAPTCHA, puzzle or image-recognition challenge in the client or the server.
const CHALLENGE = /captcha|turnstile|challenges\.cloudflare|arkose|puzzle|select all (images|squares)|are you (a )?human|not a robot/i;
const challenges = (files: [string, string][]): string[] => files.filter(([, text]) => CHALLENGE.test(text)).map(([file]) => file);

test('client and server sources carry no CAPTCHA or puzzle challenge', () => {
  const files = [`${root}src`, `${root}static`, `${root}../server/src`].flatMap(sources).map((file): [string, string] => [file, readFileSync(file, 'utf8')]);
  assert.ok(files.length > 40, 'the scan saw the source tree');
  assert.deepEqual(challenges([['probe.ts', 'load("https://www.google.com/recaptcha/api.js")']]), ['probe.ts']);
  assert.deepEqual(challenges(files), []);
});

// QV-13-REQ-067: what a translator reads (message and description) must not embed an election's own text. Election
// content reaches a sentence only through a placeholder, so a description carrying a quoted or "e.g." sample of a
// question, option or candidate is a defect, as is a translation that drops or invents a placeholder.
const SAMPLE = /(contest|option|candidate|question|election title|choice)s?\b[^.]{0,20}(e\.g\.|for example|such as|:)\s*["'“‘]/i;
const placeholders = (message: string): string => [...argNames(parse(message))].sort().join();

test('translator-visible catalog text holds no election content, only arguments', async () => {
  const { EN } = await import('../src/i18n/en.ts');
  const catalog = Object.entries(EN as Record<string, { message: string; description: string }>);
  const election = JSON.parse(readFileSync(`${root}../../test-vectors/v1/elections/tiny-yesno-3v/bundle.json`, 'utf8')) as { manifest: { body?: unknown; title?: string; contests?: unknown } };
  const manifest = (election.manifest.body ?? election.manifest) as { title: string; contests: { title: string; options: { label: string }[] }[] };
  const content = [manifest.title, ...manifest.contests.map((c) => c.title)];
  assert.ok(content.every((text) => text.length > 3));
  assert.ok(SAMPLE.test('The option label, e.g. "Alice Example".'), 'the sample detector works');
  for (const [key, entry] of catalog) {
    const visible = `${entry.message}\n${entry.description}`;
    assert.ok(!SAMPLE.test(entry.description), `${key}: the description quotes election content`);
    for (const text of content) assert.ok(!visible.includes(text), `${key}: election text in a catalog entry`);
  }
  const locales = sources(`${root}src/i18n`).filter((file) => /\/(es|fr|de|pt-BR|ar)\.ts$/.test(file));
  assert.equal(locales.length, 5);
  for (const file of locales) {
    const exported = Object.values(await import(pathToFileURL(file).href) as Record<string, unknown>).find((value) => typeof value === 'object' && value !== null) as Record<string, string | { message: string }>;
    for (const [key, entry] of catalog) {
      const translated = exported[key]!;
      assert.equal(placeholders(typeof translated === 'string' ? translated : translated.message), placeholders(entry.message), `${file}: ${key} changes the arguments`);
    }
  }
});
