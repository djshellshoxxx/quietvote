// SPDX-License-Identifier: AGPL-3.0-or-later
// A gate whose "was I started directly?" test is wrong exits 0 having checked nothing. Every script that has such a test is
// started here through a linked directory, where argv[1] and import.meta.url spell the file differently.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const FOLDERS = ['scripts', 'protocol/tools', '.github/scripts'];
/** deploy/Dockerfile copies this one file into the image, so it cannot import the helper. It compares real paths itself. */
const SELF_CONTAINED = 'scripts/vendor.mjs';
const HELPER = 'scripts/lib/is-main.mjs';

// One cheap, read-only invocation per entry script: the arguments are refused, so output and a non-zero status prove it ran.
const CASES = {
  '.github/scripts': {},
  'protocol/tools': {
    'dep-graph.mjs': [[], /--root is required/],
    'normative-lint.mjs': [['--bogus'], /unknown argument/],
    'sdk-doc-check.mjs': [['--bogus'], /unknown flag/],
    'spec-graph.mjs': [['--bogus'], /spec-graph: /],
  },
  scripts: {
    'check-advisories.mjs': [['--bogus'], /Usage/],
    'check-dco.mjs': [['--bogus'], /Usage/i],
    'check-deps.mjs': [['--bogus'], /unknown argument/],
    'check-evidence-bundle.mjs': [[], /Usage/],
    'check-links.mjs': [['--bogus'], /unknown argument/],
    'check-no-chain.mjs': [['--bogus'], /Usage/],
    'check-security-txt.mjs': [['--bogus'], /Usage/i],
    'check-test-hooks.mjs': [['--bogus'], /Usage/],
    'check-waivers.mjs': [['--bogus', '--other'], /Usage/],
    'conformance/api-surface.mjs': [['--bogus'], /Usage/],
    'conformance/run.mjs': [[], /conformance/],
    'coverage-report.mjs': [['--bogus'], /./],
    'deprecations.mjs': [['--bogus'], /Usage/],
    'engineering/completion-matrix.mjs': [['--bogus'], /./],
    'lint-release-notes.mjs': [['--bogus'], /invalid_arguments/],
    'release-dossier.mjs': [['--bogus'], /invalid_arguments/],
    'reference.mjs': [['--bogus'], /Usage/],
    'sbom.mjs': [['--bogus'], /usage/],
    'secret-scan.mjs': [['--bogus'], /USAGE/],
    'trace.mjs': [['--bogus'], /./],
    'triage-verifier-report.mjs': [['--bogus'], /./],
    'typecheck-lowmem.mjs': [['--bogus'], /Usage/],
    'vendor.mjs': [['bogus'], /usage/],
  },
};

const posix = (path) => relative(ROOT, path).split(sep).join('/');
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? (entry.name === 'node_modules' || entry.name === '__pycache__' ? [] : walk(join(dir, entry.name))) : [join(dir, entry.name)]);
const sources = FOLDERS.flatMap((folder) => walk(join(ROOT, folder)))
  .filter((path) => /\.(?:[cm]?js|ts)$/.test(path) && !/\.test\.[cm]?js$/.test(path))
  .map((path) => ({ file: posix(path), text: readFileSync(path, 'utf8') }));
const listed = Object.entries(CASES).flatMap(([folder, cases]) => Object.entries(cases).map(([name, value]) => [`${folder}/${name}`, ...value]));

test('no script decides for itself whether it was started directly', () => {
  const own = /process\.argv\[1\]|import\.meta\.main|require\.main|[!=]==?\s*import\.meta\.(?:url|filename)|import\.meta\.(?:url|filename)\s*[!=]==?/;
  const found = sources.filter(({ file, text }) => file !== HELPER && file !== SELF_CONTAINED && own.test(text)).map(({ file }) => file);
  assert.deepEqual(found, [], `use isMain(import.meta.url) from ${HELPER}`);
});

test('every script with an entry test has a case below', () => {
  const entries = sources.filter(({ file, text }) => file !== HELPER && (file === SELF_CONTAINED || /\bisMain\(import\.meta\.url\)/.test(text)));
  assert.deepEqual(entries.map(({ file }) => file).sort(), listed.map(([file]) => file).sort());
});

test('every entry script runs when started through a linked directory', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-entry-'));
  const link = join(dir, 'repo');
  symlinkSync(ROOT, link, 'junction');
  // Remove the link itself first: nothing below may walk through it into the repository.
  t.after(() => { unlinkSync(link); rmSync(dir, { recursive: true, force: true }); });
  for (const [file, args, output] of listed) {
    await t.test(file, () => {
      const r = spawnSync(process.execPath, [join(link, file), ...args], { cwd: dir, encoding: 'utf8', timeout: 60_000 });
      assert.notEqual(r.status, 0, `exited 0: ${r.stdout}${r.stderr}`);
      assert.notEqual(r.status, null, String(r.error));
      assert.match(r.stdout + r.stderr, output);
      assert.doesNotMatch(r.stdout + r.stderr, /ERR_MODULE_NOT_FOUND/);
    });
  }
});

test('importing an entry script runs nothing', () => {
  const imports = listed.map(([file]) => `await import(${JSON.stringify(pathToFileURL(join(ROOT, file)).href)});`).join('\n');
  // The trailing argument stands where a script path would: it names no file, so nothing counts as started.
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', imports, '--', 'no-such-file'], { encoding: 'utf8', timeout: 120_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});
