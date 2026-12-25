// Differential check of the shared report fields. The inherited content corpus
// runs with an explicit opt-out; the missing-tally, witnessed and log-layer cases use defaults.
// The log-layer group gives both verifiers the same QV-18 evidence for every log vector.
// The hostile-log group adds input no vector covers; there the finding codes and their fatality must agree too.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { verifyElection, type CheckId, type CheckStatus, type LogEvidence, type VerificationReport } from '@quietvote/protocol';
import { asParsed, hostileLogCases, undecidedLogCases, witnessListCases } from '../packages/protocol/test/helpers/hostile-log.ts';
import { verifyBundle } from '../packages/verifier/src/verify.ts';
import { compareReceiptChains } from './compare-verifiers-chain.ts';

type Counts = Pick<VerificationReport['counts'], 'cast' | 'spoiled' | 'counted'>;
type ExpectedReport = Pick<VerificationReport, 'verdict' | 'checks'> & { counts?: Counts; has_results?: boolean };
type PythonReport = Pick<VerificationReport, 'verdict' | 'checks' | 'results' | 'roll'> & { counts: Counts; ctx_prefix?: string; codes: string[]; findings: { code: string; fatal: boolean }[] };
type Rejection = { verdict: string; error: string; failed_checks: string[] };
type Group = 'shared' | 'log-layer' | 'hostile-log' | 'composed' | 'receipt-chain';
type Case = {
  id: string; bundle: unknown; group?: Group; allowNoLog?: true; log?: LogEvidence; expected?: ExpectedReport;
  rejection?: Rejection;
  /** Exact findings outside class L, `CODE!` when fatal. */
  findings?: string[];
  /** The spec names no finding code for this rejection: only the verdict and the checks must agree. */
  codeOpen?: true;
  /** The spec does not decide this input: both outcomes are printed and never counted as agreement. */
  undecided?: string;
};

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

type LogVector = {
  id: string;
  tags?: string[];
  input: Omit<LogEvidence, 'board'> & { bundle: { path: string }; board: { path: string; replace?: object } };
  expect: { ok: true; output: ExpectedReport } | ({ ok: false } & Omit<Rejection, 'verdict'>);
};
const vectorRoot = '../test-vectors/v1';
const { vectors } = read<{ vectors: LogVector[] }>(`${vectorRoot}/elections/log-layer-4v/vectors.json`);
// QV-34 §10.2 file references; `replace` shallow-replaces top-level export fields.
const logCase = (v: LogVector): Pick<Case, 'bundle' | 'log'> => {
  const { bundle, board, ...log } = v.input;
  return {
    bundle: read(`${vectorRoot}/${bundle.path}`),
    log: { board: { ...read<object>(`${vectorRoot}/${board.path}`), ...board.replace }, ...log },
  };
};
const witnessed = vectors.find((v) => v.id === 'log-honest-witnessed');
assert.ok(witnessed?.expect.ok, 'the witnessed known-answer vector must exist');
cases.push({ id: witnessed.id, ...logCase(witnessed), expected: witnessed.expect.output });

// Log-layer vectors one verifier cannot evaluate, with the reason. Excluded is not agreement.
const excludedLogVectors: Record<string, string> = {};
assert.ok(vectors.length >= 48, 'the log-layer corpus must not shrink');
for (const id of Object.keys(excludedLogVectors)) assert.ok(vectors.some((v) => v.id === id), `unknown exclusion: ${id}`);
for (const v of vectors) {
  if (Object.hasOwn(excludedLogVectors, v.id)) continue;
  const c: Case = { id: `log-layer/${v.id}`, group: 'log-layer', ...logCase(v) };
  if (v.expect.ok) c.expected = v.expect.output;
  else {
    const verdict = v.tags?.find((t) => t.startsWith('verdict:'))?.slice('verdict:'.length);
    assert.ok(verdict, `${v.id}: a rejected log vector must carry its verdict tag`);
    c.rejection = { verdict, error: v.expect.error, failed_checks: v.expect.failed_checks };
  }
  cases.push(c);
}
for (const { id, bundle, log, verdict, failed, findings, codeOpen } of [...hostileLogCases(), ...await witnessListCases()]) {
  cases.push({ id: `hostile-log/${id}`, group: 'hostile-log', bundle, log, findings, ...(codeOpen && { codeOpen }), rejection: { verdict, error: '', failed_checks: failed } });
}
for (const { id, bundle, log, question } of undecidedLogCases()) cases.push({ id: `undecided/${id}`, group: 'hostile-log', bundle, log, undecided: question });

