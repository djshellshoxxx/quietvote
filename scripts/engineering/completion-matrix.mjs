#!/usr/bin/env node
// Completion matrices for the QuietVote engineering program.
//
// Inputs (read-only):
//   trace/matrix.json                      requirement rows from scripts/trace.mjs (730 rows at the time of writing)
//   docs/audits/ENGINEERING_RUN_STATE.json run checkpoint; used only for tier T3 (qualification) evidence
//   docs/NN-*.md                           spec titles (first heading)
//   the maturity criteria below            path-existence checks against the tree
// Output: docs/engineering/COMPLETION-MATRIX.md (generated; do not edit by hand)
//
// Usage: node scripts/engineering/completion-matrix.mjs [--root <dir>] [--write | --check]
//   (default)  print the markdown to stdout
//   --write    write docs/engineering/COMPLETION-MATRIX.md under the root
//   --check    exit 1 if that file is missing or differs from the generated text
// Exit codes: 0 ok, 1 stale or missing output (--check), 2 usage or read/parse error.
//
// Rules:
//   * Percentages are integer floor(100 * numerator / denominator); zero denominator prints n/a.
//   * A percentage is computed only from counted requirement rows. Nothing is estimated.
//   * "Covered" = status implemented_tested with at least one existing test link (trace.mjs definition).
//   * Excluded from the engineering denominator: external, process, deferred_out_of_v1 (trace.mjs).
//   * Tier T4 is always 0: the project describes itself as experimental and unaudited.
//   * Maturity status is derived only from the declared criteria below. A criterion counts as met
//     when its paths exist; that is presence evidence, not a behaviour check. Any entry in `open`
//     keeps the level below COMPLETE.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LANES = ['APPLICATION', 'PROTOCOL'];
const TOTAL_EXPECTED = 730;

// Lane per spec. Basis is the doc title (docs/NN-*.md heading). Rows with `ambiguous: true` were
// assigned by the lane brief and the title alone does not settle them; a reviewer should confirm.
export const SPEC_LANE = {
  'QV-01': { lane: 'APPLICATION', why: 'Capability map (product)' },
  'QV-02': { lane: 'APPLICATION', why: 'Product requirements' },
  'QV-03': { lane: 'APPLICATION', why: 'Governance and policy (product rules)' },
  'QV-04': { lane: 'APPLICATION', why: 'Identity and eligibility (product rules)' },
  'QV-05': { lane: 'PROTOCOL', why: 'Ballot protocol; brief assigns PROTOCOL, title says "(user-facing)"', ambiguous: true },
  'QV-06': { lane: 'APPLICATION', why: 'Privacy and data lifecycle (product/data policy)' },
  'QV-07': { lane: 'APPLICATION', why: 'Threat model and security (cross-cutting)' },
  'QV-08': { lane: 'APPLICATION', why: 'Architecture and deployment' },
  'QV-09': { lane: 'PROTOCOL', why: 'HTTP API and data contracts; brief assigns PROTOCOL', ambiguous: true },
  'QV-10': { lane: 'APPLICATION', why: 'User experience' },
  'QV-11': { lane: 'APPLICATION', why: 'Testing and assurance' },
  'QV-12': { lane: 'APPLICATION', why: 'Operations and administration' },
  'QV-13': { lane: 'APPLICATION', why: 'Accessibility and localization' },
  'QV-14': { lane: 'APPLICATION', why: 'Business and sustainability' },
  'QV-16': { lane: 'PROTOCOL', why: 'Cryptographic protocol (byte level). docs/15 is a retained non-authoritative draft and is excluded by trace.mjs' },
  'QV-17': { lane: 'PROTOCOL', why: 'Key ceremony and trustee operations; brief assigns PROTOCOL. docs/17-portable-membership-credentials.md is a retained draft and is excluded', ambiguous: true },
  'QV-18': { lane: 'PROTOCOL', why: 'Bulletin board and transparency log; brief assigns PROTOCOL. docs/18-federated-governance.md is a retained draft and is excluded' },
  'QV-19': { lane: 'APPLICATION', why: 'Client architecture and supply chain (client code, not protocol); brief left this open. docs/19-delegation-exit-fork.md is a retained draft and is excluded', ambiguous: true },
  'QV-20': { lane: 'PROTOCOL', why: 'Voting methods (defines tally semantics); brief assigns PROTOCOL' },
  'QV-24': { lane: 'APPLICATION', why: 'Traceability matrix (meta)' },
  'QV-25': { lane: 'APPLICATION', why: 'Legal, compliance and licensing' },
  'QV-26': { lane: 'PROTOCOL', why: 'Network and metadata privacy; brief assigns PROTOCOL', ambiguous: true },
  'QV-27': { lane: 'APPLICATION', why: 'Open-source project governance and release' },
  'QV-28': { lane: 'APPLICATION', why: 'Data model and storage' },
  'QV-29': { lane: 'APPLICATION', why: 'Abuse and denial-of-service prevention' },
  'QV-30': { lane: 'APPLICATION', why: 'Engineering standards' },
  'QV-31': { lane: 'APPLICATION', why: 'Telemetry and observability' },
  'QV-32': { lane: 'APPLICATION', why: 'Federation and decentralization (roadmap research)' },
  'QV-33': { lane: 'APPLICATION', why: 'Vulnerability disclosure and response' },
  'QV-34': { lane: 'PROTOCOL', why: 'Test vectors and cross-implementation conformance; brief assigns PROTOCOL' },
  'QV-35': { lane: 'PROTOCOL', why: 'Independent second verifier; brief assigns PROTOCOL' },
};

