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
