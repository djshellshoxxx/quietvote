// SPDX-License-Identifier: AGPL-3.0-or-later
// Tests for protocol/tools/dep-graph.mjs. Every fixture tree is created in a temp directory inside the test;
// the PR #71 read-only copy is never touched.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildGraph, evaluateRules } from './dep-graph.mjs';

const TOOL = fileURLToPath(new URL('./dep-graph.mjs', import.meta.url));
const created = [];
after(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

/** Create a fixture tree from { relativePath: content }; a value of null creates a dangling symlink. */
function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'dep-graph-test-'));
  created.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    if (body === null) symlinkSync(join(dir, 'does-not-exist'), abs);
    else writeFileSync(abs, body);
  }
  return dir;
}

function pkg(name, deps = {}) {
  return JSON.stringify({ name: `@quietvote/${name}`, version: '0.0.0', dependencies: deps });
}

function runCli(args, cwd) {
  return spawnSync(process.execPath, [TOOL, ...args], { cwd, encoding: 'utf8' });
}

const BASE = {
  'packages/a/package.json': pkg('a', { '@quietvote/b': '*' }),
  'packages/a/src/index.ts': "import { x } from '@quietvote/b';\nexport const a = x;\n",
  'packages/b/package.json': pkg('b'),
  'packages/b/src/index.ts': 'export const x = 1;\n',
};

test('declared package.json edge is reported with its section and line', () => {
  const dir = tree(BASE);
  const g = buildGraph(dir);
  const edge = g.declaredEdges.find((e) => e.from === 'a' && e.to === 'b');
  assert.ok(edge, 'declared edge a -> b present');
  assert.equal(edge.section, 'dependencies');
  assert.equal(edge.file, 'packages/a/package.json');
  assert.ok(edge.line > 0);
});

test('undeclared static import is listed with file:line example', () => {
  const dir = tree({
    ...BASE,
    'packages/c/package.json': pkg('c'),
    'packages/c/src/index.ts': 'export const c = 2;\n',
    'packages/a/src/extra.ts': "import { c } from '@quietvote/c';\nexport const e = c;\n",
  });
  const g = buildGraph(dir);
  const und = g.undeclaredEdges.find((e) => e.from === 'a' && e.to === 'c');
  assert.ok(und, 'undeclared edge a -> c present');
  assert.equal(und.example, 'packages/a/src/extra.ts:1');
  assert.equal(g.declaredEdges.some((e) => e.from === 'a' && e.to === 'c'), false);
});

test('relative import that crosses into another package is an edge to that package', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/rel.ts': "import { x } from '../../b/src/index.ts';\nexport const r = x;\n",
  });
  const g = buildGraph(dir);
  const hit = g.imports.find((i) => i.file === 'packages/a/src/rel.ts');
  assert.ok(hit, 'relative import recorded');
  assert.equal(hit.from, 'a');
  assert.equal(hit.to, 'b');
  assert.equal(hit.relative, true);
  assert.equal(hit.line, 1);
  assert.equal(g.undeclaredEdges.length, 0, 'a declares b, so the relative edge is declared');
});

test('dynamic import with literal specifier is an edge; non-literal is reported unresolved', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/dyn.ts': "export const m = () => import('@quietvote/b');\n",
    'packages/a/src/nonlit.ts': 'export const n = (p: string) => import(p);\n',
  });
  const g = buildGraph(dir);
  const dyn = g.imports.find((i) => i.file === 'packages/a/src/dyn.ts');
  assert.equal(dyn.kind, 'dynamic');
  assert.equal(dyn.to, 'b');
  assert.deepEqual(
    g.dynamicUnresolved.map((d) => d.file + ':' + d.line),
    ['packages/a/src/nonlit.ts:1'],
  );
});

test('type-only import is recorded with kind type and still counts as an edge', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/types.ts': "import type { X } from '@quietvote/b';\nexport type Y = X;\n",
  });
  const g = buildGraph(dir);
  const hit = g.imports.find((i) => i.file === 'packages/a/src/types.ts');
  assert.equal(hit.kind, 'type');
  assert.equal(hit.to, 'b');
  const edge = g.actualEdges.find((e) => e.from === 'a' && e.to === 'b');
  assert.ok(edge.kinds.includes('type'));
});

test('unreadable source file and unparsable package.json are reported and do not stop the scan', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/broken.ts': null,
    'packages/z/package.json': '{ not json',
    'packages/z/src/index.ts': 'export {};\n',
  });
  const g = buildGraph(dir);
  const paths = g.unreadable.map((u) => u.path);
  assert.ok(paths.includes('packages/a/src/broken.ts'), 'dangling symlink reported');
  assert.ok(paths.includes('packages/z/package.json'), 'bad manifest reported');
  assert.ok(g.actualEdges.some((e) => e.from === 'a' && e.to === 'b'), 'other files still scanned');
});

