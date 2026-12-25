// The witness half of the rollback guard (QV-18-REQ-053). Asks each configured witness that has a monitoring URL for its
// latest checkpoint of an election (QV-18 §9.5 step 2) before the election signs anything, then on the gossip timer.
//
// An answer counts only when it carries this log's signature AND a valid cosignature by the witness's pinned key; it is then
// judged by the same code as gossip, which quarantines on a larger size or a root that differs from ours. Everything else (no
// answer, 404, 409, bad bytes, no valid cosignature) proves nothing: the election keeps serving, as QV-18-REQ-051 asks for an
// unreachable witness, and is shown as "not confirmed".
import { witnessStatus, type Checkpoint } from '@quietvote/board';
import { bytesToHex, hexToBytes, sha256, utf8 } from '@quietvote/crypto';
import type { ControlDb, GossipHealthRow } from './controldb.ts';
import type { ElectionRuntime } from './election.ts';
import type { Env } from './env.ts';
import { httpsTransport, systemResolver, validateTarget, TargetRejected } from './ssrf.ts';

/** One gossip_health row holds the aggregate answer, so `doctor` can read it from the database. No election ids in it. */
export const GUARD_HEALTH_ID = bytesToHex(sha256(utf8('qv-rollback-guard')));
/** A second row: set while some live election has waited longer than the bound for its turn in the timer sweep. */
export const SWEEP_HEALTH_ID = bytesToHex(sha256(utf8('qv-rollback-sweep')));
export const SWEEP_OVERDUE = 'ROLLBACK_SWEEP_OVERDUE';
export const sweepOverdue = (rows: readonly GossipHealthRow[]): boolean => rows.some((r) => r.peer_id === SWEEP_HEALTH_ID && r.consecutive_failures > 0);
/** Every live election gets a turn within this many timer intervals, or the miss is reported. */
export const SWEEP_BOUND_ROUNDS = 10;
const FUTURE_SKEW_SEC = 300; // QV-18 §9.3, online use
const MAX_ANSWER = 16 * 1024;

export type GuardState = 'not_configured' | 'confirmed' | 'not_confirmed';

export const guardedWitnesses = (cfg: Env['cfg']): { name: string; publicKey: string; url: string }[] =>
  cfg.witnesses.filter((w): w is { name: string; publicKey: string; url: string } => w.url !== undefined);
export const guardConfigured = (cfg: Env['cfg']): boolean => cfg.gossipPeers.length > 0 || guardedWitnesses(cfg).length > 0;

export function guardStateFrom(cfg: Env['cfg'], rows: readonly GossipHealthRow[], nowMs: number): GuardState {
  if (!guardConfigured(cfg)) return 'not_configured';
  if (sweepOverdue(rows)) return 'not_confirmed';
  const row = rows.find((r) => r.peer_id === GUARD_HEALTH_ID);
  const staleAfter = Math.max(3 * (cfg.gossipIntervalMs || 60_000), 2 * cfg.gossipTimeoutMs);
  return row !== undefined && row.consecutive_failures === 0 && row.last_success_at !== null && nowMs - row.last_success_at <= staleAfter
    ? 'confirmed' : 'not_confirmed';
}
export const guardState = (env: { cfg: Env['cfg']; control: ControlDb; nowMs(): number }): GuardState =>
  guardStateFrom(env.cfg, env.control.gossipHealth(), env.nowMs());

interface Memory { unconfirmed: Set<string>; confirmed: Set<string>; downUntil: Map<string, number> }
const memories = new WeakMap<Env, Memory>();
function memory(env: Env): Memory {
  let m = memories.get(env);
  if (m === undefined) memories.set(env, (m = { unconfirmed: new Set(), confirmed: new Set(), downUntil: new Map() }));
  return m;
}
export const unconfirmedElections = (env: Env): string[] => [...memory(env).unconfirmed].sort();

/** Records the outcome of the latest check of one election, from witnesses or mirrors. */
export function noteConfirmation(env: Env, electionId: string, confirmed: boolean): void {
  const m = memory(env);
  (confirmed ? m.confirmed : m.unconfirmed).add(electionId);
  (confirmed ? m.unconfirmed : m.confirmed).delete(electionId);
  if (m.unconfirmed.size > 0) env.control.recordGossipHealth(GUARD_HEALTH_ID, 'ROLLBACK_GUARD_NOT_CONFIRMED');
  else if (m.confirmed.size > 0) env.control.recordGossipHealth(GUARD_HEALTH_ID, null);
}

