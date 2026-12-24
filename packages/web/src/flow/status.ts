// Organizer status from the pinned public export, plus the logged decryption-share records, which the export leaves out.
// Trustee records are signature-checked; ballot records are only counted. No voter identity and no partial tally is
// derived (QV-10-REQ-018).
import { parseQvJson, jcs, hexToBytes } from '@quietvote/crypto';
import { verifyElection, verifySig, type Sig } from '@quietvote/protocol';
import { ADMIN_ACTIONS, type AdminAction, type AdminSnapshot } from './admin.ts';
import { deriveElectionContext } from './election.ts';

export type Stage = 'setup' | 'ceremony' | 'keyed' | 'ready' | 'open' | 'paused' | 'closed' | 'tallied' | 'cancelled' | 'aborted' | 'invalidated' | 'archived';
export type StepReason = 'previous' | 'confirmations' | 'notOpenYet' | 'notCloseYet' | 'trusteeShares' | 'stopped';
export interface Step {
  action: AdminAction;
  state: 'done' | 'ready' | 'blocked';
  reason?: StepReason;
  /** Trustee records the step is waiting for. A `ready` step with have < need can be taken, but drops the missing trustees. */
  waiting?: { have: number; need: number };
}
export type ResultState = { state: 'pending' } | { state: 'unverified' } | { state: 'verified'; counted: number };
export interface OrganizerStatus {
  stage: Stage;
  opens: string;
  closes: string;
  rollSize: number;
  rollCommitted: boolean;
  trustees: number;
  threshold: number;
  records: { commits: number; dealings: number; shares: number; complaints: number; confirmations: number; decryptionShares: number | undefined };
  /** Cast ballot records in the log, including replaced ones. Not verified and not a count of voters. */
  ballotRecords: number;
  result: ResultState;
  steps: Step[];
  next: AdminAction | undefined;
}

type Body = { type?: string; name?: string; action?: string; i?: number; j?: number; accuser?: number };
type Rec = { body?: Body; sig?: Sig; intent?: string };
const STOPPED: readonly Stage[] = ['cancelled', 'aborted', 'invalidated', 'archived'];

