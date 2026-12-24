#!/usr/bin/env node
// QV-34-REQ-008: language-neutral conformance runner (docs/34-test-vectors-conformance.md section 10).
// Drives any implementation through the JSON Lines adapter protocol and writes conformance-report.json.
// Exit: 0 profile passed; 1 failures or gaps inside the claimed profile; 2 usage; 4 vector tree rejected; 70 internal.
// The runner uses no network. It does not sandbox the implementation under test.
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { loadTree, TreeError } from './tree.mjs';
import { judge, profileOps, PROFILES } from './judge.mjs';

const RUNNER = 'qv-conformance 0.1.0';
const HELLO = { hello: 'qv-conformance', format_version: 1, protocol_version: 'qv1' };
const MAX_RESTARTS = 5;
const USAGE = `usage: node scripts/conformance/run.mjs --tree <dir> --profile <P0|P1|P2|P3> [--out <file>] [--date <ISO 8601>]
       [--timeout-ms <n>] [--max-response-bytes <n>] [--language <s>] [--source <s>] [--build-hash <s>] [--iut-stderr]
       -- <implementation command> [args...]
`;

/** One adapter process: sends a line, returns the next line or a fault. Unsolicited output is itself a fault. */
function startAdapter(command, { timeoutMs, maxBytes, stderr }) {
  const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', stderr ? 'inherit' : 'ignore'], shell: false, detached: process.platform !== 'win32' });
  let buffer = Buffer.alloc(0);
  let fault;
  let waiting;
  let exited = false;
  const kill = () => {
    if (child.pid === undefined) return;
    try {
      // The whole process group, so a helper started by the implementation does not outlive it.
      if (process.platform === 'win32') child.kill('SIGKILL');
      else process.kill(-child.pid, 'SIGKILL');
    } catch { /* already gone */ }
  };
  const settle = () => {
    if (waiting === undefined) return;
    const nl = buffer.indexOf(10);
    let out;
    if (fault !== undefined) out = { fault };
    else if (nl > maxBytes || (nl === -1 && buffer.length > maxBytes)) out = { fault: 'response exceeds the size limit' };
    else if (nl !== -1) {
      out = { line: buffer.subarray(0, nl).toString('utf8') };
      buffer = buffer.subarray(nl + 1);
      if (buffer.length > 0) out = { fault: 'more than one response line' };
    } else if (exited) out = { fault: 'adapter exited without a response' };
    else return;
    const resolve = waiting;
    waiting = undefined;
    resolve(out);
  };
  child.stdout.on('data', (d) => {
    if (buffer.length <= maxBytes) buffer = Buffer.concat([buffer, d]);
    if (buffer.length > maxBytes) child.stdout.pause();
    settle();
  });
  child.stdin.on('error', () => {});
  child.on('error', () => { fault = 'adapter could not be started'; exited = true; settle(); });
  child.on('close', () => { exited = true; settle(); });
  return {
    kill,
    exchange(message) {
      if (buffer.length > 0) return Promise.resolve({ fault: 'unsolicited output before the request', unsolicited: true });
      return new Promise((resolve) => {
        const timer = setTimeout(() => { fault = 'timeout'; settle(); }, timeoutMs);
        waiting = (v) => { clearTimeout(timer); resolve(v); };
        if (!exited) child.stdin.write(`${JSON.stringify(message)}\n`);
        settle();
      });
    },
    /** Closes stdin and reports anything written after the last response. */
    async finish() {
      child.stdin.end();
      await new Promise((resolve) => {
        if (exited) return resolve();
        const timer = setTimeout(() => { kill(); resolve(); }, Math.min(timeoutMs, 10_000));
        child.once('close', () => { clearTimeout(timer); resolve(); });
      });
      kill();
      return buffer.length > 0;
    },
  };
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseObject(line) {
  try {
    const v = JSON.parse(line);
    return isObject(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

async function handshake(command, limits) {
  const adapter = startAdapter(command, limits);
  const got = await adapter.exchange(HELLO);
  const v = got.fault === undefined ? parseObject(got.line) : undefined;
  const text = (s) => typeof s === 'string' && s.length > 0 && s.length <= 256;
  if (v === undefined || !text(v.impl) || !text(v.version) || !Array.isArray(v.protocol_versions) || !v.protocol_versions.includes('qv1')) {
    adapter.kill();
    return { error: got.fault ?? 'invalid handshake response' };
  }
  return { adapter, info: v };
}

/** Runs every case against the implementation; returns handshake info and one outcome per case. */
async function execute(cases, command, limits) {
  const outcomes = [];
  let info;
  let current;
  let starts = 0;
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
        info ??= h.info;
      }
    }
    if (current === undefined) {
      outcomes.push({ fault: down });
      continue;
    }
    const got = await current.exchange({ id: c.id, op: c.op, input: c.input });
    let fault = got.fault;
    let response;
    // Late extra output also condemns the exchange before this one, if this process served it.
    if (got.unsolicited && served > 0) outcomes[outcomes.length - 1] = { fault: 'extra output after the response' };
    served++;
    if (fault === undefined) {
      response = parseObject(got.line);
      if (response === undefined) fault = 'response is not a JSON object';
      else if (response.id !== c.id) fault = 'response id does not match the request';
    }
    if (fault === undefined) outcomes.push({ response });
    else {
      // The stream is no longer trustworthy: start a fresh process for the next case.
      current.kill();
      current = undefined;
      outcomes.push({ fault });
      if (starts > MAX_RESTARTS) down = 'adapter unavailable: restart limit reached';
    }
  }
  if (current !== undefined && (await current.finish())) outcomes[outcomes.length - 1] = { fault: 'extra output after the response' };
  return { info, outcomes };
}

function positiveInt(value, fallback, name) {
  if (value === undefined) return fallback;
  if (!/^[1-9][0-9]{0,9}$/.test(value)) throw new TypeError(`--${name} must be a positive integer`);
  return Number(value);
}

function isoDate(value) {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  const date = value !== undefined ? new Date(value) : epoch !== undefined ? new Date(Number(epoch) * 1000) : new Date();
  if (Number.isNaN(date.getTime())) throw new TypeError('--date is not a date');
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export async function main(argv) {
  let o;
  try {
    const dash = argv.indexOf('--');
    if (dash === -1 || dash === argv.length - 1) throw new TypeError('an implementation command is required after --');
    const string = { type: 'string' };
    const { values } = parseArgs({
      args: argv.slice(0, dash),
      options: {
        tree: string, profile: string, out: string, date: string, 'timeout-ms': string, 'max-response-bytes': string,
        language: string, source: string, 'build-hash': string, 'iut-stderr': { type: 'boolean' },
      },
    });
    const profile = PROFILES[values.profile?.split('-')[0]];
    if (values.tree === undefined || profile === undefined) throw new TypeError('--tree and --profile P0|P1|P2|P3 are required');
    o = {
      values, profile, command: argv.slice(dash + 1), date: isoDate(values.date), out: values.out ?? 'conformance-report.json',
      limits: {
        timeoutMs: positiveInt(values['timeout-ms'], 60_000, 'timeout-ms'),
        maxBytes: positiveInt(values['max-response-bytes'], 4 << 20, 'max-response-bytes'),
        stderr: values['iut-stderr'] === true,
      },
    };
  } catch (e) {
    process.stderr.write(`conformance: ${e.message}\n${USAGE}`);
    return 2;
  }

  const tree = loadTree(o.values.tree);
  const { info, outcomes } = await execute(tree.cases, o.command, o.limits);

  const inProfile = profileOps(o.profile.id);
  const results = { total: tree.cases.length, passed: 0, failed: 0, not_implemented: 0, strict_error_mismatch: 0, not_implemented_in_profile: 0, code_mismatch: 0 };
  const failures = [];
  const codeMismatches = [];
  const notImplemented = [];
  tree.cases.forEach((c, i) => {
    const verdict = judge(c, outcomes[i], tree.codeMap);
    const profiled = inProfile(c.op);
    const where = { id: c.id, op: c.op, file: c.file, in_profile: profiled };
    if (verdict.status === 'not_implemented') {
      results.not_implemented++;
      if (profiled) results.not_implemented_in_profile++;
      notImplemented.push(where);
    } else if (verdict.status === 'passed') {
      results.passed++;
      if (verdict.codeMismatch !== undefined) {
        results.code_mismatch++;
        codeMismatches.push({ ...where, ...verdict.codeMismatch });
      }
    } else {
      results.failed++;
      if (verdict.strict) results.strict_error_mismatch++;
      failures.push({ ...where, reason: verdict.reason, expected: c.expect, actual: verdict.actual });
    }
  });
  const passed = results.failed === 0 && results.not_implemented_in_profile === 0;
  const report = {
    report_version: 1,
    runner: RUNNER,
    impl: {
      name: info?.impl ?? null, version: info?.version ?? null, language: o.values.language ?? null,
      source: o.values.source ?? null, build_hash: o.values['build-hash'] ?? null,
    },
    // The MANIFEST is unsigned; hashes and the Merkle root are checked, authenticity is not.
    vector_tree: { protocol_version: 'qv1', manifest_root: tree.manifestRoot, manifest_signature_valid: false },
    profile_claimed: o.profile.name,
    profile_passed: passed,
    results,
    failures,
    code_mismatches: codeMismatches,
    not_implemented: notImplemented,
    date: o.date,
  };
  writeFileSync(o.out, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`conformance ${o.profile.name}: total=${results.total} passed=${results.passed} failed=${results.failed} `
    + `not_implemented=${results.not_implemented} (in profile ${results.not_implemented_in_profile}) code_mismatch=${results.code_mismatch} `
    + `strict_error_mismatch=${results.strict_error_mismatch} -> ${passed ? 'PASSED' : 'FAILED'}\nreport: ${o.out}\n`);
  return passed ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`conformance: ${e instanceof Error ? e.message : 'internal error'}\n`);
  process.exitCode = e instanceof TreeError ? 4 : 70;
}
