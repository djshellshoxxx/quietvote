// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  assessMissingBallot, b64u, buildMissingBallotReport, err, judgeReceipt, logSignedHead, ok, parseCheckpoint, receiptToJson, unb64, unb64u,
  verifyConsistency, verifyReceipt, type Checkpoint, type JudgedReceipt, type MissingBallotReport, type Receipt, type ReceiptJson, type Result,
} from '@quietvote/board';
import { bytesToHex } from '@quietvote/crypto';
import { MAX_RETURNED_RECEIPT_BYTES, type SubmissionBinding } from './receipt-check.ts';

export interface ReceiptProofInput extends SubmissionBinding {
  receipt: Receipt;
  requestedSize: number;
  /** The log-signed tree head in the saved file, also when the unsigned proof beside it is bad. */
  previous: Checkpoint | undefined;
  savedInclusion: JudgedReceipt['inclusion'];
}
export interface ReceiptProofReport {
  status: 'included' | 'incomplete' | 'promise_broken';
  receipt: ReceiptJson;
  /** Only with `promise_broken`: checkable offline with `qv missing-ballot verify`. */
  missing_ballot_report?: MissingBallotReport;
  verification: {
    scope: 'receipt-proof';
    promise: 'VERIFIED';
    inclusion: 'VERIFIED' | 'INCOMPLETE' | 'FAILED';
    /** The inclusion proof in the saved file, which is unsigned. A failed one is left out of `receipt`. */
    saved_inclusion: JudgedReceipt['inclusion'];
    consistency: 'VERIFIED' | 'INCOMPLETE' | 'NOT_CHECKED';
    origin: string;
    leaf_hash: string;
    log_key: string;
    requested_tree_size: number;
    previous_tree_size: number | null;
    receipt_tree_size: number | null;
    authority_verified: false;
    witness_quorum_verified: false;
    freshness_verified: false;
    ballot_counting_verified: false;
  };
}
export interface CheckedReceiptProof {
  report: ReceiptProofReport;
  previous: Checkpoint | undefined;
  checkpoint: Checkpoint | undefined;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function proofPath(value: unknown, limit: number): Uint8Array[] | undefined {
  if (!Array.isArray(value) || value.length > limit || !value.every((p): p is string => typeof p === 'string')) return undefined;
  const hashes = value.map(unb64);
  return hashes.some((h) => !h || h.length !== 32) ? undefined : hashes as Uint8Array[];
}

/**
 * Checks the saved promise against the caller's anchors before any request. The saved inclusion proof is unsigned: a bad one
 * is reported and dropped, it cannot stop a check that may prove the promise broken. Its signed tree head still counts.
 * A signed deadline other than the protocol's does not stop it either; checkReceiptProof then refuses the inclusion.
 */
export function receiptProofInput(value: unknown, expected: SubmissionBinding, requestedSize: number): Result<ReceiptProofInput> {
  const j = object(value);
  if (!j) return err('QV_BOARD_BAD_RECEIPT', 'saved receipt must be an object');
  const judged = judgeReceipt(j, expected.logKey);
  if (!judged.ok || judged.value.receipt.origin !== expected.origin ||
      bytesToHex(judged.value.receipt.leafHash) !== bytesToHex(expected.leafHash)) {
    return err('QV_BOARD_BAD_RECEIPT', 'saved receipt does not match independent anchors');
  }
  const { receipt, inclusion: savedInclusion } = judged.value;
  const note = object(j['inclusion'])?.['checkpoint_note'];
  const previous = typeof note === 'string' && note.length <= MAX_RETURNED_RECEIPT_BYTES ? logSignedHead(note, expected.origin, expected.logKey) : undefined;
  if (!Number.isSafeInteger(requestedSize) || requestedSize < 1 || requestedSize > 2 ** 40 ||
      requestedSize <= receipt.seq || (previous && requestedSize < previous.size)) {
    return err('QV_BOARD_BAD_RECEIPT', 'requested snapshot must cover the entry and not precede saved inclusion');
  }
  return ok({ ...expected, receipt, requestedSize, previous, savedInclusion });
}

function report(input: ReceiptProofInput, receipt: Receipt, included: boolean, consistency: ReceiptProofReport['verification']['consistency']): ReceiptProofReport {
  return {
    status: included ? 'included' : 'incomplete', receipt: receiptToJson(receipt),
    verification: {
      scope: 'receipt-proof', promise: 'VERIFIED', inclusion: included ? 'VERIFIED' : 'INCOMPLETE',
      saved_inclusion: input.savedInclusion, consistency,
      origin: input.origin, leaf_hash: bytesToHex(input.leafHash), log_key: bytesToHex(input.logKey),
      requested_tree_size: input.requestedSize, previous_tree_size: input.previous?.size ?? null,
      receipt_tree_size: receipt.inclusion?.treeSize ?? null,
      authority_verified: false, witness_quorum_verified: false, freshness_verified: false, ballot_counting_verified: false,
    },
  };
}

/** The answer proves, under a tree head the log signed, that the promised index holds another entry (QV-18 §9.6 `broken_promise`). */
function brokenPromise(wire: Record<string, unknown> | undefined, path: Uint8Array[] | undefined, input: ReceiptProofInput): ReceiptProofReport | undefined {
  const leaf = wire?.['leaf_hash'], note = wire?.['checkpoint_note'];
  const leafHash = typeof leaf === 'string' ? unb64u(leaf) : undefined;
  if (!wire || !path || !leafHash || wire['seq'] !== input.receipt.seq || wire['tree_size'] !== input.requestedSize ||
      typeof note !== 'string' || note.length > MAX_RETURNED_RECEIPT_BYTES) return undefined;
  const anchors = { logPublicKey: input.logKey, origin: input.origin };
  const built = buildMissingBallotReport(input.receipt, note, { leafHash, path }, anchors);
  if (!built.ok) return undefined;
  const checked = assessMissingBallot(built.value, anchors, 0);
  if (!checked.ok || checked.value.outcome !== 'promise_broken' || checked.value.treeSize !== input.requestedSize) return undefined;
  const base = report(input, input.receipt, false, input.previous ? 'INCOMPLETE' : 'NOT_CHECKED');
  return { ...base, status: 'promise_broken', verification: { ...base.verification, inclusion: 'FAILED' }, missing_ballot_report: built.value };
}

/** QV-09 permits a proof without a stored signed note; it cannot establish requested inclusion. */
export function checkReceiptProof(value: unknown, input: ReceiptProofInput): Result<CheckedReceiptProof> {
  const wire = object(value), path = proofPath(wire?.['path'], 64);
  const broken = brokenPromise(wire, path, input);
  if (broken) return ok({ report: broken, previous: input.previous, checkpoint: undefined });
  if (!wire || !path || wire['seq'] !== input.receipt.seq || wire['leaf_hash'] !== b64u(input.leafHash) ||
      wire['tree_size'] !== input.requestedSize) return err('QV_BOARD_BAD_PROOF', 'requested proof identity is invalid');
  if (!Object.hasOwn(wire, 'checkpoint_note')) return ok({
    report: report(input, input.receipt, false, input.previous ? 'INCOMPLETE' : 'NOT_CHECKED'),
    previous: input.previous, checkpoint: undefined,
  });
  const note = wire['checkpoint_note'];
  if (typeof note !== 'string' || note.length > MAX_RETURNED_RECEIPT_BYTES) return err('QV_BOARD_BAD_PROOF', 'checkpoint note is malformed');
  const receipt: Receipt = { ...input.receipt, inclusion: { treeSize: input.requestedSize, path, checkpointNote: note } };
  if (!verifyReceipt(receipt, input.logKey).ok) return err('QV_BOARD_BAD_PROOF', 'requested inclusion did not verify');
  const checkpoint = parseCheckpoint(note);
  if (!checkpoint.ok) return err('QV_BOARD_BAD_PROOF', 'requested checkpoint is malformed');
  let consistency: ReceiptProofReport['verification']['consistency'] = input.previous ? 'INCOMPLETE' : 'NOT_CHECKED';
  if (input.previous?.size === checkpoint.value.size) {
    if (!verifyConsistency(input.previous.size, checkpoint.value.size, input.previous.root, checkpoint.value.root, [])) {
      return err('QV_BOARD_BAD_PROOF', 'requested checkpoint differs from saved checkpoint');
    }
    consistency = 'VERIFIED';
  }
  return ok({ report: report(input, receipt, true, consistency), previous: input.previous, checkpoint: checkpoint.value });
}

/** Check only against the caller's supplied verified checkpoint; no latest-observation claim. */
export function checkReceiptConsistency(value: unknown, proof: CheckedReceiptProof): Result<ReceiptProofReport> {
  const wire = object(value), path = proofPath(wire?.['path'], 63), { previous, checkpoint } = proof;
  if (!previous || !checkpoint || checkpoint.size <= previous.size || !wire || !path ||
      wire['old_size'] !== previous.size || wire['new_size'] !== checkpoint.size ||
      !verifyConsistency(previous.size, checkpoint.size, previous.root, checkpoint.root, path)) {
    return err('QV_BOARD_BAD_PROOF', 'consistency with saved checkpoint did not verify');
  }
  return ok({ ...proof.report, verification: { ...proof.report.verification, consistency: 'VERIFIED' } });
}
