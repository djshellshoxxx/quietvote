// Legacy content-only cases retain their scope; board-backed cases also compare their named board failures.
// Built-in known-bad corpus and self-test (QV-34 section 9.4, QV-10-REQ-014, QV-ADR-P34-3).
// A verifier that accepts any canary, or rejects the known-good control, is broken and must say so.
import { readFileSync } from 'node:fs';
import { verifyBundle } from './verify.ts';
import type { SelfTestSummary, VerifierReport } from './report.ts';

export interface CorpusCase {
  id: string;
  source?: string;
  expect: { verdict?: string; failed_checks?: string[]; codes?: string[] };
  bundle: unknown;
}
export interface Corpus {
  format: 'qv-canary-corpus/v1';
  protocol_version: string;
  control: CorpusCase;
  canaries: CorpusCase[];
}

export const CORPUS_URL = new URL('../canary/corpus.json', import.meta.url);

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const ALLOW_INCOMPLETE_SYNTHETIC = new Set<string>(['synthetic/last-log-entry-dropped']);

export function loadCorpus(text?: string): Corpus {
  const raw: unknown = JSON.parse(text ?? readFileSync(CORPUS_URL, 'utf8'));
  if (
    !isRecord(raw) ||
    raw['format'] !== 'qv-canary-corpus/v1' ||
    raw['protocol_version'] !== 'qv1' ||
    !isRecord(raw['control']) ||
    !Array.isArray(raw['canaries']) ||
    raw['canaries'].length === 0
  ) {
    throw new Error('canary corpus malformed');
  }
  return raw as unknown as Corpus;
}

/** Hostile inputs derived deterministically from the control bundle. Each must simply be rejected (never PASS, never throw). */
export function syntheticCanaries(control: unknown): { id: string; input: string | object | null }[] {
  const text = JSON.stringify(control);
  const out: { id: string; input: string | object | null }[] = [
    { id: 'synthetic/null', input: 'null' },
    { id: 'synthetic/empty-object', input: {} },
    { id: 'synthetic/array', input: [] },
    ...(typeof text === 'string' ? [{ id: 'synthetic/trailing-garbage', input: `${text}x` }] : []),
    { id: 'synthetic/duplicate-key', input: '{"manifest":1,"manifest":2}' },
  ];
  if (typeof text !== 'string' || !isRecord(control)) return out;
  const clone = (): Record<string, unknown> => {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) throw new Error('canary control must be a JSON object');
    return parsed;
  };
  out.push({ id: 'synthetic/unknown-top-level-member', input: { ...clone(), extra: 1 } });
  const a = clone();
  if (Array.isArray(a['roll'])) {
    a['roll'] = [];
    out.push({ id: 'synthetic/roll-emptied', input: a });
  }
  const b = clone();
  if (Array.isArray(b['log'])) {
    b['log'] = [];
    out.push({ id: 'synthetic/log-emptied', input: b });
  }
  const c = clone();
  if (typeof c['manifest_hash'] === 'string' && c['manifest_hash'].length > 0) {
    const mh = c['manifest_hash'];
    c['manifest_hash'] = mh.slice(0, -1) + (mh.endsWith('0') ? '1' : '0');
    out.push({ id: 'synthetic/manifest-hash-flipped', input: c });
  }
  const d = clone();
  if (Array.isArray(d['log']) && d['log'].length > 0) {
    d['log'] = d['log'].slice(1);
    out.push({ id: 'synthetic/first-log-entry-dropped', input: d });
  }
  const e = clone();
  if (Array.isArray(e['log']) && e['log'].length > 1) {
    e['log'] = [...e['log']].reverse();
    out.push({ id: 'synthetic/log-reversed', input: e });
  }
  const f = clone();
  if (Array.isArray(f['log']) && f['log'].length > 0) {
    f['log'] = f['log'].slice(0, -1);
    out.push({ id: 'synthetic/last-log-entry-dropped', input: f });
  }
  return out;
}

const failedChecks = (r: VerifierReport, includeBoard: boolean): string[] =>
  Object.entries(r.chk).filter(([k, s]) => s === 'fail' && (includeBoard || !k.startsWith('chk.board.'))).map(([k]) => k).sort();

export interface SelfTestCase {
  id: string;
  kind: 'control' | 'canary' | 'synthetic';
  ok: boolean;
  verdict: string;
  detail: string;
}
export interface SelfTestResult extends SelfTestSummary {
  cases: SelfTestCase[];
}