test('imports inside comments and string literals are not edges', () => {
  const dir = tree({
    ...BASE,
    'packages/c/package.json': pkg('c'),
    'packages/c/src/index.ts': 'export {};\n',
    'packages/a/src/comment.ts':
      "// import q from '@quietvote/c'\n/* import(\"@quietvote/c\") */\nconst s = \"import r from '@quietvote/c'\";\nexport { s };\n",
  });
  const g = buildGraph(dir);
  assert.equal(g.imports.filter((i) => i.file === 'packages/a/src/comment.ts').length, 0);
});

test('two runs over the same tree give equal output, independent of cwd, with no absolute paths', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/dyn.ts': "export const m = () => import('@quietvote/b');\n",
  });
  const first = JSON.stringify(buildGraph(dir));
  const second = JSON.stringify(buildGraph(dir));
  assert.equal(first, second);
  const fromTmp = runCli(['--root', dir], tmpdir());
  const fromDir = runCli(['--root', dir], dir);
  assert.equal(fromTmp.status, 0);
  assert.equal(fromTmp.stdout, fromDir.stdout);
  assert.equal(fromTmp.stdout.includes(dir), false, 'no absolute root in output');
});

test('rule violated: CLI exits 1 and reports the violation', () => {
  const dir = tree(BASE);
  const rules = join(dir, 'rules.json');
  writeFileSync(
    rules,
    JSON.stringify({
      schema: 'quietvote.dep-rules/1',
      rules: [{ id: 'T-1', type: 'forbid-edge', text: 'a must not depend on b', from: ['a'], to: ['b'] }],
    }),
  );
  const res = runCli(['--root', dir, '--rules', rules], tmpdir());
  assert.equal(res.status, 1);
  const out = JSON.parse(res.stdout);
  assert.ok(out.violationCount > 0);
  assert.equal(out.ruleResults[0].status, 'CURRENTLY-VIOLATED');
});

test('no rule violated: CLI exits 0', () => {
  const dir = tree(BASE);
  const rules = join(dir, 'rules.json');
  writeFileSync(
    rules,
    JSON.stringify({
      schema: 'quietvote.dep-rules/1',
      rules: [{ id: 'T-2', type: 'forbid-edge', text: 'b must not depend on a', from: ['b'], to: ['a'] }],
    }),
  );
  const res = runCli(['--root', dir, '--rules', rules], tmpdir());
  assert.equal(res.status, 0);
  assert.equal(JSON.parse(res.stdout).violationCount, 0);
});

test('forbid-import rule catches node built-in specifiers in a listed package', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/fs.ts': "import { readFileSync } from 'node:fs';\nexport const f = readFileSync;\n",
  });
  const g = buildGraph(dir);
  const hit = g.imports.find((i) => i.file === 'packages/a/src/fs.ts');
  assert.equal(hit.builtin, true);
  assert.equal(hit.to, null);
  const { violations } = evaluateRules(g, {
    schema: 'quietvote.dep-rules/1',
    rules: [{ id: 'T-3', type: 'forbid-import', text: 'a: no node:', from: ['a'], specifiers: ['node:'] }],
  });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].file, 'packages/a/src/fs.ts');
});

test('forbid-import honours excludePathPrefixes (build tooling exception)', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/build/tool.ts': "import { readFileSync } from 'node:fs';\nexport const t = readFileSync;\n",
    'packages/a/src/app.ts': "import { readFileSync } from 'node:fs';\nexport const f = readFileSync;\n",
  });
  const g = buildGraph(dir);
  const { violations } = evaluateRules(g, {
    schema: 'quietvote.dep-rules/1',
    rules: [{
      id: 'T-4', type: 'forbid-import', text: 'a: no node: outside build', from: ['a'],
      specifiers: ['node:'], excludePathPrefixes: ['packages/a/src/build/'],
    }],
  });
  assert.deepEqual(violations.map((v) => v.file), ['packages/a/src/app.ts']);
});

// ---- Review round (B9 review, items 1-12) ------------------------------------------------------------------------------

import { symlinkSync as symlinkAbs } from 'node:fs';

