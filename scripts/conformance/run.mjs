#!/usr/bin/env node
// QV-34-REQ-008: language-neutral conformance runner (docs/34-test-vectors-conformance.md section 10).
// Drives any implementation through the JSON Lines adapter protocol and writes conformance-report.json.
// Exit: 0 every requested profile passed (or --report-only); 1 failures or gaps inside the claimed profile; 2 usage; 4 vector tree rejected; 70 internal.
// The runner uses no network. It does not sandbox the implementation under test.
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execute } from './adapter.mjs';
import { loadTree, TreeError } from './tree.mjs';
import { judge, profileNamed, profileOps } from './judge.mjs';

const RUNNER = 'qv-conformance 0.1.0';
const USAGE = `usage: node scripts/conformance/run.mjs --tree <dir> --profile <P0|P0-primitives|P1|P1-verifier|P2|P2-producer|P3|P3-trustee> [--out <file>] [--date <ISO 8601>]
       [--report-only] [--timeout-ms <n>] [--max-response-bytes <n>] [--language <s>] [--source <s>] [--build-hash <s>] [--iut-stderr]
       -- <implementation command> [args...] [::: <another command> [args...]]...
`;

function positiveInt(value, fallback, name) {
  if (value === undefined) return fallback;
  if (!/^[1-9][0-9]{0,9}$/.test(value)) throw new TypeError(`--${name} must be a positive integer`);
  return Number(value);
}

export function isoDate(value) {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  const date = value !== undefined ? new Date(value) : epoch !== undefined ? new Date(Number(epoch) * 1000) : new Date();
  if (Number.isNaN(date.getTime())) throw new TypeError('--date is not a date');
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Judges one implementation's outcomes against one profile: a docs/34 section 10.4 report. */
export function buildReport(tree, profile, { info, outcomes }, meta) {
  const inProfile = profileOps(profile.id);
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
  return {
    report_version: 1,
    runner: RUNNER,
    impl: {
      name: info?.impl ?? null, version: info?.version ?? null, language: meta.language ?? null,
      source: meta.source ?? null, build_hash: meta.buildHash ?? null,
    },
    // The MANIFEST is unsigned; hashes and the Merkle root are checked, authenticity is not.
    vector_tree: { protocol_version: 'qv1', manifest_root: tree.manifestRoot, manifest_signature_valid: false },
    profile_claimed: profile.name,
    profile_passed: results.failed === 0 && results.not_implemented_in_profile === 0,
    results,
    failures,
    code_mismatches: codeMismatches,
    not_implemented: notImplemented,
    date: meta.date,
  };
}

const summary = (r) => `conformance ${r.profile_claimed}: total=${r.results.total} passed=${r.results.passed} failed=${r.results.failed} `
  + `not_implemented=${r.results.not_implemented} (in profile ${r.results.not_implemented_in_profile}) code_mismatch=${r.results.code_mismatch} `
  + `strict_error_mismatch=${r.results.strict_error_mismatch} -> ${r.profile_passed ? 'PASSED' : 'FAILED'}\n`;

/** Profile x implementation. A cell that did not pass says why: failures and gaps inside the profile, failures outside it. */
export function supportTable(reports) {
  const table = {};
  for (const r of reports) {
    const inside = r.failures.filter((f) => f.in_profile).length;
    const cell = r.profile_passed ? 'pass'
      : `FAIL failed=${inside} missing=${r.results.not_implemented_in_profile} outside=${r.failures.length - inside}`;
    (table[r.profile_claimed] ??= {})[r.label] = cell;
  }
  return table;
}

function formatTable(table) {
  const labels = Object.keys(Object.values(table)[0]);
  const rows = [['profile', ...labels], ...Object.entries(table).map(([p, cells]) => [p, ...labels.map((l) => cells[l])])];
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i].length)));
  return rows.map((row) => row.map((v, i) => v.padEnd(widths[i])).join('  ').trimEnd()).join('\n') + '\n';
}

export function splitCommands(argv) {
  const commands = [[]];
  for (const a of argv) {
    if (a === ':::') commands.push([]);
    else commands.at(-1).push(a);
  }
  if (commands.some((c) => c.length === 0)) throw new TypeError('empty implementation command');
  return commands;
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
        language: string, source: string, 'build-hash': string, 'iut-stderr': { type: 'boolean' }, 'report-only': { type: 'boolean' },
      },
    });
    const profiles = (values.profile ?? '').split(',').map((p) => profileNamed(p));
    if (values.tree === undefined || profiles.includes(undefined) || new Set(profiles).size !== profiles.length) {
      throw new TypeError('--tree and --profile P0|P0-primitives|P1|P1-verifier|P2|P2-producer|P3|P3-trustee (comma separated, no repeats) are required');
    }
    const commands = splitCommands(argv.slice(dash + 1));
    if (commands.length > 1 && [values.language, values.source, values['build-hash']].some((v) => v !== undefined)) {
      throw new TypeError('--language, --source and --build-hash describe a single implementation');
    }
    o = {
      values, profiles, commands, date: isoDate(values.date), out: values.out ?? 'conformance-report.json',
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
  const meta = { language: o.values.language, source: o.values.source, buildHash: o.values['build-hash'], date: o.date };
  const reports = [];
  const labels = new Set();
  for (const [i, command] of o.commands.entries()) {
    const run = await execute(tree.cases, command, o.limits);
    let label = run.info?.impl ?? `implementation-${i + 1}`;
    while (labels.has(label)) label = `${label}#${i + 1}`;
    labels.add(label);
    for (const profile of o.profiles) reports.push({ label, ...buildReport(tree, profile, run, meta) });
  }
  const passed = reports.every((r) => r.profile_passed);
  let document;
  let text;
  if (reports.length === 1) {
    const { label: _, ...report } = reports[0];
    document = report;
    text = summary(report);
  } else {
    const table = supportTable(reports);
    document = { report_version: 1, runner: RUNNER, date: o.date, support: table, reports };
    text = formatTable(table);
  }
  writeFileSync(o.out, `${JSON.stringify(document, null, 2)}\n`);
  process.stdout.write(`${text}report: ${o.out}\n`);
  return passed || o.values['report-only'] === true ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`conformance: ${e instanceof Error ? e.message : 'internal error'}\n`);
    process.exitCode = e instanceof TreeError ? 4 : 70;
  }
}
