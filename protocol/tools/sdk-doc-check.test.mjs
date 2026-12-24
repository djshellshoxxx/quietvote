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

test('CLI with QV_PR71_ROOT set to an empty string prints a SKIP message and exits 0', () => {
  const r = spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, QV_PR71_ROOT: '' },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /SKIP: QV_PR71_ROOT not set/);
});

test('CLI without QV_PR71_ROOT defaults to the repository root (not SKIP)', () => {
  const f = fixture();
  try {
    // protocol/tools/sdk-doc-check.mjs exists in the repository root that the default resolves to.
    writeFileSync(join(f.docs, 'a.md'), 'ok `protocol/tools/sdk-doc-check.mjs:1`\n');
    const env = { ...process.env };
    delete env.QV_PR71_ROOT;
    const r = spawnSync(process.execPath, [SCRIPT, f.docs], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /citations checked: 1/);
    assert.doesNotMatch(r.stdout, /SKIP/);
  } finally {
    f.cleanup();
  }
});

test('--forbid-external makes a branch-prefixed citation broken (API)', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `b5:rust/README.md:47-48` and `main:README.md:91`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71, forbidExternal: true });
    assert.equal(r.checked, 0);
    assert.equal(r.external, 2);
    assert.equal(r.broken.length, 2);
    for (const b of r.broken) assert.match(b.reason, /external/);
  } finally {
    f.cleanup();
  }
});

test('CLI --forbid-external exits 1 on a branch-prefixed citation', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `b3:protocol/differential/run.sh:11-12`\n');
    const r = spawnSync(process.execPath, [SCRIPT, '--forbid-external', f.docs], {
      env: { ...process.env, QV_PR71_ROOT: f.pr71 },
      encoding: 'utf8',
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /broken: 1/);
    assert.match(r.stdout, /external/);
  } finally {
    f.cleanup();
  }
});

test('CLI --forbid-external exits 0 when there are no branch-prefixed citations', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'ok `packages/protocol/src/types.ts:3`\n');
    const r = spawnSync(process.execPath, [SCRIPT, '--forbid-external', f.docs], {
      env: { ...process.env, QV_PR71_ROOT: f.pr71 },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /broken: 0/);
  } finally {
    f.cleanup();
  }
});

test('without --forbid-external a branch-prefixed citation is still only counted as external (CLI)', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `b3:protocol/differential/run.sh:11-12`\n');
    const r = spawnSync(process.execPath, [SCRIPT, f.docs], {
      env: { ...process.env, QV_PR71_ROOT: f.pr71 },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /external \(branch-pinned, not checked\): 1/);
    assert.match(r.stdout, /broken: 0/);
  } finally {
    f.cleanup();
  }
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

// ---- review round 1 additions: fail-closed parsing, symlinks, absolute paths ----
import { symlinkSync } from 'node:fs';

test('en-dash ranges and #L / :L line forms are accepted', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), [
      'a `packages/protocol/src/types.ts:1–3`',
      'b `packages/protocol/src/types.ts#L2`',
      'c `packages/protocol/src/types.ts:L3`',
      'd `packages/protocol/src/types.ts#L1-L3`',
    ].join('\n') + '\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 4);
    assert.deepEqual(r.broken, []);
  } finally {
    f.cleanup();
  }
});

test('an absolute path is reported broken, not silently skipped', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `/packages/protocol/src/types.ts:1`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /absolute path/);
  } finally {
    f.cleanup();
  }
});

test('a symlink inside the PR #71 tree that points outside it is reported broken', () => {
  const f = fixture();
  try {
    const outside = join(f.root, 'outside.ts');
    writeFileSync(outside, 'o1\no2\no3\n');
    symlinkSync(outside, join(f.pr71, 'packages/protocol/src/link.ts'));
    writeFileSync(join(f.docs, 'a.md'), 'x `packages/protocol/src/link.ts:1`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /escapes PR #71 root/);
  } finally {
    f.cleanup();
  }
});

test('a symlink that stays inside the PR #71 tree is accepted', () => {
  const f = fixture();
  try {
    symlinkSync(join(f.pr71, 'packages/protocol/src/types.ts'), join(f.pr71, 'packages/protocol/src/alias.ts'));
    writeFileSync(join(f.docs, 'a.md'), 'x `packages/protocol/src/alias.ts:3`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 1);
    assert.deepEqual(r.broken, []);
  } finally {
    f.cleanup();
  }
});

test('comma lists and section-sign references are reported unparseable (fail closed)', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `packages/protocol/src/types.ts:1,3`\ny `docs/34 §9.2`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.broken.length, 2);
    for (const b of r.broken) assert.match(b.reason, /unparseable citation/);
  } finally {
    f.cleanup();
  }
});

test('a citation outside a code span is reported (fail closed)', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'see packages/protocol/src/types.ts:2 in prose\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /outside code span/);
  } finally {
    f.cleanup();
  }
});

test('branch-prefixed citations are counted as external and not checked against PR #71', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `b5:rust/crates/quietvote-types/src/lib.rs:82-110` and `main:README.md:91`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 0);
    assert.equal(r.external, 2);
    assert.deepEqual(r.broken, []);
  } finally {
    f.cleanup();
  }
});

// ---- bare line-number spans (`:N`, `:N-M`) must resolve to a full-path cite in the same row or paragraph ----

test('a bare `:N` span after a full cite in the same table row is checked against that path', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), '| x | `packages/protocol/src/types.ts:1` and `:9` |\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 2);
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /beyond end of file \(3 lines\)/);
  } finally {
    f.cleanup();
  }
});