test('item 1: symlinked source file is skipped -> run incomplete, CLI exits 2 even with no violation', () => {
  const dir = tree({
    ...BASE,
    'secret/real.ts': "import { DatabaseSync } from 'node:sqlite';\nexport const d = DatabaseSync;\n",
  });
  symlinkAbs(join(dir, 'secret/real.ts'), join(dir, 'packages/a/src/link.ts'));
  const g = buildGraph(dir);
  assert.equal(g.status, 'incomplete');
  assert.ok(g.unreadable.some((u) => u.path === 'packages/a/src/link.ts'));
  const rules = join(dir, 'rules.json');
  writeFileSync(rules, JSON.stringify({
    schema: 'quietvote.dep-rules/1',
    rules: [{ id: 'I-1', type: 'forbid-edge', from: ['b'], to: ['a'] }],
  }));
  const res = runCli(['--root', dir, '--rules', rules], tmpdir());
  assert.equal(res.status, 2);
  assert.equal(JSON.parse(res.stdout).status, 'incomplete');
});

test('item 2: symlinked package directory under packages/ is reported and exits 2', () => {
  const dir = tree(BASE);
  symlinkAbs(join(dir, 'packages/a'), join(dir, 'packages/evil'));
  const g = buildGraph(dir);
  assert.equal(g.status, 'incomplete');
  assert.ok(g.unreadable.some((u) => u.path === 'packages/evil' && u.reason === 'SYMLINK-SKIPPED'));
  assert.equal(runCli(['--root', dir], tmpdir()).status, 2);
});

test('item 3: no-space import/export syntax is recognised', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/nospace.ts': [
      "import{x}from'@quietvote/b';",
      "import type{X}from'@quietvote/b';",
      "export*from'@quietvote/b';",
      "export{x}from'@quietvote/b';",
      '',
    ].join('\n'),
  });
  const kinds = buildGraph(dir).imports.filter((i) => i.file === 'packages/a/src/nospace.ts').map((i) => i.kind).sort();
  assert.deepEqual(kinds, ['reexport', 'reexport', 'static', 'type']);
});

test('item 3b: identifiers starting with import/export are not import statements', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/names.ts': "const importFoo = 1;\nconst exportedFrom = 'x';\nexport const z = importFoo;\n",
  });
  assert.equal(buildGraph(dir).imports.filter((i) => i.file === 'packages/a/src/names.ts').length, 0);
});

test('item 4: relative import of a package root is an edge; escaping packages/ makes the run incomplete', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/root.ts': "import { x } from '../../b';\nexport const r = x;\n",
  });
  const g = buildGraph(dir);
  const hit = g.imports.find((i) => i.file === 'packages/a/src/root.ts');
  assert.equal(hit.to, 'b');
  assert.equal(hit.relative, true);
  assert.equal(g.outsideWorkspace.length, 0);

  const esc = tree({
    ...BASE,
    'packages/a/src/esc.ts': "import x from '../../../../outside/thing.ts';\nexport const e = x;\n",
  });
  const ge = buildGraph(esc);
  assert.equal(ge.outsideWorkspace.length, 1);
  assert.equal(ge.status, 'incomplete');
});

test('item 5: bare built-in specifier is canonicalised to node: and matched by node: rules', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/bare.ts': "import { readFileSync } from 'fs';\nexport const f = readFileSync;\n",
  });
  const g = buildGraph(dir);
  const hit = g.imports.find((i) => i.file === 'packages/a/src/bare.ts');
  assert.equal(hit.canonical, 'node:fs');
  const { violations } = evaluateRules(g, {
    schema: 'quietvote.dep-rules/1',
    rules: [{ id: 'T-5', type: 'forbid-import', from: ['a'], specifiers: ['node:'] }],
  });
  assert.equal(violations.length, 1);
});

test('item 6: builtin-allowlist flags every package not listed, including new packages', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/sql.ts': "import { DatabaseSync } from 'node:sqlite';\nexport const d = DatabaseSync;\n",
    'packages/b/src/sql.ts': "import { DatabaseSync } from 'node:sqlite';\nexport const e = DatabaseSync;\n",
    'packages/n/package.json': pkg('n'),
    'packages/n/src/index.ts': "import { DatabaseSync } from 'node:sqlite';\nexport const n = DatabaseSync;\n",
  });
  const { violations } = evaluateRules(buildGraph(dir), {
    schema: 'quietvote.dep-rules/1',
    rules: [{ id: 'AL-1', type: 'builtin-allowlist', specifiers: ['node:sqlite'], allowed: [{ from: 'b', reason: 'test' }] }],
  });
  assert.deepEqual(violations.map((v) => v.file).sort(), ['packages/a/src/sql.ts', 'packages/n/src/index.ts']);
});

