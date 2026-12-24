#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Keep npm lifecycle hooks and the existing test glob; Node runner options must precede that positional glob.
import { spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { partition } from './test-partition.mjs';

const args = ['--test', '--test-reporter=spec'];
const env = { ...process.env };
const output = env.QV_COVERAGE_OUTPUT;
// Only this workspace runner collects the requested report; child tools and nested runners must not reuse its file.
delete env.QV_COVERAGE_OUTPUT;
delete env.NODE_TEST_CONTEXT;
if (output) args.push('--experimental-test-coverage', '--test-reporter=' + resolve(import.meta.dirname, 'coverage-report.mjs'),
  '--test-reporter-destination=stdout', '--test-reporter-destination=' + resolve(output));
// `--qv-partition=i/N` is this launcher's own option: it replaces the glob with that part's explicit file list.
const forwarded = process.argv.slice(2);
const own = forwarded.filter((arg) => arg.startsWith('--qv-partition'));
let selection = ['test/**/*.test.ts'];
if (own.length) {
  const match = own.length === 1 ? /^--qv-partition=([1-9]\d?)\/([1-9]\d?)$/.exec(own[0]) : null;
  if (!match) throw new Error('Expected one --qv-partition=i/N option.');
  const files = globSync(selection[0]).map((file) => file.replaceAll('\\', '/'));
  selection = partition(basename(process.cwd()), files, Number(match[1]), Number(match[2]));
  // An empty list would make `node --test` fall back to its own discovery.
  if (!selection.length) throw new Error('Test partition selected no files.');
}
args.push(...forwarded.filter((arg) => !own.includes(arg)), ...selection);
const result = spawnSync(process.execPath, args, { stdio: 'inherit', env });
if (result.error) {
  process.stderr.write('Workspace test process could not start.\n');
  process.exitCode = 1;
} else if (result.signal) {
  // Preserve termination as a signal instead of translating it into a successful or ordinary test exit.
  process.kill(process.pid, result.signal);
} else process.exitCode = result.status ?? 1;
