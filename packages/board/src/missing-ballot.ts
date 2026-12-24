// Missing-ballot report (QV-02-REQ-061). EXPERIMENTAL DRAFT container, not a signed format and not part of QV-18.
// It holds only public evidence: the signed receipt promise, one log-signed tree head and, when there is one, the proof
// that the promised index holds another leaf. The schema is closed and every byte is checked against the pinned log key,
// so there is no free-text slot for a choice, a key or randomness.
import { b64, bytesEqual, concat, unb64 } from './bytes.ts';
import { keyHash, parseCheckpoint, verifyLogSignature, type Checkpoint } from './checkpoint.ts';
import { err, ok, type Result } from './errors.ts';
import { verifyInclusion } from './merkle.ts';
import { receiptFromJson, receiptToJson, verifyReceipt, type Receipt, type ReceiptJson } from './receipt.ts';

export const MISSING_BALLOT_FORMAT = 'qv-missing-ballot/draft-1';

export interface MissingBallotReport {
  format: typeof MISSING_BALLOT_FORMAT;
  experimental: true;
  receipt: ReceiptJson;
  checkpoint_note: string;
  /** Another leaf at the receipt's index under `checkpoint_note`; absent when no such proof exists (QV-JSON has no null). */
  failed_inclusion?: { leaf_hash: string; path: string[] };
}

/** Trust anchors come from the caller, never from the report. */
export interface ReportAnchors {
  logPublicKey: Uint8Array;
  origin: string;
}

export type MissingBallotOutcome = 'promise_broken' | 'not_yet_due' | 'insufficient_evidence' | 'entry_included';

export interface MissingBallotAssessment {
  outcome: MissingBallotOutcome;
  seq: number;
  treeSize: number;
  checkpointDeadline: number;
}

/** The note reduced to its text and the one log signature line; other lines are unverified free text. */
function logOnlyNote(note: string, a: ReportAnchors): Result<{ note: string; checkpoint: Checkpoint }> {
  const p = parseCheckpoint(note);
  if (!p.ok) return p;
  const cp = p.value;
  if (cp.origin !== a.origin) return err('QV_BOARD_ORIGIN_MISMATCH', 'tree head is for another log');
  const kh = keyHash(cp.origin, 0x01, a.logPublicKey);
  const line = cp.lines.find((l) => l.name === cp.origin && bytesEqual(l.keyHash, kh) && verifyLogSignature({ ...cp, lines: [l] }, a.logPublicKey));
  if (!line) return err('QV_BOARD_BAD_CHECKPOINT', 'checkpoint not signed by log key');
  return ok({ note: `${cp.text}\n— ${cp.origin} ${b64(concat(line.keyHash, line.sig))}\n`, checkpoint: cp });
}

