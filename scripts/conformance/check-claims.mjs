#!/usr/bin/env node
// Fails when an adapter's hello claims a profile that its own run does not pass. A claim of no profile is honest and passes.
// Usage: node scripts/conformance/check-claims.mjs --tree <dir> -- <command> [args...] [::: <command>...]
// Exit: 0 no over-claim; 1 over-claim or no handshake; 2 usage; 4 vector tree refused; 70 internal.
import { parseArgs } from 'node:util';
import { execute, handshake } from './adapter.mjs';
import { PROFILES } from './judge.mjs';
import { buildReport, splitCommands } from './run.mjs';
import { loadTree, TreeError } from './tree.mjs';

const LIMITS = { timeoutMs: 60_000, maxBytes: 4 << 20, stderr: false };

const profileNamed = (claim) => Object.values(PROFILES).find((p) => claim === p.id || claim === p.name);

async function checkOne(tree, command) {
  const hello = await handshake(command, LIMITS);
  if (hello.error !== undefined) return { ok: false, lines: [`${command.join(' ')}: handshake failed: ${hello.error}`] };
  hello.adapter.kill();
  const { impl, profiles } = hello.info;
  if (!Array.isArray(profiles) || !profiles.every((p) => typeof p === 'string')) return { ok: false, lines: [`${impl}: hello has no profiles list`] };
  if (profiles.length === 0) return { ok: true, lines: [`${impl}: claims no profile`] };
  const run = await execute(tree.cases, command, LIMITS);
  let ok = true;
  const lines = profiles.map((claim) => {
    const profile = profileNamed(claim);
    const report = profile === undefined ? undefined : buildReport(tree, profile, run, {});
    ok &&= report?.profile_passed === true;
    if (report === undefined) return `${impl}: OVER-CLAIM ${claim}: unknown profile`;
    if (report.profile_passed) return `${impl}: ${claim} holds`;
    return `${impl}: OVER-CLAIM ${claim}: failed=${report.results.failed} not_implemented_in_profile=${report.results.not_implemented_in_profile}`;
  });
  return { ok, lines };
}

async function main(argv) {
  let dir;
  let commands;
  try {
    const dash = argv.indexOf('--');
    if (dash === -1) throw new TypeError('an implementation command is required after --');
    dir = parseArgs({ args: argv.slice(0, dash), options: { tree: { type: 'string' } } }).values.tree;
    if (dir === undefined) throw new TypeError('--tree is required');
    commands = splitCommands(argv.slice(dash + 1));
  } catch (e) {
    process.stderr.write(`check-claims: ${e.message}\n`);
    return 2;
  }
  const tree = loadTree(dir);
  let ok = true;
  for (const command of commands) {
    const result = await checkOne(tree, command);
    ok &&= result.ok;
    process.stdout.write(`${result.lines.join('\n')}\n`);
  }
  return ok ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`check-claims: ${e instanceof Error ? e.message : 'internal error'}\n`);
  process.exitCode = e instanceof TreeError ? 4 : 70;
}
