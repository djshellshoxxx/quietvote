// Differential check of the shared report fields. The inherited content corpus
// runs with an explicit opt-out; the missing-tally and witnessed cases use defaults.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { verifyElection, type CheckId, type CheckStatus, type LogEvidence, type VerificationReport } from '@quietvote/protocol';

type Counts = Pick<VerificationReport['counts'], 'cast' | 'spoiled' | 'counted'>;
type ExpectedReport = Pick<VerificationReport, 'verdict' | 'checks'> & { counts?: Counts; has_results?: boolean };
type PythonReport = Pick<VerificationReport, 'verdict' | 'checks' | 'results'> & { counts: Counts; ctx_prefix?: string };
type Case = { id: string; bundle: unknown; allowNoLog?: true; log?: LogEvidence; expected?: ExpectedReport };

const root = fileURLToPath(new URL('..', import.meta.url));
function read<T = unknown>(path: string): T {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
}

const cases: Case[] = [];
for (const name of readdirSync(new URL('../test-vectors/v1/elections/', import.meta.url)).sort()) {
  cases.push({ id: `elections/${name}`, bundle: read(`../test-vectors/v1/elections/${name}/bundle.json`), allowNoLog: true });
}
for (const name of readdirSync(new URL('../test-vectors/v1/mutations/', import.meta.url)).sort()) {
  const mutation = read<{ id: string; bundle: unknown }>(`../test-vectors/v1/mutations/${name}`);
  cases.push({ id: `mutations/${mutation.id}`, bundle: mutation.bundle, allowNoLog: true });
}
cases.push({ id: 'canary/canary-election', bundle: read('../test-vectors/v1/canary/canary-election.json'), allowNoLog: true });
assert.ok(cases.length > 0, 'the differential corpus must not be empty');

const d96 = '../protocol/differential/D-96';
const pending = read<{ python: { 'verify-no-tally': ExpectedReport } }>(`${d96}/expected.json`);
cases.push({
  id: 'D-96/verify-no-tally', bundle: read(`${d96}/input/bundle-no-tally.json`),
  expected: pending.python['verify-no-tally'],
});

type WitnessedVector = {
  id: string;
  input: Omit<LogEvidence, 'board'> & { bundle: { path: string }; board: { path: string } };
  expect: { output: ExpectedReport };
};
const vectorRoot = '../test-vectors/v1';
const { vectors } = read<{ vectors: WitnessedVector[] }>(`${vectorRoot}/elections/log-layer-4v/vectors.json`);
const witnessed = vectors.find((v) => v.id === 'log-honest-witnessed');
assert.ok(witnessed, 'the witnessed known-answer vector must exist');
const { bundle, board, ...log } = witnessed.input;
cases.push({
  id: witnessed.id, bundle: read(`${vectorRoot}/${bundle.path}`),
  log: { board: read(`${vectorRoot}/${board.path}`), ...log }, expected: witnessed.expect.output,
});