export async function organizerStatus(snapshot: AdminSnapshot, opts: {
  now?: number;
  /** Parsed `decryption_share` records from the log route. Without them the count is unknown and publication is not held back. */
  decryptionRecords?: readonly unknown[] | undefined;
} = {}): Promise<OrganizerStatus> {
  // Detached copy: the caller's object may change while proofs are checked.
  const election = parseQvJson(jcs(snapshot.election)) as unknown as AdminSnapshot['election'];
  const m = election.manifest.body;
  const mh = hexToBytes(snapshot.pin, 32);
  const rows = election.log.map((e) => ({ seq: e.seq, record: e.entry as Rec | undefined }));
  const rollSize = m.roll.size ?? election.roll.length;
  const context = await deriveElectionContext([{ seq: 0, record: election.manifest }, ...rows], snapshot.pin, election.roll.length);
  const ctx = context.ok ? context.value : undefined;

  const seen = { 'dkg-commit': new Set<number>(), 'dkg-dealing': new Set<number>(), 'dkg-shares': new Set<number>(), 'dkg-complaint': new Set<number>(), 'dkg-keyconf': new Set<number>(), 'dec-shares': new Set<number>() };
  const markers = new Set<string>();
  let rollCommitted = false, tallyPresent = false, ballotRecords = 0;
  let halted: Stage | undefined, paused = false;
  for (const record of [...rows.map((r) => r.record), ...(opts.decryptionRecords ?? []) as (Rec | undefined)[]]) {
    const b = record?.body;
    if (b === undefined || typeof b !== 'object' || b === null) continue;
    if (b.type === 'marker' && b.name !== undefined) markers.add(b.name);
    else if (b.type === 'roll-commit') rollCommitted = true;
    else if (b.type === 'tally') tallyPresent = true;
    else if (b.type === 'ballot' && record!.intent === 'cast') ballotRecords++;
    else if (b.type === 'control') {
      // Signatures and sequence were checked by adminSnapshot.
      if (b.action === 'pause') paused = true;
      else if (b.action === 'resume') paused = false;
      else if (b.action === 'cancel') halted = 'cancelled';
      else if (b.action === 'abort') halted = 'aborted';
      else if (b.action === 'invalidate') halted = 'invalidated';
      else if (b.action === 'audit-close') halted = 'archived';
    } else if (b.type !== undefined && Object.hasOwn(seen, b.type)) {
      const index = b.i ?? b.j ?? b.accuser;
      const key = index === undefined ? undefined : m.trustees[index - 1]?.sign_pk;
      const scope = b.type === 'dec-shares' ? ctx?.params.ctx : mh;
      if (key !== undefined && scope !== undefined && record!.sig !== undefined && verifySig(scope, b.type, b, record!.sig, key)) seen[b.type as keyof typeof seen].add(index!);
    }
  }
  const openDone = ctx?.openSeq !== undefined, closeDone = ctx?.closeSeq !== undefined, tallyDone = ctx?.tally !== undefined;
  const stage: Stage = halted ?? (tallyDone ? 'tallied' : closeDone ? 'closed' : openDone ? (paused ? 'paused' : 'open')
    : rollCommitted ? 'ready' : markers.has('dkg-final') ? 'keyed' : markers.has('dkg-open') ? 'ceremony' : 'setup');

  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const done = (a: AdminAction): boolean => a === 'roll-commit' ? rollCommitted : a === 'election-open' ? openDone
    : a === 'election-close' ? closeDone : a === 'tally' ? tallyDone : markers.has(a);
  let next: AdminAction | undefined;
  let pending = false;
  const steps = ADMIN_ACTIONS.map((action): Step => {
    if (done(action)) return { action, state: 'done' };
    if (STOPPED.includes(stage)) return { action, state: 'blocked', reason: 'stopped' };
    if (pending) return { action, state: 'blocked', reason: 'previous' };
    pending = true;
    const step: Step = { action, state: 'ready' };
    const block = (reason: StepReason): Step => ({ ...step, state: 'blocked', reason });
    const waiting = (have: number, need: number): void => { if (have < need) step.waiting = { have, need }; };
    if (action === 'dkg-r1-open') waiting(seen['dkg-commit'].size, m.n);
    else if (action === 'dkg-r1-close') waiting(seen['dkg-dealing'].size, m.n);
    else if (action === 'dkg-r2-close') waiting(seen['dkg-shares'].size, m.n);
    else if (action === 'dkg-final') {
      waiting(seen['dkg-keyconf'].size, m.t);
      if (step.waiting) return block('confirmations');
    } else if (action === 'election-open' && now < Date.parse(m.voting_open) / 1000 - m.clock_skew_s) return block('notOpenYet');
    else if (action === 'election-close' && now < Date.parse(m.voting_close) / 1000) return block('notCloseYet');
    else if (action === 'tally') {
      if (opts.decryptionRecords !== undefined) waiting(seen['dec-shares'].size, m.t);
      if (step.waiting) return block('trusteeShares');
    }
    next = action;
    return step;
  });

  let result: ResultState = { state: 'pending' };
  if (tallyPresent) {
    const report = await verifyElection(election, { allowNoLog: true });
    result = report.verdict === 'PASS' && report.checks['chk.tally.aggregate'] === 'pass' && report.checks['chk.tally.decrypt'] === 'pass' && report.checks['chk.result.rules'] === 'pass'
      ? { state: 'verified', counted: report.counts.counted } : { state: 'unverified' };
  }
  return {
    stage, opens: m.voting_open, closes: m.voting_close, rollSize, rollCommitted, trustees: m.n, threshold: m.t,
    records: {
      commits: seen['dkg-commit'].size, dealings: seen['dkg-dealing'].size, shares: seen['dkg-shares'].size,
      complaints: seen['dkg-complaint'].size, confirmations: seen['dkg-keyconf'].size, decryptionShares: opts.decryptionRecords === undefined ? undefined : seen['dec-shares'].size,
    },
    ballotRecords, result, steps, next,
  };
}