test('item 6b: layer rule flags builtin sites from unlisted packages and packages with no edges', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/fs.ts': "import { readFileSync } from 'node:fs';\nexport const f = readFileSync;\n",
    'packages/c/package.json': pkg('c'),
  });
  const { violations } = evaluateRules(buildGraph(dir), {
    schema: 'quietvote.dep-rules/1',
    rules: [{ id: 'L-6', type: 'layer', order: [['b']], exceptions: [] }],
  });
  const reasons = violations.map((v) => `${v.from}|${v.file}|${v.reason}`).sort();
  assert.ok(reasons.includes('a|packages/a/src/fs.ts|package not in layer order'), reasons.join('\n'));
  assert.ok(reasons.includes('c|packages/c/package.json|package not in layer order'), reasons.join('\n'));
});

test('item 7: unterminated template literal (stray backtick) makes the run incomplete and exits 2', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/jsx.tsx': "const a = 1 `stray\nimport x from '@quietvote/b';\nexport const j = a;\n",
  });
  const g = buildGraph(dir);
  assert.equal(g.status, 'incomplete');
  assert.ok(g.parseWarnings.some((w) => w.file === 'packages/a/src/jsx.tsx' && w.reason === 'UNTERMINATED-TEMPLATE'));
  assert.equal(runCli(['--root', dir], tmpdir()).status, 2);
});

test('item 8: deeply nested template expressions are a per-file PARSE-ERROR, never an uncaught crash or exit 1', () => {
  const depth = 20000;
  const dir = tree({
    ...BASE,
    'packages/a/src/deep.ts': `export const d = ${'`${'.repeat(depth)}0${'}`'.repeat(depth)};\n`,
  });
  const g = buildGraph(dir);
  assert.equal(g.status, 'incomplete');
  assert.ok(g.parseErrors.some((e) => e.file === 'packages/a/src/deep.ts' && e.reason === 'PARSE-ERROR'));
  const res = runCli(['--root', dir], tmpdir());
  assert.equal(res.status, 2);
});

test('item 9: perf guard - many import tokens without from stay linear', () => {
  const src = 'import '.repeat(20000) + '\n';
  const t0 = performance.now();
  const dir = tree({ ...BASE, 'packages/a/src/many.ts': src });
  buildGraph(dir);
  const ms = performance.now() - t0;
  assert.ok(ms < 2000, `took ${ms.toFixed(0)} ms`);
});

test('item 10: bin/ and scripts/ are scanned as their own area; test/ is not', () => {
  const dir = tree({
    ...BASE,
    'packages/c/package.json': pkg('c'),
    'packages/c/src/index.ts': 'export {};\n',
    'packages/a/bin/tool.ts': "import { c } from '@quietvote/c';\nexport const t = c;\n",
    'packages/a/scripts/s.mjs': "import { readFileSync } from 'node:fs';\nexport const s = readFileSync;\n",
    'packages/a/test/t.ts': "import { c } from '@quietvote/c';\nexport const q = c;\n",
  });
  const g = buildGraph(dir);
  const bin = g.imports.find((i) => i.file === 'packages/a/bin/tool.ts');
  assert.equal(bin.area, 'bin');
  assert.equal(g.imports.find((i) => i.file === 'packages/a/scripts/s.mjs').area, 'scripts');
  assert.equal(g.imports.filter((i) => i.file.startsWith('packages/a/test/')).length, 0);
  assert.ok(g.undeclaredEdges.some((e) => e.from === 'a' && e.to === 'c'));
});

test('excludePathPrefixes: an exact file entry does not exempt a sibling with another extension', () => {
  const dir = tree({
    ...BASE,
    'packages/a/src/extract.ts': "import { readFileSync } from 'node:fs';\nexport const f = readFileSync;\n",
    'packages/a/src/extract.tsx': "import { readFileSync } from 'node:fs';\nexport const g = readFileSync;\n",
  });
  const { violations } = evaluateRules(buildGraph(dir), {
    schema: 'quietvote.dep-rules/1',
    rules: [{ id: 'X-1', type: 'forbid-import', from: ['a'], specifiers: ['node:'], excludePathPrefixes: ['packages/a/src/extract.ts'] }],
  });
  assert.deepEqual(violations.map((v) => v.file), ['packages/a/src/extract.tsx']);
});

test('item 9b: a long multi-line named import list is still an edge (clause bound must not drop it)', () => {
  const names = Array.from({ length: 700 }, (_, k) => `name${k}`).join(', ');
  const dir = tree({
    ...BASE,
    'packages/a/src/long.ts': `import {\n  ${names},\n} from '@quietvote/b';\nexport const l = name0;\n`,
  });
  const hit = buildGraph(dir).imports.find((i) => i.file === 'packages/a/src/long.ts');
  assert.ok(hit, 'long import clause recognised');
  assert.equal(hit.to, 'b');
});