export const STATUS_ORDER = [
  'implemented_tested',
  'implemented_untested',
  'partial',
  'not_implemented',
  'blocked_decision',
  'external',
  'process',
  'deferred_out_of_v1',
  'unassessed',
];
const EXCLUDED = new Set(['external', 'process', 'deferred_out_of_v1']);

// Maturity levels (user definitions). `criteria`: all paths must exist to meet it.
// `open`: acceptance items not verifiable from the tree; any open item keeps the level below COMPLETE.
export const MATURITY = [
  {
    level: 'L1', name: 'Human-readable specs',
    criteria: [
      { text: 'Spec index present', paths: ['docs/SPEC-INDEX.md'] },
      { text: 'Requirement-bearing spec files present', paths: ['docs/16-crypto-protocol.md', 'docs/34-test-vectors-conformance.md'] },
    ],
    open: ['Owner approval of spec status: README.md:66 says "The specifications remain drafts"'],
  },
  {
    level: 'L2', name: 'Machine-readable schemas and state machines',
    criteria: [
      { text: 'Protocol schema source', paths: ['packages/protocol/src/schema.ts'] },
      { text: 'Test-vector ID and error-code schemas', paths: ['test-vectors/schema/check-ids.json', 'test-vectors/schema/error-codes.json'] },
    ],
    open: ['Election/ballot state-machine artifact: not located by this script'],
  },
  {
    level: 'L3', name: 'Executable specs and independent conformance',
    criteria: [
      { text: 'Test-vector corpus and manifest', paths: ['test-vectors/MANIFEST.json', 'test-vectors/v1'] },
      { text: 'Second (Python) verifier source', paths: ['verifier-py/qv_verifier/__init__.py'] },
      { text: 'Governance conformance fixtures', paths: ['conformance/governance'] },
    ],
    open: ['Cross-implementation run over all vector identities: docs/audits/ENGINEERING_RUN_STATE.json next_actions says "all 290 vector identities" still need recovery and verification'],
  },
  {
    level: 'L4', name: 'Rust reference implementation',
    criteria: [{ text: 'Rust crate manifest present', paths: ['Cargo.toml'] }],
    open: ['No Rust crate in the tree; all packages/* are TypeScript'],
  },
  {
    level: 'L5', name: 'Approved crypto integration',
    criteria: [{ text: 'Crypto package source present (presence only, not approval)', paths: ['packages/crypto/src'] }],
    open: ['Owner-approved cryptographic suite decision (brief: owner-gated; not recorded here)', 'Independent cryptographic review: none referenced in README.md'],
  },
  {
    level: 'L6', name: 'Portable SDKs',
    criteria: [{ text: 'Non-TypeScript verifier implementation present', paths: ['verifier-py/README.md'] }],
    open: ['Versioned, published SDK packages with API docs: no evidence checked by this script'],
  },
  {
    level: 'L7', name: 'Application integration',
    criteria: [
      { text: 'Server package source', paths: ['packages/server/src'] },
      { text: 'Web package source and e2e tests', paths: ['packages/web/src', 'packages/web/e2e'] },
      { text: 'CLI and board package sources', paths: ['packages/cli/src', 'packages/board/src'] },
    ],
    open: ['Final integrated qualification: docs/audits/ENGINEERING_RUN_STATE.json tasks[0].status is blocked (compiler, server and browser)'],
  },
  {
    level: 'L8', name: 'Independent security and release qualification',
    criteria: [],
    open: [
      'Independent security/protocol review: README.md:135 says it "still need[s] evidence"',
      'Release qualification on supported platforms: blocked per ENGINEERING_RUN_STATE.json',
      'Assistive-technology qualification: README.md:135',
    ],
  },
];

