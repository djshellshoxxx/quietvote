// node:test suite for sdk-doc-check.mjs. Run: node --test protocol/tools/sdk-doc-check.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extractCitations, checkCitations } from './sdk-doc-check.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = resolve(HERE, 'sdk-doc-check.mjs');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'sdk-doc-check-'));
  const docs = join(root, 'docs-sdk');
  const pr71 = join(root, 'pr71');
  mkdirSync(docs, { recursive: true });
  mkdirSync(join(pr71, 'packages/protocol/src'), { recursive: true });
  // 3 lines, trailing newline.
  writeFileSync(join(pr71, 'packages/protocol/src/types.ts'), 'line one\nline two\nline three\n');
  return { root, docs, pr71, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('extractCitations finds backticked path:line citations and skips branch-prefixed ones', () => {
  const text = [
    'See `packages/protocol/src/types.ts:2` and `packages/protocol/src/types.ts:1-3`.',
    'Other branch: `b5:rust/crates/quietvote-types/src/lib.rs:85` is not checked here.',
    'Prose 10:30 and bare packages/protocol/src/types.ts:2 are not citations.',
  ].join('\n');
  const got = extractCitations(text);
  assert.deepEqual(
    got.map((c) => [c.path, c.start, c.end, c.line]),
    [
      ['packages/protocol/src/types.ts', 2, 2, 1],
      ['packages/protocol/src/types.ts', 1, 3, 1],
    ],
  );
});

test('a valid citation inside the file passes', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'ok `packages/protocol/src/types.ts:3`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 1);
    assert.deepEqual(r.broken, []);
  } finally {
    f.cleanup();
  }
});

test('a citation to a missing file is reported broken', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'bad `packages/protocol/src/nope.ts:1`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 1);
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /missing file/);
  } finally {
    f.cleanup();
  }
});

test('a line number beyond end of file is reported broken', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'bad `packages/protocol/src/types.ts:4`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /beyond end of file \(3 lines\)/);
  } finally {
    f.cleanup();
  }
});

test('line 0 and a range whose end passes EOF are reported broken', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `packages/protocol/src/types.ts:0` y `packages/protocol/src/types.ts:2-9`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 2);
    assert.equal(r.broken.length, 2);
  } finally {
    f.cleanup();
  }
});

test('a path that escapes the PR #71 root is reported broken', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `../pr71/packages/protocol/src/types.ts:1`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /escapes PR #71 root/);
  } finally {
    f.cleanup();
  }
});

test('CLI without QV_PR71_ROOT prints a SKIP message and exits 0', () => {
  const env = { ...process.env };
  delete env.QV_PR71_ROOT;
  const r = spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /SKIP: QV_PR71_ROOT not set/);
});

test('CLI with a broken citation exits 1 and lists it', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'bad `packages/protocol/src/types.ts:99`\n');
    const r = spawnSync(process.execPath, [SCRIPT, f.docs], {
      env: { ...process.env, QV_PR71_ROOT: f.pr71 },
      encoding: 'utf8',
    });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /broken: 1/);
    assert.match(r.stdout, /types\.ts:99/);
  } finally {
    f.cleanup();
  }
});