export function buildMissingBallotReport(
  receipt: Receipt,
  checkpointNote: string,
  otherLeaf: { leafHash: Uint8Array; path: readonly Uint8Array[] } | null,
  anchors: ReportAnchors,
): Result<MissingBallotReport> {
  const head = logOnlyNote(checkpointNote, anchors);
  if (!head.ok) return head;
  let clean = receipt;
  if (receipt.inclusion) {
    const own = logOnlyNote(receipt.inclusion.checkpointNote, anchors);
    if (!own.ok) return own;
    clean = { ...receipt, inclusion: { ...receipt.inclusion, checkpointNote: own.value.note } };
  }
  const report: MissingBallotReport = {
    format: MISSING_BALLOT_FORMAT, experimental: true, receipt: receiptToJson(clean), checkpoint_note: head.value.note,
    ...(otherLeaf === null ? {} : { failed_inclusion: { leaf_hash: b64(otherLeaf.leafHash), path: otherLeaf.path.map(b64) } }),
  };
  // The builder never emits a packet its own checker would refuse.
  const checked = assessMissingBallot(report, anchors, 0);
  return checked.ok ? ok(report) : checked;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const exactly = (x: unknown, keys: readonly string[]): x is Record<string, unknown> =>
  isObject(x) && Object.keys(x).length === keys.length && keys.every((k) => Object.hasOwn(x, k));
const RECEIPT_KEYS = ['origin', 'seq', 'leaf_hash', 'sequenced_at', 'checkpoint_deadline', 'promise_sig'];
const bad = (message: string): Result<never> => err('QV_BOARD_BAD_PROOF', message);

/**
 * Offline check of someone else's report. `nowS` is the checker's clock and only separates "not yet due" from
 * "insufficient evidence". A tree head that is too short never proves that no covering head exists. Total.
 */
export function assessMissingBallot(value: unknown, anchors: ReportAnchors, nowS: number): Result<MissingBallotAssessment> {
  try {
    if (!Number.isSafeInteger(nowS) || nowS < 0 || Object.is(nowS, -0)) {
      return bad('nowS must be a non-negative safe integer');
    }
    const withFailed = isObject(value) && Object.hasOwn(value, 'failed_inclusion');
    if (!exactly(value, ['format', 'experimental', 'receipt', 'checkpoint_note', ...(withFailed ? ['failed_inclusion'] : [])]) ||
        value['format'] !== MISSING_BALLOT_FORMAT || value['experimental'] !== true || typeof value['checkpoint_note'] !== 'string') {
      return bad('not a closed-schema draft missing-ballot report');
    }
    const wire = value['receipt'];
    const withInclusion = isObject(wire) && Object.hasOwn(wire, 'inclusion');
    if (!exactly(wire, withInclusion ? [...RECEIPT_KEYS, 'inclusion'] : RECEIPT_KEYS) ||
        (withInclusion && !exactly(wire['inclusion'], ['tree_size', 'path', 'checkpoint_note']))) {
      return bad('receipt has unexpected or missing members');
    }
    const parsed = receiptFromJson(wire);
    if (!parsed.ok) return parsed;
    const r = parsed.value;
    if (r.seq < 0 || r.sequencedAt < 0 || r.origin !== anchors.origin) return err('QV_BOARD_BAD_RECEIPT', 'receipt identity or numbers invalid');
    const checked = verifyReceipt(r, anchors.logPublicKey);
    if (!checked.ok) return checked;
    const head = logOnlyNote(value['checkpoint_note'], anchors);
    if (!head.ok) return head;
    const own = r.inclusion === undefined ? undefined : logOnlyNote(r.inclusion.checkpointNote, anchors);
    if (head.value.note !== value['checkpoint_note'] || (own !== undefined && (!own.ok || own.value.note !== r.inclusion!.checkpointNote))) {
      return bad('a tree head carries signature lines other than the log signature');
    }
    const cp = head.value.checkpoint;
    const base = { seq: r.seq, treeSize: cp.size, checkpointDeadline: r.checkpointDeadline };
    if (withFailed) {
      const failed = value['failed_inclusion'];
      if (!exactly(failed, ['leaf_hash', 'path']) || typeof failed['leaf_hash'] !== 'string' || !Array.isArray(failed['path']) || failed['path'].length > 64) {
        return bad('failed_inclusion is malformed');
      }
      const leaf = unb64(failed['leaf_hash']);
      const path = failed['path'].map((p: unknown) => (typeof p === 'string' ? unb64(p) : undefined));
      if (!leaf || path.some((p) => !p) || !verifyInclusion(leaf, r.seq, cp.size, path as Uint8Array[], cp.root)) return bad('inclusion proof invalid');
      return ok({ outcome: bytesEqual(leaf, r.leafHash) ? 'entry_included' : 'promise_broken', ...base });
    }
    return ok({ outcome: nowS <= r.checkpointDeadline ? 'not_yet_due' : 'insufficient_evidence', ...base });
  } catch {
    return bad('malformed report');
  }
}