/** Floor of 100*n/d as "N%", or "n/a" when d is 0. */
export function pct(n, d) {
  return d === 0 ? 'n/a' : `${Math.floor((100 * n) / d)}%`;
}

/** Map every spec id to its lane. Throws if a spec has no lane. */
export function assignLanes(specIds) {
  const out = new Map();
  for (const spec of specIds) {
    const entry = Object.hasOwn(SPEC_LANE, spec) ? SPEC_LANE[spec] : undefined;
    if (!entry) throw new Error(`no lane assigned for ${spec}`);
    out.set(spec, entry.lane);
  }
  return out;
}

/** Counts for a set of requirement rows. */
export function laneMetrics(rows) {
  const statuses = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0]));
  const m = { total: 0, must: 0, excluded: 0, in_scope: 0, must_in_scope: 0, covered: 0, must_covered: 0, statuses, blocked: [] };
  for (const r of rows) {
    m.total++;
    statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    const must = r.priority === 'Must';
    if (must) m.must++;
    if (EXCLUDED.has(r.status)) {
      m.excluded++;
      continue;
    }
    m.in_scope++;
    if (must) m.must_in_scope++;
    if (r.status === 'blocked_decision') m.blocked.push(r.id);
    const isCovered = r.status === 'implemented_tested' && r.tests.length > 0;
    if (isCovered) {
      m.covered++;
      if (must) m.must_covered++;
    }
  }
  m.covered_pct = pct(m.covered, m.in_scope);
  m.must_covered_pct = pct(m.must_covered, m.must_in_scope);
  return m;
}

/** Evidence tiers for a set of rows. T3 and T4 are counted only from records that exist. */
export function tierCounts(rows, runState) {
  const tasks = Array.isArray(runState?.tasks) ? runState.tasks : [];
  const qualStatus = tasks[0]?.status ?? 'absent';
  const mentioned = new Set(JSON.stringify(runState ?? {}).match(/QV-\d{2}-REQ-\d{3}/g) ?? []);
  return {
    T1: { count: rows.filter((r) => r.impl.length > 0).length, label: 'source-implemented (impl linked; not test-verified)' },
    T2: { count: rows.filter((r) => r.tests.length > 0).length, label: 'test-linked (link check only; not proof of sufficiency)' },
    T3: {
      count: 0,
      label: `UNVERIFIED: no per-requirement qualification record. Run state names ${mentioned.size} requirement IDs without a per-requirement result; final qualification task status is "${qualStatus}"`,
    },
    T4: { count: 0, label: 'UNQUALIFIED: 0 by definition. Experimental and unaudited, not for real elections (README.md:9, README.md:66)' },
  };
}

