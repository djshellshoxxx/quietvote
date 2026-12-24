// Comparison semantics of docs/34 section 10.3 and the profile contents of section 10.1.
import { isDeepStrictEqual } from 'node:util';

const P0 = ['hash.sha256', 'hash.sha512', 'hash.tagged', 'enc.canon_json', 'ristretto.decode', 'ristretto.encode_base_mul', 'scalar.decode', 'ed25519.sign', 'ed25519.verify'];
const P1 = [...P0, 'pok.verify', 'cp.verify_dh', 'cds.verify', 'limit.verify', 'tally.partial_verify', 'roll.merkle_root', 'manifest.validate_hash',
  'ballot.verify', 'rules.evaluate', 'verify.election', 'verify.mutation', 'log.verify_election'];
const P2 = [...P1, 'ballot.encrypt', 'benaloh.verify_spoiled', 'benaloh.private_audit'];
const P3 = [...P0, 'tally.partial_verify', 'dkg.adjudicate'];

export const PROFILES = {
  P0: { id: 'P0', name: 'P0-primitives', ops: P0 },
  P1: { id: 'P1', name: 'P1-verifier', ops: P1 },
  P2: { id: 'P2', name: 'P2-producer', ops: P2 },
  P3: { id: 'P3', name: 'P3-trustee', ops: P3 },
};
/** Resolves a canonical profile id or full name (P0/P0-primitives .. P3/P3-trustee); rejects unknown names. */
export const profileNamed = (claim) => Object.values(PROFILES).find((p) => claim === p.id || claim === p.name);
const KNOWN = new Set(Object.values(PROFILES).flatMap((p) => p.ops));

/** An operation that no profile names counts as claimed, so a new vector set cannot be skipped silently. */
export const profileOps = (id) => {
  const ops = new Set(PROFILES[id].ops);
  return (op) => ops.has(op) || !KNOWN.has(op);
};

/** Codes that report a broken adapter, never a protocol rejection. */
const ADAPTER_ERRORS = new Set(['ERR_INTERNAL', 'ERR_PROTOCOL', 'ERR_REQUEST_TOO_LARGE', 'ERR_RESPONSE_TOO_LARGE', 'E_IO']);

const sorted = (v) => (Array.isArray(v) ? [...v].sort() : v);
const failedOf = (checks) => Object.keys(checks ?? {}).filter((k) => checks[k] === 'fail').sort();

function shown(response) {
  const out = {};
  for (const k of ['ok', 'error', 'output', 'failed_checks']) if (response[k] !== undefined) out[k] = response[k];
  return out;
}

/**
 * Returns {status: 'passed' | 'failed' | 'not_implemented'}. A rejection with another code than the registered
 * one is a warning (`codeMismatch`) unless the vector is tagged strict_error.
 */
export function judge(c, outcome, codeMap) {
  if (outcome.fault !== undefined) return { status: 'failed', reason: outcome.fault, actual: { runner_error: outcome.fault } };
  const r = outcome.response;
  const actual = shown(r);
  const fail = (reason, extra = {}) => ({ status: 'failed', reason, actual, ...extra });
  if (typeof r.ok !== 'boolean' || (r.ok ? r.output === null || typeof r.output !== 'object' : typeof r.error !== 'string')) return fail('malformed response');
  if (!r.ok && r.error === 'ERR_UNSUPPORTED_OP') return { status: 'not_implemented' };
  if (!r.ok && ADAPTER_ERRORS.has(r.error)) return fail('adapter error');

  const e = c.expect;
  const same = (want) => r.error === want || (Object.hasOwn(codeMap, want) && codeMap[want] === r.error);
  const rejected = (wanted, failed) => {
    if (r.ok) return fail('accepted an input that must be rejected');
    if (failed !== undefined && !isDeepStrictEqual(sorted(r.failed_checks), sorted(failed))) return fail('failed checks differ');
    if (wanted.length === 0 || wanted.some(same)) return { status: 'passed' };
    if (c.tags.includes('strict_error')) return fail('wrong error code (strict_error)', { strict: true });
    return { status: 'passed', codeMismatch: { expected_error: wanted.join('|'), actual_error: r.error } };
  };
  const accepted = () => (r.ok ? undefined : fail('rejected an input that must be accepted'));

  if (c.kind === 'election') {
    if (e.verdict === 'FAIL') return rejected(e.codes ?? [], failedOf(e.checks));
    const no = accepted();
    if (no !== undefined) return no;
    const differs = ['verdict', 'checks', 'counts', 'ctx_prefix', 'results'].filter((k) => e[k] !== undefined && !isDeepStrictEqual(r.output[k], e[k]));
    return differs.length === 0 ? { status: 'passed' } : fail(`output differs in ${differs.join(', ')}`);
  }
  if (c.kind === 'mutation') {
    if (e.verdict === 'FAIL') return rejected(e.codes, e.failed_checks);
    const no = accepted();
    if (no !== undefined) return no;
    if (r.output.verdict !== e.verdict) return fail('verdict differs');
    return isDeepStrictEqual(failedOf(r.output.checks), sorted(e.failed_checks)) ? { status: 'passed' } : fail('failed checks differ');
  }

  let verdict;
  if (e.ok) {
    const no = accepted();
    if (no !== undefined) return no;
    verdict = isDeepStrictEqual(r.output, e.output) ? { status: 'passed' } : fail('output differs');
  } else verdict = rejected([e.error], e.failed_checks);
  if (verdict.status !== 'passed') return verdict;
  // docs/34 section 9.5: the log-layer verdict and the caveats a verifier must report are carried as tags.
  for (const tag of c.tags) {
    if (tag.startsWith('verdict:') && r.details?.verdict !== tag.slice(8)) return fail(`verdict is not ${tag.slice(8)}`);
    if (tag.startsWith('surfaces:') && !(Array.isArray(r.details?.notes) && r.details.notes.some((n) => String(n).includes(tag.slice(9))))) {
      return fail(`required caveat not reported: ${tag.slice(9)}`);
    }
  }
  return verdict;
}