test('a bare `:N` span with no full-path cite in its row is reported broken (fail closed)', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), '| x | `:2` |\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /bare line reference/);
  } finally {
    f.cleanup();
  }
});

test('a full cite in a previous table row does not resolve a bare span in the next row', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), '| x | `packages/protocol/src/types.ts:1` |\n| y | `:2` |\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 1);
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /bare line reference/);
  } finally {
    f.cleanup();
  }
});

test('a full cite earlier in the same prose paragraph resolves a bare span', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'See `packages/protocol/src/types.ts:1`, then `:3-3` in the same paragraph.\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 2);
    assert.deepEqual(r.broken, []);
  } finally {
    f.cleanup();
  }
});

test('a full cite before a blank line does not resolve a bare span in the next paragraph', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'See `packages/protocol/src/types.ts:1`.\n\nNext paragraph `:2`.\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /bare line reference/);
  } finally {
    f.cleanup();
  }
});

// ---- round 3: prefix detection, dash variants, split spans, extension-less targets ----

test('--forbid-external fails capitalised, qualified and hyphenated branch prefixes (API)', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'a `B5:rust/Cargo.toml:10` b `qv/b5-rust-core:rust/Cargo.toml:10` c `branch-b5:rust/Cargo.toml:10`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71, forbidExternal: true });
    assert.equal(r.checked, 0);
    assert.equal(r.external, 3);
    assert.equal(r.broken.length, 3);
    for (const b of r.broken) assert.match(b.reason, /external/);
  } finally {
    f.cleanup();
  }
});

test('without --forbid-external the same branch-prefixed probes are only counted as external', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'a `B5:rust/Cargo.toml:10` b `qv/b5-rust-core:rust/Cargo.toml:10` c `branch-b5:rust/Cargo.toml:10`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 0);
    assert.equal(r.external, 3);
    assert.deepEqual(r.broken, []);
  } finally {
    f.cleanup();
  }
});

test('CLI --forbid-external exits 1 on an upper-case branch prefix', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `B5:rust/Cargo.toml:10`\n');
    const r = spawnSync(process.execPath, [SCRIPT, '--forbid-external', f.docs], {
      env: { ...process.env, QV_PR71_ROOT: f.pr71 },
      encoding: 'utf8',
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /broken: 1/);
  } finally {
    f.cleanup();
  }
});

test('a Windows drive path is not a branch prefix (not external, not checked)', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `C:\\\\repo\\\\a.ts:1`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71, forbidExternal: true });
    assert.equal(r.external, 0);
    assert.equal(r.checked, 0);
  } finally {
    f.cleanup();
  }
});

test('em-dash and minus sign are accepted as line-range separators', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'a `packages/protocol/src/types.ts:1\u20143` b `packages/protocol/src/types.ts:1\u22123`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 2);
    assert.deepEqual(r.broken, []);
  } finally {
    f.cleanup();
  }
});

test('a cite split across two code spans is reported broken (fail closed)', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'x `packages/protocol/src/types.ts`:`2` y\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 0);
    assert.equal(r.broken.length, 1);
    assert.match(r.broken[0].reason, /split/);
  } finally {
    f.cleanup();
  }
});

test('a target with a line number but no file extension is reported broken', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'a `Makefile:1` b `docs/sdk:1`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 0);
    assert.equal(r.broken.length, 2);
    for (const b of r.broken) assert.match(b.reason, /no file extension/);
  } finally {
    f.cleanup();
  }
});

test('an unbackticked branch-prefixed path is reported only under --forbid-external', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.docs, 'a.md'), 'see b5:rust/Cargo.toml:10 in prose\n');
    const plain = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.deepEqual(plain.broken, []);
    const forbid = checkCitations({ docsDir: f.docs, pr71Root: f.pr71, forbidExternal: true });
    assert.equal(forbid.broken.length, 1);
    assert.match(forbid.broken[0].reason, /external/);
  } finally {
    f.cleanup();
  }
});

// ---- round 4: recursive subdirectory traversal ----

test('checkCitations recurses into nested subdirectories under docsDir', () => {
  const f = fixture();
  try {
    mkdirSync(join(f.docs, 'examples', 'deep'), { recursive: true });
    writeFileSync(join(f.docs, 'top.md'), 'ok `packages/protocol/src/types.ts:1`\n');
    writeFileSync(join(f.docs, 'examples', 'README.md'), 'ok `packages/protocol/src/types.ts:2`\n');
    writeFileSync(join(f.docs, 'examples', 'deep', 'note.md'), 'bad `packages/protocol/src/types.ts:99`\n');
    const r = checkCitations({ docsDir: f.docs, pr71Root: f.pr71 });
    assert.equal(r.checked, 3);
    assert.equal(r.broken.length, 1);
    assert.equal(r.broken[0].file, join(f.docs, 'examples', 'deep', 'note.md'));
    assert.match(r.broken[0].reason, /beyond end of file/);
  } finally {
    f.cleanup();
  }
});

test('CLI --forbid-external reports external citations inside nested subdirectories', () => {
  const f = fixture();
  try {
    mkdirSync(join(f.docs, 'examples'), { recursive: true });
    writeFileSync(join(f.docs, 'examples', 'README.md'), 'x `b5:rust/Cargo.toml:10`\n');
    const r = spawnSync(process.execPath, [SCRIPT, '--forbid-external', f.docs], {
      env: { ...process.env, QV_PR71_ROOT: f.pr71 },
      encoding: 'utf8',
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /examples\/README\.md:1/);
    assert.match(r.stdout, /broken: 1/);
  } finally {
    f.cleanup();
  }
});