/** Evaluate maturity levels against the tree. Pure apart from existsSync. */
export function evaluateMaturity(levels, root) {
  return levels.map((def) => {
    const met = [];
    const unmet = [];
    for (const c of def.criteria) {
      const ok = c.paths.every((p) => existsSync(join(root, p)));
      (ok ? met : unmet).push(c.text);
    }
    let status;
    if (met.length === 0) status = 'NOT STARTED';
    else if (unmet.length === 0 && def.open.length === 0) status = 'COMPLETE';
    else status = 'PARTIAL';
    return { level: def.level, name: def.name, status, met, unmet, open: def.open, criteria: def.criteria };
  });
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** Render the markdown. Pure: same inputs give identical output. */
export function renderCompletionMatrix(inputs) {
  const { rows, specs, matrixSha256, runState, runStateSha256, maturity } = inputs;
  const laneOf = assignLanes(rows.map((r) => r.spec).filter((s, i, a) => a.indexOf(s) === i));
  const lanes = Object.fromEntries(LANES.map((l) => [l, rows.filter((r) => laneOf.get(r.spec) === l)]));
  const metrics = Object.fromEntries(LANES.map((l) => [l, laneMetrics(lanes[l])]));
  const allMetrics = laneMetrics(rows);
  const sum = LANES.reduce((n, l) => n + metrics[l].total, 0);
  if (sum !== rows.length) throw new Error(`lane totals ${sum} != rows ${rows.length}`);

  const out = [];
  out.push('# Completion matrix', '');
  out.push('> Generated by `node scripts/engineering/completion-matrix.mjs --write`. Do not edit by hand.', '');
  out.push(`Inputs: \`trace/matrix.json\` sha256 \`${matrixSha256}\`; \`docs/audits/ENGINEERING_RUN_STATE.json\` sha256 \`${runStateSha256}\`.`, '');
  out.push('QuietVote is experimental and unaudited software, not for real elections. Every percentage below counts requirement rows from `trace/matrix.json`. Nothing here is an estimate.', '');
  out.push('Rules: percentages are floor(100 x numerator / denominator); "n/a" means a zero denominator. "Covered" means `implemented_tested` with at least one linked test file. Excluded from the denominator: `external`, `process`, `deferred_out_of_v1`.', '');

  out.push('## 1. Lane totals', '');
  out.push('| Lane | Reqs | Must | Excluded | In scope | Must in scope | Covered | Covered % (in scope) | Must covered | Must covered % |');
  out.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const l of LANES) {
    const m = metrics[l];
    out.push(`| ${l} | ${m.total} | ${m.must} | ${m.excluded} | ${m.in_scope} | ${m.must_in_scope} | ${m.covered} | ${m.covered_pct} | ${m.must_covered} | ${m.must_covered_pct} |`);
  }
  out.push(`| TOTAL | ${sum} | ${allMetrics.must} | ${allMetrics.excluded} | ${allMetrics.in_scope} | ${allMetrics.must_in_scope} | ${allMetrics.covered} | ${allMetrics.covered_pct} | ${allMetrics.must_covered} | ${allMetrics.must_covered_pct} |`, '');

  out.push('## 2. Status counts by lane', '');
  out.push(`| Lane | ${STATUS_ORDER.join(' | ')} |`);
  out.push(`|---|${STATUS_ORDER.map(() => '---:').join('|')}|`);
  for (const l of [...LANES, 'TOTAL']) {
    const st = l === 'TOTAL' ? allMetrics.statuses : metrics[l].statuses;
    out.push(`| ${l} | ${STATUS_ORDER.map((s) => st[s]).join(' | ')} |`);
  }
  out.push('');

  out.push('## 3. Lane mapping and per-spec counts', '');
  out.push('| Spec | Title | Lane | Reqs | Must | Must in scope | Must covered | Covered % (in scope) | Basis | Ambiguous |');
  out.push('|---|---|---|---:|---:|---:|---:|---:|---|---|');
  for (const s of specs) {
    const sr = rows.filter((r) => r.spec === s.spec);
    if (sr.length === 0) continue;
    const m = laneMetrics(sr);
    const entry = SPEC_LANE[s.spec];
    out.push(`| ${s.spec} | ${s.title} (\`${s.file}\`) | ${entry.lane} | ${m.total} | ${m.must} | ${m.must_in_scope} | ${m.must_covered} | ${m.covered_pct} | ${entry.why} | ${entry.ambiguous ? 'yes' : 'no'} |`);
  }
  out.push('');

  out.push('## 4. Evidence tiers', '');
  out.push('| Tier | APPLICATION | PROTOCOL | Total | Meaning |');
  out.push('|---|---:|---:|---:|---|');
  const tiers = Object.fromEntries(LANES.map((l) => [l, tierCounts(lanes[l], runState)]));
  const allTiers = tierCounts(rows, runState);
  for (const t of ['T1', 'T2', 'T3', 'T4']) {
    out.push(`| ${t} | ${tiers.APPLICATION[t].count} | ${tiers.PROTOCOL[t].count} | ${allTiers[t].count} | ${allTiers[t].label} |`);
  }
  out.push('');

  out.push('## 5. Blocked decisions (owner-gated, not engineered)', '');
  out.push('| Lane | Requirement | Spec | Note |');
  out.push('|---|---|---|---|');
  for (const l of LANES) {
    for (const id of metrics[l].blocked) {
      const r = rows.find((x) => x.id === id);
      out.push(`| ${l} | ${id} | ${r.spec} | ${String(r.note).replace(/\|/g, '\\|')} |`);
    }
  }
  out.push('');

  out.push('## 6. Protocol maturity levels', '');
  out.push('Status rule: NOT STARTED = no criterion met; COMPLETE = all criteria met and no open item; otherwise PARTIAL. Criteria are path-existence checks.', '');
  out.push('| Level | Name | Status | Criteria met (path evidence) | Criteria not met | Open (unverified) |');
  out.push('|---|---|---|---|---|---|');
  for (const lv of maturity) {
    const cell = (xs) => (xs.length ? xs.map((x) => x.replace(/\|/g, '\\|')).join('; ') : '-');
    out.push(`| ${lv.level} | ${lv.name} | ${lv.status} | ${cell(lv.met)} | ${cell(lv.unmet)} | ${cell(lv.open)} |`);
  }
  out.push('');

  out.push('## 7. Limits', '');
  out.push('- Covered status depends on AI-assisted links in `trace/links.json`, not an independent audit (see `scripts/trace.mjs`).');
  out.push('- T3 is 0 because no per-requirement qualification record exists; the run state is not a requirement-level result.');
  out.push('- T4 is 0 by definition.');
  out.push('- Maturity "met" items show that a path exists, not that its behaviour passed.');
  out.push('');
  return out.join('\n');
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`cannot read ${path}: ${e.message}`);
  }
}

