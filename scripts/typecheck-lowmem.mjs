#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Same check as `npm run typecheck`, one workspace program at a time, for machines that kill the single program.
// Measured on Linux, node 22.22, TypeScript 5.9.3, 819 files: single program 681 MB peak RSS, about 10 s, and
// V8 heap exhaustion at --max-old-space-size=384 (passes at 512). Largest single workspace program (web): 433 MB.
// Shared sources are checked more than once, so this is slower; CI keeps the single program.
// The run fails unless the union of the per-workspace file lists equals the root program's file list.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isMain } from './lib/is-main.mjs';

const root = resolve(import.meta.dirname, '..');

/** One include list per workspace directory; together they are the root tsconfig's include. */
export function workspaceIncludes(base = root) {
  return readdirSync(join(base, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && ['src', 'test'].some((dir) => existsSync(join(base, 'packages', entry.name, dir))))
    .map((entry) => ({ name: entry.name, include: [`packages/${entry.name}/src`, `packages/${entry.name}/test`] }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

export function fileSetDifference(rootFiles, partFiles) {
  const whole = new Set(rootFiles), union = new Set(partFiles);
  return { missing: [...whole].filter((file) => !union.has(file)), extra: [...union].filter((file) => !whole.has(file)) };
}

function tsc(args) {
  const result = spawnSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), ...args, '--noEmit'],
    { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const lines = (result.stdout ?? '').split(/\r?\n/).filter(Boolean);
  const isFile = (line) => /^(?:\/|[A-Za-z]:\/).*\.(?:[cm]?[jt]s|json)$/.test(line);
  return { status: result.status, files: lines.filter(isFile), diagnostics: lines.filter((line) => !isFile(line)).join('\n'),
    stderr: result.stderr ?? '' };
}

function main() {
  const whole = tsc(['-p', 'tsconfig.json', '--listFilesOnly']);
  if (whole.status !== 0 || !whole.files.length) {
    process.stderr.write(`Could not list the root program.\n${whole.diagnostics}${whole.stderr}\n`);
    return 1;
  }
  const scratch = join(root, 'node_modules/.cache/qv-typecheck');
  mkdirSync(scratch, { recursive: true });
  const seen = [];
  let failed = false;
  try {
    for (const { name, include } of workspaceIncludes()) {
      const config = join(scratch, `${name}.json`);
      writeFileSync(config, JSON.stringify({ extends: '../../../tsconfig.base.json', include: include.map((dir) => '../../../' + dir) }));
      const part = tsc(['-p', config, '--listFiles']);
      seen.push(...part.files);
      process.stdout.write(`typecheck ${name}: ${part.status === 0 ? 'ok' : 'FAILED'}\n`);
      if (part.status !== 0) {
        failed = true;
        process.stdout.write(`${part.diagnostics}\n${part.stderr}`);
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const { missing, extra } = fileSetDifference(whole.files, seen);
  if (missing.length || extra.length) {
    process.stderr.write(`File sets differ from the root program.\nmissing: ${missing.join(', ')}\nextra: ${extra.join(', ')}\n`);
    return 1;
  }
  process.stdout.write(`${whole.files.length} files, same set as tsconfig.json\n`);
  return failed ? 1 : 0;
}

if (isMain(import.meta.url)) {
  if (process.argv.length > 2) {
    process.stderr.write('Usage: node scripts/typecheck-lowmem.mjs\n');
    process.exitCode = 2;
  } else process.exitCode = main();
}
