#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-27-REQ-015
//
// DEPRECATIONS.md is generated from code annotations (QV-27 section 9): JSDoc `@deprecated`, Rust `#[deprecated`, and
// Python `@deprecated` / `DeprecationWarning`. It records where they are; it does not check notice periods or runtime warnings.
// Usage: node scripts/deprecations.mjs [--root <dir>] [--write]     Exit: 0 in step, 1 drift, 2 usage or unreadable input.
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InputError, readRegular } from './release-input.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'target', '.git', 'dist', '__pycache__', 'test', 'tests', 'vendor']);
const MARKS = [
  [/\.(?:ts|mts|mjs|js)$/, /(?:\/\/|\/\*\*?|^\s*\*)\s*.*?@deprecated\b\s*(.*)$/],
  [/\.rs$/, /^\s*#\[deprecated\b(.*)$/],
  [/\.py$/, /^\s*(?:@deprecated\b(.*)$|.*\bDeprecationWarning\b(.*)$)/],
];

export function findDeprecations(root = ROOT) {
  const found = [];
  const walk = (dir) => {
    for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (!SKIP.has(entry.name)) walk(path); continue; }
      const mark = entry.isFile() && !/^test_|\.test\./.test(entry.name) ? MARKS.find(([ext]) => ext.test(entry.name)) : undefined;
      if (!mark) continue;
      readRegular(path, { text: true, maxBytes: 8 * 1024 * 1024 }).text.split(/\r?\n/).forEach((line, i) => {
        const match = mark[1].exec(line);
        if (match) found.push({ path: relative(root, path).split(sep).join('/'), line: i + 1, note: (match[1] ?? match[2] ?? '').replace(/\*\/.*$/, '').trim() });
      });
    }
  };
  for (const dir of ['packages', 'rust', 'verifier-py']) walk(join(root, dir));
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
}

export function renderDeprecations(found) {
  const cell = (text) => text.replaceAll('|', '\\|');
  const rows = found.map(d => `| ${d.path}:${d.line} | ${cell(d.note)} |`);
  return [
    '# Deprecations', '',
    'Generated from code annotations by `node scripts/deprecations.mjs --write` (QV-27-REQ-015). Do not edit by hand.',
    'The policy is in [QV-27 section 9](docs/27-project-governance-release.md).', '',
    ...(rows.length ? ['| Location | Annotation |', '|---|---|', ...rows] : ['No deprecations are annotated in the code.']), '',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let root = ROOT, write = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--write') write = true;
    else if (args[i] === '--root' && args[i + 1]) root = resolve(args[++i]);
    else { console.error('Usage: node scripts/deprecations.mjs [--root <dir>] [--write]'); process.exit(2); }
  }
  try {
    const found = findDeprecations(root), expected = renderDeprecations(found), path = join(root, 'DEPRECATIONS.md');
    if (write) { writeFileSync(path, expected); console.log(`wrote DEPRECATIONS.md (${found.length} annotations)`); }
    else if (existsSync(path) && readRegular(path, { text: true }).text.replace(/\r\n/g, '\n') === expected) console.log(`DEPRECATIONS.md matches the code (${found.length} annotations)`);
    else { console.error('DEPRECATIONS.md is missing or differs from the code annotations; run node scripts/deprecations.mjs --write'); process.exitCode = 1; }
  } catch (error) {
    console.error(`deprecations: ${error instanceof InputError ? error.code : error.message}`);
    process.exitCode = 2;
  }
}
