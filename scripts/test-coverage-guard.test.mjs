// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-30-REQ-014
// No test file or browser journey may exist without something that runs it.
import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
/** e2e modules that only other e2e files import. */
const HELPERS = ['packages/web/e2e/browser.ts'];
/** Known unrun, with the reason. An entry that is run (or gone) fails, so it cannot linger. */
const PENDING = ['packages/web/e2e/organizer-http.test.ts']; // red on this base; fixed on lane/web-organizer

function invoked() {
  const run = new Set();
  const journeys = /^for journey in (.+); do$/m.exec(read('.github/scripts/run-browser-journeys.sh'));
  assert.ok(journeys, 'review changed browser journey runner layout');
  for (const name of journeys[1].split(' ')) run.add(`packages/web/e2e/${name}.ts`);
  // Explicit paths in workflows (comments excluded).
  for (const file of readdirSync(resolve(root, '.github/workflows'))) {
    const text = read('.github/workflows/' + file).replace(/^\s*#.*$/gm, '');
    for (const match of text.matchAll(/packages\/[\w-]+\/(?:e2e|test)\/[\w./-]+\.(?:ts|mjs)/g)) run.add(match[0]);
  }
  const ci = read('.github/workflows/ci.yml');
  const sharded = new Set([...ci.matchAll(/^ {12}ws: '([^']+)'$/gm)].flatMap((m) => m[1].split(' ')).map((e) => e.split(':')[0]));
  // npm scripts, root and per package; the shared launcher runs test/**/*.test.ts of a sharded workspace.
  const manifests = ['package.json', ...globSync('packages/*/package.json', { cwd: root })];
  for (const manifest of manifests.map((file) => file.replaceAll('\\', '/'))) {
    const dir = manifest.slice(0, -'package.json'.length);
    for (const script of Object.values(JSON.parse(read(manifest)).scripts ?? {})) {
      for (const match of script.matchAll(/(?:^|\s)((?:[\w-]+\/)*(?:e2e|test)\/[\w./-]+\.(?:ts|mjs))/g)) run.add(dir + match[1]);
    }
    const name = dir.split('/')[1];
    if (sharded.has(name) && JSON.parse(read(manifest)).scripts?.test?.includes('test-workspace.mjs')) {
      for (const file of globSync('test/**/*.test.ts', { cwd: resolve(root, dir) })) run.add(dir + file.replaceAll('\\', '/'));
    }
  }
  return run;
}

/** Every test file under packages/, plus every top-level e2e module (journeys). */
function required() {
  const found = [...globSync('packages/*/**/*.test.{ts,mjs}', { cwd: root, exclude: (name) => String(name).endsWith('node_modules') }),
    ...globSync('packages/*/e2e/*.{ts,mjs}', { cwd: root })];
  return [...new Set(found.map((file) => file.replaceAll('\\', '/')))].filter((file) => !file.includes('/node_modules/') && !HELPERS.includes(file)).sort();
}

test('every test file and e2e journey is run by a workflow, the journey runner or an npm script', () => {
  const run = invoked();
  assert.deepEqual(required().filter((file) => !run.has(file) && !PENDING.includes(file)), []);
});

test('helper and pending exceptions stay exact', () => {
  const run = invoked();
  for (const file of PENDING) {
    assert.ok(existsSync(resolve(root, file)), file + ': gone, remove it from PENDING');
    assert.ok(!run.has(file), file + ': now run, remove it from PENDING');
  }
  const e2e = globSync('packages/*/e2e/*.{ts,mjs}', { cwd: root }).map((file) => file.replaceAll('\\', '/'));
  for (const helper of HELPERS) {
    const name = helper.split('/').at(-1);
    assert.ok(e2e.some((file) => file !== helper && read(file).includes(`'./${name}'`)), helper + ': no e2e file imports it');
  }
});