// `qv-verify` (packages/verifier) adds a second board layer to the same protocol verifier and reads the published export
// as it is, so its verdict and failed checks are compared with Python too. Known differences are listed, never counted.
const composed = (c: Case): boolean => c.log !== undefined && c.undecided === undefined
  && (c.group === 'log-layer' || /^hostile-log\/(witness-times|heads|note|embedded)\//.test(c.id));
const BOTH_CHECKS = 'a rejected tree head also fails chk.board.witness (pinned by the shipped board-checkpoint-fork canary)';
const CLOSED_RECEIPTS = 'qv-verify refuses an export with an invalid embedded receipt (pinned by its archive tests; X-27 calls it class I)';
const LAST_HEAD = 'only the last tree head lacks its quorum: qv-verify calls that INCOMPLETE, QV-18 §9.4 names no verdict';
const composedDifferences: Record<string, string> = {
  'hostile-log/witness-times/last-head-unwitnessed': LAST_HEAD,
  ...Object.fromEntries(['log-layer/log-head-root-edited', 'log-layer/log-head-missing-full-size', 'log-layer/equivocation-two-roots-same-size',
    'hostile-log/heads/two-roots-inside', 'hostile-log/heads/two-roots-beyond-the-export', 'hostile-log/heads/larger-than-the-export',
    'hostile-log/heads/other-root'].map((id) => [id, BOTH_CHECKS])),
  ...Object.fromEntries(['empty-object', 'number', 'null', 'array', 'forged', 'not-an-array', 'junk-beside-tail-dropped', 'tail-dropped',
    'tail-dropped-path-emptied'].map((id) => [`hostile-log/embedded/${id}`, CLOSED_RECEIPTS])),
};
for (const id of Object.keys(composedDifferences)) assert.ok(cases.some((c) => c.id === id && composed(c)), `unknown composed difference: ${id}`);

const PYTHON = String.raw`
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
`;
type PythonRow = { id: string; report?: PythonReport; error?: string };
/** The Python verifier's Ed25519 is pure Python and takes nearly all the time, so its cases are dealt out to one process per core. */
async function runPython(part: readonly Case[]): Promise<PythonRow[]> {
  const child = spawn(process.env.QV_PYTHON ?? 'python3', ['-I', '-B', '-c', PYTHON, `${root}/verifier-py`], { timeout: 600_000 });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stdout.on('data', (d: Buffer) => out.push(d));
  child.stderr.on('data', (d: Buffer) => err.push(d));
  child.stdin.on('error', () => {}); // a child that ended early is reported by its status
  child.stdin.end(JSON.stringify(part));
  const [status, signal] = await once(child, 'close') as [number | null, string | null];
  if (status !== 0) throw new Error(`Python verifier process failed (${signal ?? status}): ${Buffer.concat(err).toString('utf8')}`);
  return JSON.parse(Buffer.concat(out).toString('utf8')) as PythonRow[];
}
const PARTS = Math.max(1, Math.min(4, availableParallelism()));
const parts = await Promise.all(Array.from({ length: PARTS }, (_, part) => runPython(cases.filter((_c, i) => i % PARTS === part))));
for (const [part, rowsOfPart] of parts.entries()) assert.equal(rowsOfPart.length, cases.filter((_c, i) => i % PARTS === part).length, 'Python must return every case');
const python = cases.map((_c, i) => parts[i % PARTS]![Math.floor(i / PARTS)]!);
assert.equal(python.length, cases.length, 'Python must return every case');
const registry = read<{ checks: CheckId[]; statuses: CheckStatus[] }>('../protocol/schemas/data/check-ids.json');
const expectedCheckIds = [...registry.checks].sort();
const logChecks = new Set<CheckId>(['chk.board.append_only', 'chk.board.witness', 'chk.receipts.sample']);
const rows: { id: string; group: Group; scope: string; ts_verdict: string; python_verdict: string; compared: string[]; skipped: string[]; differences: string[]; code_differences?: { TS: string[]; Python: string[] } }[] = [];
const undecided: { id: string; question: string; ts: string; python: string }[] = [];
const knownComposed: { id: string; reason: string; ts: string; python: string }[] = [];
const outcome = (verdict: string, checks: Partial<Record<string, CheckStatus>>): string =>
  [verdict, ...Object.entries(checks).filter(([, s]) => s === 'fail').map(([id]) => id).sort()].join(' ');
for (let i = 0; i < cases.length; i++) {
  const c = cases[i]!;
  const p = python[i]!;
  assert.equal(p.id, c.id, 'Python must preserve case identity');
  const ts = await verifyElection(asParsed(c.bundle), c.log ? { log: asParsed(c.log) } : { allowNoLog: c.allowNoLog === true });
  const differences: string[] = [];
  const compared: string[] = [];
  const skipped: string[] = [];
  let codeDifferences: { TS: string[]; Python: string[] } | undefined;
  if (!p.report) differences.push(`Python did not return a report: ${p.error ?? 'missing report'}`);
  else {
    const pr = p.report;
    const compare = (name: string, a: unknown, b: unknown): void => {
      compared.push(name);
      if (!isDeepStrictEqual(a, b)) differences.push(`${name}: TS=${JSON.stringify(a)} Python=${JSON.stringify(b)}`);
    };
    compare('verdict', ts.verdict, pr.verdict);
    const codes = { TS: [...new Set<string>(ts.findings.map((f) => f.code))].sort(), Python: pr.codes };
    // QV-34 compares codes by inclusion (QV-ERR-PY-004), so extra codes are reported, not failed.
    if (c.group === 'log-layer' && !isDeepStrictEqual(codes.TS, codes.Python)) codeDifferences = codes;
    if (c.findings) {
      const want = [...c.findings].sort();
      const seen = {
        TS: ts.findings.filter((f) => f.cls !== 'L').map((f) => `${f.code}${f.cls === 'F' ? '!' : ''}`),
        // Python has no class L: a record it sets aside is a non-fatal E_SCHEMA, which TypeScript calls L.
        Python: pr.findings.filter((f) => f.fatal || f.code !== 'E_SCHEMA').map((f) => `${f.code}${f.fatal ? '!' : ''}`),
      };
      for (const label of ['TS', 'Python'] as const) {
        const got = [...new Set(seen[label])].sort();
        if (!c.codeOpen && !isDeepStrictEqual(got, want)) differences.push(`${label}: findings ${got.join(',') || 'none'}, expected ${want.join(',') || 'none'}`);
      }
    }
    for (const [label, report] of [['TS', ts], ['Python', pr]] as const) {
      if (!isDeepStrictEqual(Object.keys(report.checks).sort(), expectedCheckIds)) {
        differences.push(`${label}: check IDs differ from the QV-34 registry`);
      }
      if (!Object.values(report.checks).every((status) => registry.statuses.includes(status))) {
        differences.push(`${label}: report contains an unknown check status`);
      }
      if (c.rejection) {
        const failed = Object.entries(report.checks).filter(([, status]) => status === 'fail').map(([id]) => id).sort();
        if (report.verdict !== c.rejection.verdict) differences.push(`${label}: verdict differs from the fixture expectation`);
        if (!isDeepStrictEqual(failed, [...c.rejection.failed_checks].sort())) {
          differences.push(`${label}: failed checks differ from the fixture expectation: ${failed.join(',')}`);
        }
        if (!c.findings && !codes[label].includes(c.rejection.error)) differences.push(`${label}: missing fixture error ${c.rejection.error}`);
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
    compare('roll', ts.roll, pr.roll);
    compare('ctx_prefix', ts.ctxPrefix, pr.ctx_prefix);
    compare('results present', Object.hasOwn(ts, 'results'), Object.hasOwn(pr, 'results'));
    compare('results', ts.results, pr.results);
  }
  if (composed(c) && p.report) {
    const { board, observed, ...evidence } = c.log!;
    const full = await verifyBundle(asParsed({ ...(c.bundle as object), board }), asParsed({ ...evidence, ...(observed && { observedCheckpoints: observed as string[] }) }));
    const [a, b] = [outcome(full.verdict, full.chk), outcome(p.report.verdict, p.report.checks)];
    const known = composedDifferences[c.id];
    if (known === undefined) {
      rows.push({ id: `composed/${c.id}`, group: 'composed', scope: 'log-evidence', ts_verdict: full.verdict, python_verdict: p.report.verdict,
        compared: ['verdict', 'failed checks'], skipped: [], differences: a === b ? [] : [`qv-verify=${a} Python=${b}`] });
    } else {
      assert.notEqual(a, b, `stale composed difference: ${c.id}`);
      knownComposed.push({ id: c.id, reason: known, ts: a, python: b });
    }
  }
  if (c.undecided) {
    undecided.push({ id: c.id, question: c.undecided, ts: outcome(ts.verdict, ts.checks), python: p.report ? outcome(p.report.verdict, p.report.checks) : 'THROW' });
    continue;
  }
  const scope = c.group === 'log-layer' || c.group === 'hostile-log' ? 'log-evidence' : c.log ? 'witnessed' : c.allowNoLog ? 'content-only' : 'default';
  rows.push({ id: c.id, group: c.group ?? 'shared', scope, ts_verdict: ts.verdict, python_verdict: p.report?.verdict ?? 'THROW', compared, skipped, differences,
    ...(codeDifferences && { code_differences: codeDifferences }) });
}
rows.push(...compareReceiptChains(root));
const failures = rows.filter((r) => r.differences.length);
const verdictAgreements = rows.filter((r) => r.ts_verdict === r.python_verdict).length;
const groups = Object.fromEntries((['shared', 'log-layer', 'hostile-log', 'composed', 'receipt-chain'] as const).map((group) => {
  const members = rows.filter((r) => r.group === group);
  return [group, { cases: members.length, failures: members.filter((r) => r.differences.length).length }];
}));
const excluded = Object.entries(excludedLogVectors).map(([id, reason]) => ({ id: `log-layer/${id}`, reason }));
if (process.argv.includes('--json')) console.log(JSON.stringify({ ok: failures.length === 0, cases: rows.length, verdict_agreements: verdictAgreements, failures: failures.length, groups, excluded, undecided, composed_differences: knownComposed, rows }, null, 2));
else {
  for (const row of failures) console.error(`${row.id}\n${row.differences.map((d) => `  ${d}`).join('\n')}`);
  console.log(`cross-verifier: ${rows.length - failures.length}/${rows.length} agree within shared capabilities; ${failures.length} disagree`);
  console.log(`Verdicts agree on ${verdictAgreements}/${rows.length}.`);
  console.log(`Shared corpus ${groups['shared']!.cases} cases; log-layer evidence ${groups['log-layer']!.cases} cases; hostile log input ${groups['hostile-log']!.cases} cases; qv-verify on raw exports ${groups['composed']!.cases} cases; receipt chain ${groups['receipt-chain']!.cases} cases; excluded ${excluded.length}.`);
  for (const row of rows.filter((r) => r.code_differences)) {
    console.log(`  note ${row.id}: finding codes differ (not a parity field): TS=${row.code_differences!.TS} Python=${row.code_differences!.Python}`);
  }
  for (const e of excluded) console.log(`  excluded ${e.id}: ${e.reason}`);
  for (const k of knownComposed) console.log(`  qv-verify differs on ${k.id}: ${k.reason} qv-verify=${k.ts} Python=${k.python}`);
  for (const u of undecided) console.log(`  undecided ${u.id}: ${u.question} TS=${u.ts} Python=${u.python}`);
  console.log(`Log checks are compared wherever evidence is supplied. Fixtures without it require not_run for ${[...logChecks].join(', ')}.`);
}
process.exitCode = failures.length ? 1 : 0;
