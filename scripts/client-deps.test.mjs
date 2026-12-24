// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-19-REQ-002
// The served client's production dependencies are exactly the allowlist: once by `npm ls --omit=dev`, and once by what
// esbuild actually pulls into the served bundles (app, sealing worker, bootstrap and offline verifier page).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWLIST = ['@noble/curves', '@noble/hashes'];
const thirdParty = (names) => [...new Set(names.filter(n => !n.startsWith('@quietvote/')))].sort();
/** Third-party package names among bundle input paths. */
const bundled = (inputs) => thirdParty(inputs.flatMap(path => [.../node_modules\/((?:@[^/]+\/)?[^/]+)/g[Symbol.matchAll](path)].map(m => m[1])));

test('npm ls --omit=dev of the web package equals the allowlist', () => {
  const out = execFileSync('npm', ['ls', '--omit=dev', '--all', '--json', '--workspace', '@quietvote/web'], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' });
  const names = [];
  const walk = (dependencies = {}) => { for (const [name, node] of Object.entries(dependencies)) { names.push(name); walk(node.dependencies); } };
  walk(JSON.parse(out).dependencies);
  assert.deepEqual(thirdParty(names), ALLOWLIST);
});

test('the served bundles contain third-party code from the allowlist only', async () => {
  const web = join(ROOT, 'packages/web');
  const { build } = await import('esbuild');
  const { precompileI18nPlugin } = await import(pathToFileURL(join(web, 'src/build/precompile.ts')).href);
  const result = await build({
    absWorkingDir: web, entryPoints: ['src/main.ts', 'src/worker/seal-worker.ts', 'src/bootstrap.ts', 'src/verifier/page.ts'],
    bundle: true, splitting: true, format: 'esm', outdir: 'out', write: false, metafile: true, logLevel: 'silent', plugins: [precompileI18nPlugin()],
  });
  assert.deepEqual(bundled(Object.keys(result.metafile.inputs)), ALLOWLIST);
  // A planted input is reported, so an extra dependency cannot pass unnoticed.
  assert.deepEqual(bundled(['../../node_modules/left-pad/index.js', 'src/main.ts', '../../node_modules/@noble/hashes/sha2.js']), ['@noble/hashes', 'left-pad']);
});
