// HTTP Range for export downloads (RFC 9110 §14; QV-09 §10 "supports Range"; QV-09 §13 "Mass export abuse").
// Exactly one byte range is served. Anything that could make the server do more work than one contiguous slice of an
// in-memory buffer (several ranges, overlapping ranges, absurd header sizes) is refused with 416, never expanded.
export type RangeOutcome =
  | { kind: 'ignore' }
  | { kind: 'partial'; start: number; end: number }
  | { kind: 'unsatisfiable' };

const MAX_HEADER = 128;
const SPEC = /^(?:(\d{1,15})-(\d{0,15})|-(\d{1,15}))$/;
const TOKEN_UNIT_AND_REST = /^([!#$%&'*+\-.^_`|~0-9A-Za-z]+)[ \t]*=(.*)$/;
const OTHER_RANGE_SET = /^[!-\x2b\x2d-~]+(?:[ \t]*,[ \t]*[!-\x2b\x2d-~]+)*$/;
// RFC 9110 §8.8.3: entity-tag = [ weak ] opaque-tag; opaque-tag = DQUOTE *etagc DQUOTE; etagc = %x21 / %x23-7E / obs-text
const STRONG_ETAG = /^"[\x21\x23-\x7e\x80-\xff]*"$/;

function trimOws(s: string): string {
  return s.replace(/^[ \t]+|[ \t]+$/g, '');
}

/**
 * `ignore`: no Range header, or a valid non-`bytes` range unit (RFC 9110 §14.1.2: MUST be ignored) -> serve 200.
 * `unsatisfiable`: malformed headers/units, malformed bytes ranges, more than one range, start beyond the end, empty suffix, empty or invalid length -> 416.
 * `partial`: inclusive [start, end] clamped to the representation.
 */
export function parseRange(header: string | undefined, length: number): RangeOutcome {
  if (header === undefined) return { kind: 'ignore' };
  if (!Number.isSafeInteger(length) || length < 0) return { kind: 'unsatisfiable' };
  if (header.length > MAX_HEADER) return { kind: 'unsatisfiable' };
  const h = trimOws(header);
  const m = TOKEN_UNIT_AND_REST.exec(h);
  if (m === null) return { kind: 'unsatisfiable' };
  const unit = m[1]!.toLowerCase();
  const spec = trimOws(m[2]!);
  if (unit !== 'bytes') {
    if (!OTHER_RANGE_SET.test(spec)) return { kind: 'unsatisfiable' };
    return { kind: 'ignore' };
  }
  if (spec.includes(',')) return { kind: 'unsatisfiable' }; // single range only: no multipart/byteranges, no amplification
  const r = SPEC.exec(spec);
  if (r === null) return { kind: 'unsatisfiable' };
  if (length === 0) return { kind: 'unsatisfiable' };
  if (r[3] !== undefined) {
    const n = Number(r[3]);
    if (!Number.isSafeInteger(n) || n <= 0) return { kind: 'unsatisfiable' };
    return { kind: 'partial', start: Math.max(0, length - n), end: length - 1 };
  }
  const first = Number(r[1]);
  const last = r[2] === '' ? undefined : Number(r[2]);
  if (!Number.isSafeInteger(first) || (last !== undefined && (!Number.isSafeInteger(last) || last < first))) return { kind: 'unsatisfiable' };
  if (first >= length) return { kind: 'unsatisfiable' };
  return { kind: 'partial', start: first, end: last === undefined ? length - 1 : Math.min(last, length - 1) };
}

/** If-Range (RFC 9110 §13.1.5): only a strong entity-tag match keeps the range; dates, weak tags, and malformed tags make the response a full 200. */
export function ifRangeHolds(ifRange: string | undefined, etag: string | undefined): boolean {
  if (ifRange === undefined) return true;
  if (etag === undefined) return false;
  const v = trimOws(ifRange);
  return STRONG_ETAG.test(v) && STRONG_ETAG.test(etag) && v === etag;
}