const py = spawnSync(process.env.QV_PYTHON ?? 'python3', ['-I', '-B', '-c', String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
from qv_verifier.election import verify_bundle
rows = []
for case in json.load(sys.stdin):
    try:
        report = verify_bundle(case["bundle"], log=case.get("log"), allow_no_log=case.get("allowNoLog", False))
        rows.append({"id": case["id"], "report": report})
    except Exception as exc:
        rows.append({"id": case["id"], "error": repr(exc)})
json.dump(rows, sys.stdout)
`, `${root}/verifier-py`], {
  input: JSON.stringify(cases), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 600_000,
});
if (py.error || py.status !== 0) throw new Error(`Python verifier process failed: ${py.error?.message ?? py.stderr}`);
const python = JSON.parse(py.stdout) as { id: string; report?: PythonReport; error?: string }[];
assert.equal(python.length, cases.length, 'Python must return every case');
const registry = read<{ checks: CheckId[]; statuses: CheckStatus[] }>('../protocol/schemas/data/check-ids.json');
const expectedCheckIds = [...registry.checks].sort();
const logChecks = new Set<CheckId>(['chk.board.append_only', 'chk.board.witness', 'chk.receipts.sample']);
const rows: { id: string; scope: string; ts_verdict: string; python_verdict: string; compared: string[]; skipped: string[]; differences: string[] }[] = [];
for (let i = 0; i < cases.length; i++) {
  const c = cases[i]!;
  const p = python[i]!;
  assert.equal(p.id, c.id, 'Python must preserve case identity');
  const ts = await verifyElection(c.bundle, c.log ? { log: c.log } : { allowNoLog: c.allowNoLog === true });
  const differences: string[] = [];
  const compared: string[] = [];
  const skipped: string[] = [];
  if (!p.report) differences.push(`Python did not return a report: ${p.error ?? 'missing report'}`);
  else {
    const pr = p.report;
    const compare = (name: string, a: unknown, b: unknown): void => {
      compared.push(name);
      if (!isDeepStrictEqual(a, b)) differences.push(`${name}: TS=${JSON.stringify(a)} Python=${JSON.stringify(b)}`);
    };
    compare('verdict', ts.verdict, pr.verdict);
    for (const [label, report] of [['TS', ts], ['Python', pr]] as const) {
      if (!isDeepStrictEqual(Object.keys(report.checks).sort(), expectedCheckIds)) {
        differences.push(`${label}: check IDs differ from the QV-34 registry`);
      }
      if (!Object.values(report.checks).every((status) => registry.statuses.includes(status))) {
        differences.push(`${label}: report contains an unknown check status`);
      }
      if (c.expected) {
        for (const key of ['verdict', 'checks'] as const) {
          if (!isDeepStrictEqual(report[key], c.expected[key])) differences.push(`${label}: ${key} differs from the fixture expectation`);
        }
        const { counts, has_results: hasResults } = c.expected;
        if (counts && !Object.entries(counts).every(([key, value]) => report.counts[key as keyof Counts] === value)) {
          differences.push(`${label}: counts differ from the fixture expectation`);
        }
        if (hasResults !== undefined && Object.hasOwn(report, 'results') !== hasResults) {
          differences.push(`${label}: results presence differs from the fixture expectation`);
        }
      }
    }
    for (const check of registry.checks) {
      if (!c.log && logChecks.has(check)) {
        skipped.push(`${check}: no log evidence supplied`);
        if (ts.checks[check] !== 'not_run' || pr.checks[check] !== 'not_run') {
          differences.push(`${check}: TS=${ts.checks[check]} Python=${pr.checks[check]}, expected both not_run without log evidence`);
        }
        continue;
      }
      compare(check, ts.checks[check], pr.checks[check]);
    }
    for (const key of ['cast', 'spoiled', 'counted'] as const) compare(`counts.${key}`, ts.counts[key], pr.counts[key]);
    compare('ctx_prefix', ts.ctxPrefix, pr.ctx_prefix);
    compare('results present', Object.hasOwn(ts, 'results'), Object.hasOwn(pr, 'results'));
    compare('results', ts.results, pr.results);
  }
  const scope = c.log ? 'witnessed' : c.allowNoLog ? 'content-only' : 'default';
  rows.push({ id: c.id, scope, ts_verdict: ts.verdict, python_verdict: p.report?.verdict ?? 'THROW', compared, skipped, differences });
}
const failures = rows.filter((r) => r.differences.length);
const verdictAgreements = rows.filter((r) => r.ts_verdict === r.python_verdict).length;
if (process.argv.includes('--json')) console.log(JSON.stringify({ ok: failures.length === 0, cases: rows.length, verdict_agreements: verdictAgreements, failures: failures.length, rows }, null, 2));
else {
  for (const row of failures) console.error(`${row.id}\n${row.differences.map((d) => `  ${d}`).join('\n')}`);
  console.log(`cross-verifier: ${rows.length - failures.length}/${rows.length} agree within shared capabilities; ${failures.length} disagree`);
  console.log(`Verdicts agree on ${verdictAgreements}/${rows.length}.`);
  console.log(`Log checks are compared for the witnessed fixture. All other fixtures require not_run for ${[...logChecks].join(', ')}.`);
}
process.exitCode = failures.length ? 1 : 0;