/** Runs the control (must PASS) and every canary (must be rejected, and fail exactly the named checks). */
export async function runSelfTest(corpus: Corpus = loadCorpus()): Promise<SelfTestResult> {
  const cases: SelfTestCase[] = [];
  const ctl = await verifyBundle(corpus.control.bundle as object, { allowNoLog: true });
  const ctlOk = ctl.verdict === 'PASS';
  cases.push({ id: corpus.control.id, kind: 'control', ok: ctlOk, verdict: ctl.verdict, detail: ctlOk ? 'known-good election accepted' : 'known-good election NOT accepted: verifier rejects valid input' });
  for (const k of corpus.canaries) {
    const r = await verifyBundle(k.bundle as object, { allowNoLog: true });
    const includeBoard = typeof k.bundle === 'object' && k.bundle !== null && Object.hasOwn(k.bundle, 'board');
    const got = failedChecks(r, includeBoard);
    // QV-34 section 9.3: a mutant is rejected if the verdict is FAIL or at least one named check fails (ignored-ballot
    // and alarm classes legitimately keep the verdict PASS, protocol NOTES X-10/X-11). An unexpected INCOMPLETE verdict
    // with no failing checks is never counted as a FAIL rejection.
    const expectIncomplete = k.expect.verdict === 'INCOMPLETE';
    const rejectedOk = r.verdict === 'FAIL' || got.length > 0 || (expectIncomplete && r.verdict === 'INCOMPLETE');
    const want = k.expect.failed_checks === undefined ? undefined : [...k.expect.failed_checks].sort();
    const exact = want === undefined || (want.length === got.length && want.every((x, i) => x === got[i]));
    const codesOk = (k.expect.codes ?? []).every((c) => r.findings.some((f) => f.code === c));
    const verdictOk = k.expect.verdict === undefined || r.verdict === k.expect.verdict;
    const ok = rejectedOk && exact && codesOk && verdictOk;
    cases.push({
      id: k.id, kind: 'canary', ok, verdict: r.verdict,
      detail: !rejectedOk
        ? (r.verdict === 'INCOMPLETE' ? 'returned INCOMPLETE (not a FAIL rejection)' : 'ACCEPTED a known-bad bundle')
        : !verdictOk ? `verdict ${r.verdict}, expected ${k.expect.verdict}`
        : !exact ? `failed checks [${got.join(', ')}], expected [${(want ?? []).join(', ')}]`
        : !codesOk ? `missing expected finding codes [${(k.expect.codes ?? []).join(', ')}]`
        : r.verdict === 'INCOMPLETE' ? 'incomplete as expected'
        : `rejected as expected (${got.join(', ') || r.verdict})`,
    });
  }
  let synthetics: { id: string; input: string | object | null }[] = [];
  try {
    synthetics = syntheticCanaries(corpus.control.bundle);
  } catch (e) {
    cases.push({
      id: 'synthetic/generation', kind: 'synthetic', ok: false, verdict: 'THROW',
      detail: `synthetic canary generation failed: ${e instanceof Error ? e.message : 'unknown'}`,
    });
  }
  for (const s of synthetics) {
    let r: VerifierReport | undefined;
    let threw = false;
    try {
      r = await verifyBundle(s.input as string | object, { allowNoLog: true });
    } catch {
      threw = true;
    }
    const allowIncomplete = ALLOW_INCOMPLETE_SYNTHETIC.has(s.id);
    const ok = !threw && r !== undefined && (r.verdict === 'FAIL' || (allowIncomplete && r.verdict === 'INCOMPLETE'));
    const detail = threw ? 'verifier threw'
      : r === undefined ? 'no report returned'
      : r.verdict === 'FAIL' ? 'rejected'
      : r.verdict === 'INCOMPLETE' ? (allowIncomplete ? 'incomplete (not PASS)' : 'returned INCOMPLETE (not a FAIL rejection)')
      : 'NOT rejected';
    cases.push({ id: s.id, kind: 'synthetic', ok, verdict: r?.verdict ?? 'THROW', detail });
  }
  const bad = cases.filter((c) => !c.ok);
  const canaries = cases.filter((c) => c.kind !== 'control');
  return {
    ok: bad.length === 0,
    control: ctlOk,
    total: canaries.length,
    rejected: canaries.filter((c) => c.ok).length,
    failed: canaries.filter((c) => c.ok && c.verdict === 'FAIL').length,
    incomplete: canaries.filter((c) => c.verdict === 'INCOMPLETE').length,
    failures: bad.map((c) => `${c.id}: ${c.detail}`),
    cases,
  };
}