export interface Verdict { evidence: boolean; recorded?: boolean }
export type Judge = (rt: ElectionRuntime, cp: Checkpoint, note: string) => Verdict;
export type OwnNote = (of: { origin: string; logPk: Uint8Array }, note: string) => Checkpoint | undefined;

/** What asking a witness needs to know about an election, whether or not its runtime is open. */
export interface Subject {
  id: string;
  origin: string;
  logPk: Uint8Array;
  imported: boolean;
  access: 'public' | 'link';
  /** Witness keys the manifest lists. */
  witnessKeys: readonly string[];
  judge: (cp: Checkpoint, note: string) => Verdict | Promise<Verdict>;
}
export const subjectOf = (rt: ElectionRuntime, judge: Judge): Subject => ({
  id: rt.id, origin: rt.origin, logPk: rt.logPk, imported: rt.imported, access: rt.registry.access,
  witnessKeys: (rt.st.manifest?.bb.witnesses ?? []).map((w) => w.pk), judge: (cp, note) => judge(rt, cp, note),
});

/** A link election is only named to a witness its manifest lists; a public one to every configured witness. */
function mayAsk(of: Subject, publicKey: string): boolean {
  return of.access === 'public' || of.witnessKeys.includes(publicKey);
}

/**
 * One bounded parallel round. `skip` holds witnesses that already timed out in this sweep. Without it (start-up), a witness
 * that timed out in the last minute is not asked again, so a dead witness costs one timeout, not one per election.
 * Resolves true when at least one witness gave a counting answer consistent with our log.
 */
export async function askWitnesses(env: Env, of: Subject, ownNote: OwnNote, skip?: Set<string>): Promise<boolean> {
  const m = memory(env);
  const asked = guardedWitnesses(env.cfg).filter((w) => mayAsk(of, w.publicKey));
  if (of.imported || asked.length === 0) return false;
  const resolver = env.cfg.gossipResolver ?? systemResolver;
  const transport = env.cfg.gossipTransport ?? httpsTransport();
  const timeoutMs = env.cfg.gossipTimeoutMs;
  const originHash = bytesToHex(sha256(utf8(of.origin)));
  const results = await Promise.all(asked.map(async (w): Promise<boolean> => {
    if (skip === undefined ? (m.downUntil.get(w.url) ?? 0) > env.nowMs() : skip.has(w.url)) return false;
    const fetched = async (): Promise<{ status: number; note: string }> => {
      const t = await validateTarget(`${w.url.replace(/\/+$/, '')}/${originHash}/checkpoint`, resolver);
      const r = await transport({ method: 'GET', url: t.url, ip: t.ip, family: t.family, timeoutMs, maxResponseBytes: MAX_ANSWER,
        captureBody: true, headers: { Accept: 'text/plain', 'User-Agent': 'quietvote-gossip/1' }, body: Buffer.alloc(0) });
      return { status: r.truncated ? 0 : r.status, note: r.body?.toString('utf8') ?? '' };
    };
    let timer: NodeJS.Timeout | undefined;
    const answer = await Promise.race([
      fetched().catch((e: unknown) => (e instanceof TargetRejected ? 'WITNESS_TARGET_BLOCKED' : 'WITNESS_UNREACHABLE')),
      new Promise<string>((resolve) => { timer = setTimeout(() => resolve('WITNESS_UNREACHABLE'), timeoutMs); }),
    ]);
    clearTimeout(timer);
    const failed = (code: string): boolean => {
      env.logger.event('gossip_exchange', { outcome: 'error', error_code: code });
      return false;
    };
    if (typeof answer === 'string') {
      if (answer === 'WITNESS_UNREACHABLE') { m.downUntil.set(w.url, env.nowMs() + 60_000); skip?.add(w.url); }
      return failed(answer);
    }
    m.downUntil.delete(w.url);
    if (answer.status !== 200) return failed(answer.status === 409 ? 'WITNESS_409' : 'WITNESS_HTTP_STATUS');
    const cp = ownNote(of, answer.note);
    const policy = { witnesses: [{ name: w.name, alg: 'ed25519' as const, publicKey: hexToBytes(w.publicKey, 32) }], quorum: 1, noneAcknowledged: false };
    if (cp === undefined || !witnessStatus(cp, policy, env.nowSec() + FUTURE_SKEW_SEC).valid.has(w.name)) return failed('WITNESS_UNSIGNED_ANSWER');
    // The election may have been closed or deleted while we waited.
    if (env.control.election(of.id) === undefined) return false;
    return !(await of.judge(cp, answer.note)).evidence;
  }));
  return results.some(Boolean);
}
