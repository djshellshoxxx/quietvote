#!/usr/bin/env node
// Fails when an adapter's hello claims a profile that its own run does not pass. A claim of no profile is honest and passes.
// Usage: node scripts/conformance/check-claims.mjs --tree <dir> -- <command> [args...] [::: <command>...]
// Exit: 0 no over-claim; 1 over-claim or no handshake; 2 usage; 4 vector tree refused; 70 internal.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { handshake } from './adapter.mjs';
import { profileNamed } from './judge.mjs';
import { buildReport, isoDate, splitCommands } from './run.mjs';
import { loadTree, TreeError } from './tree.mjs';

const LIMITS = { timeoutMs: 60_000, maxBytes: 4 << 20, stderr: false };
const MAX_RESTARTS = 5;

function parseObject(line) {
  try {
    const v = JSON.parse(line);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Runs all cases reusing the already-handshaken adapter process, restarting only after faults. */
async function executeWithSession(cases, initial, command, limits) {
  const outcomes = [];
  let current = initial.adapter;
  let starts = 1;
  let served = 0;
  let down;
  for (const c of cases) {
    if (current === undefined && down === undefined) {
      const h = await handshake(command, limits);
      starts++;
      if (h.error !== undefined) down = `handshake failed: ${h.error}`;
      else {
        current = h.adapter;
        served = 0;
      }
    }
    if (current === undefined) {
      outcomes.push({ fault: down });
      continue;
    }
    const got = await current.exchange({ id: c.id, op: c.op, input: c.input });
    let fault = got.fault;
    let response;
    if (got.unsolicited && served > 0) outcomes[outcomes.length - 1] = { fault: 'extra output after the response' };
    served++;
    if (fault === undefined) {
      response = parseObject(got.line);
      if (response === undefined) fault = 'response is not a JSON object';
      else if (response.id !== c.id) fault = 'response id does not match the request';
    }
    if (fault === undefined) outcomes.push({ response });
    else {
      current.kill();
      current = undefined;
      outcomes.push({ fault });
      if (starts > MAX_RESTARTS) down = 'adapter unavailable: restart limit reached';
    }
  }
  if (current !== undefined && (await current.finish())) outcomes[outcomes.length - 1] = { fault: 'extra output after the response' };
  return { info: initial.info, outcomes };
}

export async function checkOne(tree, command, meta = { date: isoDate() }) {
  const hello = await handshake(command, LIMITS);
  if (hello.error !== undefined) return { ok: false, lines: [`${command.join(' ')}: handshake failed: ${hello.error}`] };
  const { impl, profiles } = hello.info;
  if (!Array.isArray(profiles) || !profiles.every((p) => typeof p === 'string')) {
    hello.adapter.kill();
    return { ok: false, lines: [`${impl}: hello has no profiles list`] };
  }
  if (profiles.length === 0) {
    hello.adapter.kill();
    return { ok: true, lines: [`${impl}: claims no profile`] };
  }
  const claimed = profiles.map((claim) => ({ claim, profile: profileNamed(claim) }));
  if (claimed.every((entry) => entry.profile === undefined)) {
    hello.adapter.kill();
    return { ok: false, lines: claimed.map(({ claim }) => `${impl}: OVER-CLAIM ${claim}: unknown profile`) };
  }
  const run = await executeWithSession(tree.cases, hello, command, LIMITS);
  let ok = true;
  const lines = claimed.map(({ claim, profile }) => {
    const report = profile === undefined ? undefined : buildReport(tree, profile, run, meta);
    ok &&= report?.profile_passed === true;
    if (report === undefined) return `${impl}: OVER-CLAIM ${claim}: unknown profile`;
    if (report.profile_passed) return `${impl}: ${claim} holds`;
    return `${impl}: OVER-CLAIM ${claim}: failed=${report.results.failed} not_implemented_in_profile=${report.results.not_implemented_in_profile}`;
  });
  return { ok, lines };
}

export async function main(argv) {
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
  const meta = { date: isoDate() };
  let ok = true;
  for (const command of commands) {
    const result = await checkOne(tree, command, meta);
    ok &&= result.ok;
    process.stdout.write(`${result.lines.join('\n')}\n`);
  }
  return ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`check-claims: ${e instanceof Error ? e.message : 'internal error'}\n`);
    process.exitCode = e instanceof TreeError ? 4 : 70;
  }
}