/** Read inputs from a repository root and build the markdown. */
export function buildCompletionMatrix(root) {
  const matrixPath = join(root, 'trace', 'matrix.json');
  const runPath = join(root, 'docs', 'audits', 'ENGINEERING_RUN_STATE.json');
  const matrixText = readFileSync(matrixPath, 'utf8');
  const runText = readFileSync(runPath, 'utf8');
  const matrix = JSON.parse(matrixText);
  const runState = JSON.parse(runText);
  const specs = matrix.summary.specs.map((s) => {
    const title = readFileSync(join(root, s.file), 'utf8').split(/\r?\n/).find((l) => l.startsWith('# ')) ?? '';
    return { spec: s.spec, file: s.file, title: title.replace(/^#\s*QV-\d{2}\s*[—-]\s*/, '').trim() };
  });
  if (matrix.requirements.length !== TOTAL_EXPECTED) {
    throw new Error(`expected ${TOTAL_EXPECTED} requirement rows in trace/matrix.json, found ${matrix.requirements.length}`);
  }
  const maturity = evaluateMaturity(MATURITY, root);
  const markdown = renderCompletionMatrix({
    rows: matrix.requirements,
    specs,
    matrixSha256: sha256(matrixText),
    runState,
    runStateSha256: sha256(runText),
    maturity,
  });
  const totals = {};
  for (const l of LANES) totals[l] = matrix.requirements.filter((r) => SPEC_LANE[r.spec]?.lane === l).length;
  return { markdown, totals };
}

function parseArgs(argv) {
  const opts = { root: resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), write: false, check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') opts.root = resolve(argv[++i] ?? '');
    else if (a === '--write') opts.write = true;
    else if (a === '--check') opts.check = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (opts.write && opts.check) throw new Error('use either --write or --check');
  return opts;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  let built;
  try {
    built = buildCompletionMatrix(opts.root);
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  const target = join(opts.root, 'docs', 'engineering', 'COMPLETION-MATRIX.md');
  if (opts.write) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, built.markdown);
    return 0;
  }
  if (opts.check) {
    let current = null;
    try {
      current = readFileSync(target, 'utf8');
    } catch {
      current = null;
    }
    if (current !== built.markdown) {
      console.error(`${target} is missing or out of date; run: node scripts/engineering/completion-matrix.mjs --write`);
      return 1;
    }
    return 0;
  }
  process.stdout.write(built.markdown);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
