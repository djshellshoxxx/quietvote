// Per-election runtime: admission validator (schema + signatures + proofs via @quietvote/protocol), board service
// (@quietvote/board BoardLog over the SQLite store), lifecycle state, trustee coordinator views, tally relay.
import { statfsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  BoardLog, authorKeyId, b64, b64u, buildEntry, checkEntry, decodeHeader, maxBody, nonceKey, parseCheckpoint, toHex, witnessStatus,
  verifyLogSignature,
  type EntryHeader, type EntryType, type Receipt,
} from '@quietvote/board';
import {
  bytesToHex, hexToBytes, jcs, parseQvJson, pointFromBytes, pointToBytes, decVerify, spoilDecVerify, type Point,
} from '@quietvote/crypto';
import {
  NO_SUPERSEDES, CONTROL_ENTRY, S, advanceControlSeq, checkControlRecord, adjudicateDkg, aggregate, analyzeBallotLog, ballotCode, buildTallyFromAggregate, castEnvelopeSchema, check, checkDealing,
  countedRoot, dealingCommitHash, effectiveMinCounted, manifestHash, manifestSchema, rollRoot, shareFromHex, shareKey,
  collectAlphas, collectSpoilShares, decryptSpoiled, signRecord, spoilEnvelopeSchema, spoilShareRecordSchema, tallySchema, validateManifest, verifyKeyconf, verifyMultiSig, verifySig, PROTO_ID,
  type Aggregate, type BallotAnalysis, type CastEnvelope, type CommitBody, type ComplaintBody, type DealingBody, type DkgOutcome,
  type ElectionParams, type KeyconfBody, type Manifest, type MarkerBody, type MultiSignedRecord, type RollCommitBody,
  type ShareSet, type SharesBody, type SignedRecord, type SpoilEnvelope, type SpoilRecord, type SpoilShareBody, type TallyBody,
} from '@quietvote/protocol';
import type { RegistryRow, ElectionStateName } from './controldb.ts';
import { ElectionDb, type ElectionMaintenance, type EventRow } from './electiondb.ts';
import type { Env } from './env.ts';
import { toIso } from './util.ts';
import { transition, lifecycleEventForEntry, typeAllowed, effectiveState, TERMINAL, type LifecycleEvent } from './lifecycle.ts';
import { ApiError, conflict, forbidden, invalid, notFound, wrongPhase } from './problem.ts';
import {
  ACTION_ENTRY, DKG_STEP_MARKERS, aggregateSchema, controlSchema, decSharesSchema,
  type AggregateBody, type ControlBody, type DecSharesBody,
} from './records.ts';
import { Mutex } from './util.ts';
import { openSecret } from './kek.ts';
import type { Secret } from './secret.ts';
import { randomBytes } from 'node:crypto';
import { samePinnedRoll, type PinnedRoll } from './pinned-roll.ts';
import { anchorMatches } from './runtime-anchor.ts';
import { acquireStartupAnchors } from './gossip.ts';
import { assertClockNotBehindLog, assertProtocolSupported } from './startup-guards.ts';
import { bodyDigest, checkBallot, paramsDigest, plainParams } from './ballot-verify.ts';
import type { BallotVerdict } from './ballot-verify.ts';
import type { VerifyReply } from './verify-pool.ts';

export const SERVER_VERSION = '0.1.0';
const ZERO32 = '00'.repeat(32);
const CTRL_TYPES: ReadonlySet<EntryType> = new Set<EntryType>([
  'ceremony_start', 'notice', 'election_open', 'election_close', 'roll_commit', 'joint_key', 'key_confirm', 'dkg_complaint', 'audit_close',
  'election_cancel', 'ceremony_abort',
]);

export interface AppendOutcome {
  status: 'included' | 'sequenced';
  receipt: Receipt;
  duplicate: boolean;
  seq: number;
}

interface Validated {
  rec: unknown;
  ballot?: { kid: string; kind: 'cast' | 'spoil'; voter: string; code: string };
  rollKeys?: string[];
}

/** In-memory projection of the log. Rebuilt by replaying stored entries (cheap parsing only, no proof checks). */
export class ElectionState {
  state: ElectionStateName = 'DRAFT';
  phaseSeq: Record<string, number> = {};
  controlSeq = 0;
  manifest: Manifest | undefined;
  manifestRec: MultiSignedRecord<Manifest> | undefined;
  mh: Uint8Array | undefined;
  markers = new Map<string, number>();
  commits: { seq: number; body: CommitBody }[] = [];
  dealings: { seq: number; body: DealingBody }[] = [];
  shares: { seq: number; body: SharesBody }[] = [];
  complaints: { seq: number; body: ComplaintBody }[] = [];
  keyconfs: { seq: number; body: KeyconfBody }[] = [];
  dkgPre: DkgOutcome | undefined;
  dkgError: string | undefined;
  decrypters = new Set<number>();
  params: ElectionParams | undefined;
  rollSet: Set<string> | undefined;
  rollRootHex: string | undefined;
  last = new Map<string, string>();
  casts = new Map<string, number>();
  spoils = new Map<string, number>();
  codeOwner = new Map<string, string>();
  castAlphas = new Set<string>();
  spoilAlphas = new Set<string>();
  spoiledCodes = new Set<string>();
  openSeq: number | undefined;
  closeSeq: number | undefined;
  halts = 0;
  analysis: BallotAnalysis | undefined;
  aggs: Map<string, Map<string, Aggregate>> | undefined;
  aggregateSeq: number | undefined;
  aggregateBody: AggregateBody | undefined;
  admittedSpoils = new Map<string, SpoilRecord>();
  tallyBlocked: string | undefined;
  decShares = new Map<number, { seq: number; set: ShareSet }>();
  tallySeq: number | undefined;
  tallyingSince: number | undefined;
  auditSince: number | undefined;
  lastTransitionAt = 0;
}

function sec(iso: string): number {
  return Date.parse(iso) / 1000;
}

/** Receives committed outbox rows; `close` is called when the runtime is evicted or deleted. */
export interface EventSubscriber {
  event(row: EventRow): void;
  close(): void;
}

/** A verification worker's answer for one ballot; `reply` is undefined when it gave none. */
interface Preverified { reply: VerifyReply | undefined }

export class ElectionRuntime {
  readonly id: string;
  readonly origin: string;
  readonly orgId: string;
  readonly env: Env;
  readonly edb: ElectionDb;
  readonly log: BoardLog;
  readonly st = new ElectionState();
  readonly mutex = new Mutex();
  readonly logPk: Uint8Array;
  readonly srvPk: Uint8Array;
  private readonly srvKeys: { secretKey: Secret<Uint8Array>; publicKey: Uint8Array } | undefined;
  poisoned = false;
  /** Set by gossip / admin integrity checks (QV-18 REQ-053/054): JSON `{code, incident, min_size}`. Persisted in election.quarantine. */
  forcedQuarantine: string | undefined;
  /** Read-only mirror of a verified bundle (QV-18-REQ-033); no signing keys. */
  readonly imported: boolean;
  inUse = 0;
  private readonly subscribers = new Set<EventSubscriber>();
  private alertedQuarantine = false;
  private readonly coordByKid = new Map<string, Uint8Array>();
  private readonly trusteeByKid = new Map<string, { pk: Uint8Array; index: number }>();
  private readonly reg: RegistryRow;
  private readonly tallyDrafts = new Map<string, TallyBody>();
  private signingReady = false;
  private startupCheck: Promise<void> | undefined;
  private freshlyCreated = false;
  private closed = false;

  private constructor(env: Env, reg: RegistryRow, edb: ElectionDb, logSk: Secret<Uint8Array> | undefined, srvSk: Secret<Uint8Array> | undefined) {
    const row = edb.row();
    this.env = env;
    this.reg = reg;
    this.id = row.election_id;
    this.origin = row.origin;
    this.orgId = row.org_id;
    this.imported = row.imported === 1;
    const quarantine = typeof reg.quarantine === 'string' && reg.quarantine.startsWith('{"code":') ? reg.quarantine : row.quarantine;
    this.forcedQuarantine = typeof quarantine === 'string' && quarantine.startsWith('{"code":') ? quarantine : undefined;
    this.edb = edb;
    this.logPk = new Uint8Array(row.log_pk);
    this.srvPk = new Uint8Array(row.srv_pk);
    this.srvKeys = srvSk ? { secretKey: srvSk, publicKey: this.srvPk } : undefined;
    this.log = new BoardLog({
      origin: row.origin, store: edb.store, ...(logSk === undefined ? {} : { secretKey: logSk.unsafeExport() }), publicKey: this.logPk,
      clock: () => env.nowSec(), resolveAuthorKey: (h) => this.resolveAuthor(h), maxClockSkew: 86400,
      canSign: () => this.signaturesAllowed(),
    });
  }

  static async open(env: Env, reg: RegistryRow, freshlyCreated = false, purpose: 'runtime' | 'import-staging' = 'runtime'): Promise<ElectionRuntime> {
    const path = join(env.cfg.dataDir, reg.db_path);
    let edb = purpose === 'import-staging' ? new ElectionDb(path, SERVER_VERSION, { allowMigrations: false }) :
      ElectionDb.openExisting(path, SERVER_VERSION, reg.imported === 1 || reg.state === 'ARCHIVED' || reg.state === 'IMPORTED',
        { forceMigrateOpen: env.cfg.forceMigrateOpen });
    try {
      const create = (): ElectionRuntime => {
        const row = edb.row();
        if (row.election_id !== reg.election_id || row.org_id !== reg.org_id || row.imported !== (reg.imported ?? 0)) throw new Error('election db does not match registry');
        let logSk: Secret<Uint8Array> | undefined;
        let srvSk: Secret<Uint8Array> | undefined;
        if (!edb.readOnly && reg.dek_wrapped && row.log_sk_enc) {
          const dek = openSecret(env.kek.unsafeExport(), reg.dek_wrapped, `dek:${reg.election_id}`);
          logSk = openSecret(dek.unsafeExport(), row.log_sk_enc, 'log_sk');
          if (row.srv_sk_enc) srvSk = openSecret(dek.unsafeExport(), row.srv_sk_enc, 'srv_sk');
        }
        const rt = new ElectionRuntime(env, reg, edb, logSk, srvSk);
        rt.freshlyCreated = freshlyCreated;
        return rt;
      };
      let rt = create();
      const needsRecovery = await rt.replay(!edb.readOnly);
      if (needsRecovery) {
        // Explicit bootstrap maintenance, before the pool publishes a handle. No archive schema upgrade.
        // Reuse full replay so key destruction/projections still precede completion-intent deletion.
        rt.close();
        edb = new ElectionDb(path, SERVER_VERSION, { allowMigrations: false });
        rt = create();
        await rt.replay(true);
      }
      if (rt.imported || rt.st.state === 'ARCHIVED') edb.makeReadOnly();
      await rt.refreshRollbackGuard();
      return rt;
    } catch (e) {
      edb.close();
      throw e;
    }
  }

  /** Named synchronous maintenance never promotes the runtime's stable reader. */
  maintain<T>(reason: ElectionMaintenance, fn: (writer: ElectionDb) => T): T {
    if (this.poisoned || !this.env.control.election(this.id)) throw new ApiError(503, 'LOG_UNAVAILABLE', 'election recovery is required');
    return this.edb.withMaintenance(reason, fn);
  }

  private localAnchorMatches(): boolean {
    return this.imported || anchorMatches(this.env.control.runtimeAnchor(this.id), this.origin, this.logPk, this.log);
  }

  /** Synchronous gate also protects direct BoardLog signing and duplicate receipt paths. */
  /** Whether this election may currently sign and publish (rollback guard passed, not quarantined). */
  maySign(): boolean {
    return this.signaturesAllowed();
  }

  private signaturesAllowed(): boolean {
    try {
      return this.signingReady && !this.poisoned && this.env.control.election(this.id) !== undefined &&
        this.quarantineReason() === undefined && this.localAnchorMatches();
    } catch { this.poisoned = true; return false; }
  }

  private requireSigningReady(): void {
    if (this.poisoned) throw new ApiError(503, 'LOG_UNAVAILABLE', 'election recovery is required');
    if (!this.env.control.election(this.id)) throw notFound('election');
    if (this.quarantineReason() !== undefined || !this.localAnchorMatches()) throw new ApiError(503, 'QUARANTINED', 'log is quarantined; reads still work');
    if (!this.signingReady) throw new ApiError(503, 'LOG_UNAVAILABLE', 'startup checkpoint acquisition is incomplete; reads still work');
  }

  /** Destructive operations must honor the same recovery floor even when they do not produce a signature. */
  assertHealthy(): void {
    this.requireSigningReady();
  }

  /** Called only after the election transaction committed, before events or signed outcomes escape. */
  private persistRuntimeAnchor(): void {
    if (this.imported) return;
    try {
      if (!this.localAnchorMatches()) {
        const floor = this.env.control.runtimeAnchor(this.id);
        this.markQuarantine('ROLLBACK_SUSPECTED', floor?.tree_size ?? 0, 'rollback');
        throw new ApiError(503, 'QUARANTINED', 'stored log does not reproduce its independent runtime anchor');
      }
      const result = this.env.control.raiseRuntimeAnchor(this.id, this.origin, this.logPk, this.log.size, this.log.root());
      if (result === 'conflict' || result === 'older') {
        this.markQuarantine('ROLLBACK_SUSPECTED', this.env.control.runtimeAnchor(this.id)?.tree_size ?? 0, 'rollback');
        throw new ApiError(503, 'QUARANTINED', 'runtime anchor refused a rollback or conflicting head');
      }
    } catch (error) {
      this.poisoned = true; // Committed append/intents remain recoverable, but this handle must expose nothing more.
      if (error instanceof ApiError) throw error;
      throw new ApiError(503, 'LOG_UNAVAILABLE', 'runtime anchor persistence failed; recovery is required');
    }
  }

  /** A bounded startup check may be retried after unavailable peers recover; reads remain usable meanwhile. */
  async refreshRollbackGuard(): Promise<void> {
    if (this.signingReady || this.poisoned || this.quarantineReason() !== undefined) return;
    if (this.startupCheck) return this.startupCheck;
    const work = async (): Promise<void> => {
      if (!this.localAnchorMatches()) {
        const floor = this.env.control.runtimeAnchor(this.id);
        this.markQuarantine('ROLLBACK_SUSPECTED', floor?.tree_size ?? 0, 'rollback');
        return;
      }
      if (!this.imported) this.persistRuntimeAnchor();
      const acquired = this.imported || await acquireStartupAnchors(this.env, this, this.freshlyCreated);
      this.signingReady = acquired && this.quarantineReason() === undefined && this.localAnchorMatches();
    };
    this.startupCheck = work().finally(() => { this.startupCheck = undefined; });
    return this.startupCheck;
  }

  /** Keep authenticated external evidence outside the election DB too; never adopt unauthenticated peer claims. */
  recordExternalAnchor(note: string): void {
    if (this.imported) return;
    const parsed = parseCheckpoint(note);
    if (!parsed.ok || parsed.value.origin !== this.origin || !verifyLogSignature(parsed.value, this.logPk)) return;
    const cp = parsed.value;
    try {
      const result = this.env.control.raiseRuntimeAnchor(this.id, this.origin, this.logPk, cp.size, cp.root);
      if (result === 'conflict') this.markQuarantine('EQUIVOCATION', cp.size, 'equivocation');
      if (cp.size <= this.log.size && !Buffer.from(this.log.root(cp.size)).equals(cp.root)) this.env.control.markRuntimeAnchorConflict(this.id);
    } catch (error) { this.poisoned = true; throw error; }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.poisoned = true;
    this.signingReady = false;
    for (const s of [...this.subscribers]) {
      try {
        s.close();
      } catch {
        /* subscriber teardown must not block eviction */
      }
    }
    this.subscribers.clear();
    this.edb.close();
  }

  // ------------------------------------------------------------------ event outbox (QV-09 §9)

  /** Live subscription for SSE streams. Rows are delivered after their transaction committed. */
  subscribe(s: EventSubscriber): () => void {
    this.subscribers.add(s);
    return () => void this.subscribers.delete(s);
  }

  private record(out: EventRow[], type: string, seq: number | null, data: Record<string, unknown>, db = this.edb): void {
    out.push(db.insertEvent(this.env.nowMs(), type, seq, JSON.stringify(data)));
  }

  private checkpointData(db = this.edb): Record<string, unknown> {
    const w = this.witnessInfo(db);
    return { tree_size: this.log.size, root: b64(this.log.root()), witnessed: w.witnessed, cosigners: w.cosigners, issued_at: toIso(this.env.nowSec()) };
  }

  private quarantineAlert(out: EventRow[], at: number): boolean {
    const q = this.quarantineReason();
    if (q === undefined || this.alertedQuarantine) return false;
    out.push(this.edb.insertEvent(at, 'alert', null, JSON.stringify({ kind: 'quarantine', detail_code: 'LOG_QUARANTINED' })));
    return true;
  }

  /** Resolve one durable append intent with the projection at exactly that sequence. */
  private completeAppendEvents(seq: number, from: ElectionStateName, to = this.st.state): EventRow[] {
    const at = this.edb.appendCompletion(seq);
    if (at === undefined) return [];
    const out: EventRow[] = [];
    let alerted = false;
    this.edb.tx(() => {
      // Version-12 intents already committed their complete outbox, including a possible no-phase append.
      // Legacy default-0 intents retain their original timestamped event reconstruction.
      if (!this.edb.appendEventsCommitted(seq)) {
        if (to !== from) out.push(this.edb.insertEvent(at, 'phase', seq, JSON.stringify({ from, to, seq })));
        alerted = this.quarantineAlert(out, at);
      }
      this.edb.finishAppendCompletion(seq);
    });
    if (alerted) this.alertedQuarantine = true;
    return out;
  }

  /** Hands committed rows to live streams and to the webhook dispatcher. Never throws. */
  private publish(rows: EventRow[]): void {
    if (!this.signaturesAllowed()) return;
    for (const r of rows) {
      for (const s of [...this.subscribers]) {
        try {
          s.event(r);
        } catch {
          this.subscribers.delete(s);
        }
      }
      try {
        this.env.onEvent?.({ electionId: this.id, orgId: this.orgId }, r);
      } catch {
        /* integrations are best effort */
      }
    }
    this.recoverEvents();
  }

  /** Retry forwarding from durable rows, including gaps left by a prior process or failed callback. */
  recoverEvents(): boolean {
    if (!this.signaturesAllowed()) return false;
    try {
      return this.env.recoverEvents?.({ electionId: this.id, orgId: this.orgId }, this.edb) ?? true;
    } catch {
      this.env.logger.event('webhook_bridge', { outcome: 'error', note: 'storage_retry_pending' });
      return false;
    }
  }

  /** Records and publishes events outside an append (cosignatures, alerts). */
  private emitNow(fn: (out: EventRow[], db: ElectionDb) => void): void {
    const out: EventRow[] = [];
    this.maintain('integrity', (db) => db.tx(() => fn(out, db)));
    this.publish(out);
  }

  /** Retention (QV-09 §9): the outbox is dropped 30 days after ARCHIVED. Returns true when it was pruned. */
  pruneEventsIfExpired(): boolean {
    const at = this.env.control.election(this.id)?.archived_at ?? null;
    if (this.st.state !== 'ARCHIVED' || at === null || this.env.nowMs() - at < 30 * 86400_000) return false;
    if (this.edb.eventBounds() === undefined) return false;
    if (this.edb.hasAppendCompletions()) return false; // Complete retained intents before their history can be pruned.
    if (!this.recoverEvents()) return false; // Do not prune a row that was never admitted to the durable bridge.
    this.maintain('retention', (db) => db.pruneEvents());
    return true;
  }

  // ------------------------------------------------------------------ state views

  get db(): DatabaseSync {
    return this.edb.db;
  }
  get manifest(): Manifest | undefined {
    return this.st.manifest;
  }

  /** Complete membership source. An unpublished/missing pinned list is never an approved-voter subset. */
  canonicalRollKeys(): readonly string[] {
    const pinned = this.edb.pinnedRoll();
    if (pinned !== undefined) {
      if (this.manifest !== undefined) this.bindPinnedManifest(pinned, this.manifest);
      return pinned.keys;
    }
    if (this.st.rollSet !== undefined) return [...this.st.rollSet].sort();
    if (this.manifest?.roll.root !== undefined) throw new ApiError(503, 'PINNED_ROLL_UNAVAILABLE', 'the complete pinned roll must be attached by an organizer');
    return this.edb.approvedKeysHex();
  }

  private bindPinnedManifest(pinned: PinnedRoll, manifest: Manifest): void {
    if (manifest.roll.root !== pinned.root || manifest.roll.size !== pinned.size) {
      throw new ApiError(422, 'PINNED_ROLL_MISMATCH', 'pinned_roll does not match the signed manifest roll.root and roll.size');
    }
  }

  /** Called while holding the runtime mutex, after invitation/PoP checks and before any enrollment mutation. */
  requireRegistrationMember(pk: Uint8Array): void {
    const pinned = this.edb.pinnedRoll();
    if (pinned === undefined) {
      if (this.manifest?.roll.root !== undefined) throw new ApiError(503, 'PINNED_ROLL_UNAVAILABLE', 'the complete pinned roll must be attached before registration');
      return;
    }
    if (this.manifest !== undefined) this.bindPinnedManifest(pinned, this.manifest);
    if (!pinned.keys.includes(bytesToHex(pk))) throw new ApiError(403, 'VOTER_NOT_ON_PINNED_ROLL', 'the voter key is not a member of this election\'s pinned roll');
  }

  /** Repair a historical active pinned election without changing its signed bytes or registration facts. */
  async attachPinnedRoll(pinned: PinnedRoll, committed?: (db: ElectionDb) => void): Promise<void> {
    return this.mutex.run(async () => {
      if (this.poisoned) throw new ApiError(503, 'LOG_UNAVAILABLE', 'election recovery is required');
      if (this.imported) throw new ApiError(503, 'LOG_UNAVAILABLE', 'imported elections are read-only');
      const old = this.edb.pinnedRoll();
      if (old !== undefined && !samePinnedRoll(old, pinned)) throw new ApiError(409, 'PINNED_ROLL_IMMUTABLE', 'the pinned roll is already attached and cannot be replaced');
      if (old === undefined) {
        if (this.terminal) throw wrongPhase('a pinned roll can only be attached to an active election');
        if (this.manifest === undefined && this.st.state !== 'DRAFT') throw wrongPhase('a pinned roll requires a draft or a published pinned manifest');
      }
      if (this.manifest !== undefined) this.bindPinnedManifest(pinned, this.manifest);
      if (this.st.rollSet !== undefined && (this.st.rollSet.size !== pinned.size || pinned.keys.some((key) => !this.st.rollSet!.has(key)))) {
        throw new ApiError(422, 'PINNED_ROLL_MISMATCH', 'pinned_roll differs from the already committed membership');
      }
      // A terminal retry may journal an already attached identical roll, but cannot attach a new one.
      this.maintain('management', (db) => db.tx(() => { db.attachPinnedRoll(pinned); committed?.(db); }));
    });
  }
  get state(): ElectionStateName {
    if (this.imported) return 'IMPORTED';
    return effectiveState(this.st.state, this.st.tallyingSince, this.env.nowSec(), this.env.cfg.stalledMaxSec);
  }
  /** Lifecycle state as the election's own log replays it; the registry is a projection that can lag it after a crash. */
  get logState(): ElectionStateName {
    return this.imported ? 'IMPORTED' : this.st.state;
  }
  get terminal(): boolean {
    return this.imported || TERMINAL.has(this.st.state);
  }

  witnessPolicy() {
    const bb = this.st.manifest?.bb;
    if (bb?.witnesses !== undefined) return {
      witnesses: bb.witnesses.map((w) => ({ name: w.name, alg: 'ed25519' as const, publicKey: hexToBytes(w.pk, 32) })),
      quorum: bb.witness_quorum, noneAcknowledged: bb.witness_quorum === 0,
    };
    return this.env.witnessPolicy(bb?.witness_quorum ?? 0);
  }

  /** Latest checkpoint, with cosignature status against the manifest's witness quorum. */
  witnessInfo(db = this.edb): { required: number; have: number; witnessed: boolean; cosigners: string[]; size: number } {
    const policy = this.witnessPolicy();
    const cp = db.store.latestCheckpoint();
    if (!cp) return { required: policy.quorum, have: 0, witnessed: false, cosigners: [], size: 0 };
    const p = parseCheckpoint(cp.note);
    if (!p.ok) return { required: policy.quorum, have: 0, witnessed: false, cosigners: [], size: cp.size };
    const ws = witnessStatus(p.value, policy);
    return { required: policy.quorum, have: ws.valid.size, witnessed: policy.quorum > 0 && ws.witnessed, cosigners: [...ws.valid.keys()], size: cp.size };
  }

  /** Is there a quorum-witnessed checkpoint with size in [lo, hi]? Quorum 0 is trivially satisfied. */
  private witnessedWithin(lo: number, hi: number): boolean {
    const policy = this.witnessPolicy();
    if (policy.quorum === 0) return true;
    for (const cp of this.edb.store.listCheckpoints()) {
      if (cp.size < lo || cp.size > hi) continue;
      const p = parseCheckpoint(cp.note);
      if (p.ok && witnessStatus(p.value, policy).witnessed) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ author resolution (board AuthorKeyResolver)

  private resolveAuthor(h: EntryHeader): Uint8Array | undefined {
    const kid = b64u(h.author);
    switch (h.type) {
      case 'manifest': {
        const k = this.env.control.keyById(kid);
        return k && k.org_id === this.orgId && k.role !== 'instance_admin' ? new Uint8Array(k.pk) : undefined;
      }
      case 'ceremony_start': case 'joint_key': case 'roll_commit': case 'election_open': case 'election_close': case 'notice':
      case 'tally_result': case 'audit_close': case 'election_cancel': case 'ceremony_abort':
        return this.coordByKid.get(kid);
      case 'dkg_round1': case 'dkg_round2': case 'dkg_complaint': case 'key_confirm': case 'decryption_share':
        return this.trusteeByKid.get(kid)?.pk;
      case 'ballot': case 'ballot_audit': {
        const v = this.edb.voter(kid);
        return v && (v.status === 'approved' || v.status === 'committed') ? new Uint8Array(v.pk) : undefined;
      }
      case 'tally_aggregate':
        return kid === b64u(authorKeyId('ed25519', this.srvPk)) ? this.srvPk : undefined;
      default:
        return undefined;
    }
  }

  private indexManifestKeys(m: Manifest): void {
    for (const k of m.coordinator.keys) {
      const pk = hexToBytes(k, 32);
      this.coordByKid.set(b64u(authorKeyId('ed25519', pk)), pk);
    }
    for (const t of m.trustees) {
      const pk = hexToBytes(t.sign_pk, 32);
      this.trusteeByKid.set(b64u(authorKeyId('ed25519', pk)), { pk, index: t.index });
    }
  }

  // ------------------------------------------------------------------ replay (projection rebuild from the stored log)

  private async replay(persist: boolean): Promise<boolean> {
    const completions: { seq: number; from: ElectionStateName; to: ElectionStateName }[] = [];
    let from = 0;
    for (;;) {
      const page = this.edb.entries(from, 500);
      for (const r of page.rows) {
        if (r.body === null) throw new Error(`entry ${r.seq} is redacted; election cannot be replayed`);
        let rec: unknown;
        try {
          rec = parseQvJson(r.body);
        } catch {
          throw new Error(`stored entry ${r.seq} does not parse`);
        }
        const h = decodeHeader(r.headerBytes);
        if (!h.ok) throw new Error(`stored entry ${r.seq} has a bad header`);
        const fromState = this.st.state;
        await this.apply(r.seq, h.value.type, rec, r.sequencedAt, persist);
        // Finish archive key destruction before deleting the intent that causes startup to reopen this election.
        if (persist && h.value.type === 'audit_close') this.finalizeArchive();
        // Preserve each sequence's transition, but retain its intent until the final projections are durable.
        // Syncing historical intermediate states would rewind registry lifecycle fields during replay.
        if (this.edb.appendCompletion(r.seq) !== undefined) completions.push({ seq: r.seq, from: fromState, to: this.st.state });
      }
      if (!page.more) break;
      from = (page.rows.at(-1)?.seq ?? from) + 1;
    }
    const pinned = this.edb.pinnedRoll();
    if (pinned !== undefined && this.manifest !== undefined) this.bindPinnedManifest(pinned, this.manifest);
    if (!persist) {
      const row = this.edb.row(), registry = this.env.control.election(this.id);
      const projection = this.edb.db.prepare('SELECT phase_seq,tree_size FROM election').get()!;
      const shown = this.imported ? 'IMPORTED' : this.st.state;
      const board = this.log.status.state === 'quarantine' ? this.log.status.reason : null;
      return completions.length > 0 || row.state !== shown || (registry !== undefined && registry.state !== shown) ||
        projection['phase_seq'] !== JSON.stringify(this.st.phaseSeq) || projection['tree_size'] !== this.log.size ||
        (this.manifest !== undefined && row.title !== this.manifest.title) ||
        (this.forcedQuarantine === undefined && row.quarantine !== board) ||
        (registry !== undefined && (registry.quarantine ?? null) !== (this.forcedQuarantine ?? board)) ||
        ((this.imported || this.st.state === 'ARCHIVED') && !this.edb.store.isReadOnly()) ||
        (this.st.state === 'ARCHIVED' && (row.log_sk_enc !== null || row.srv_sk_enc !== null));
    }
    if (this.imported && !this.edb.store.isReadOnly()) this.edb.store.setReadOnly(true);
    this.syncQuarantineFlags();
    this.syncState();
    // Only explicit intents permit recovery. A second crash cannot strand stale projections without an intent.
    // Each event/intent transaction remains atomic; already completed or pruned events are never regenerated.
    for (const completion of completions) this.completeAppendEvents(completion.seq, completion.from, completion.to);
    return false;
  }

  private syncState(): void {
    const shown: ElectionStateName = this.imported ? 'IMPORTED' : this.st.state;
    this.edb.setState(shown, this.st.phaseSeq, this.log.size);
    this.syncRegistryState();
  }

  private syncRegistryState(): void {
    const shown: ElectionStateName = this.imported ? 'IMPORTED' : this.st.state;
    const reg = this.env.control.election(this.id);
    if (reg && reg.state !== shown) this.env.control.setState(this.id, shown, this.st.manifest?.title);
  }

  /** Mirrors the board's own quarantine and the forced one into election.quarantine and the registry flag (admin status). */
  private syncQuarantineFlags(): void {
    const board = this.log.status.state === 'quarantine' ? this.log.status.reason : undefined;
    const stored = this.edb.row().quarantine;
    if (this.forcedQuarantine === undefined) {
      if (board !== undefined) this.edb.setQuarantine(board);
      else if (stored !== null) this.edb.setQuarantine(null);
    }
    this.env.control.setQuarantineFlag(this.id, this.forcedQuarantine ?? board ?? null);
  }

  /**
   * Fail-closed integrity stop (QV-18 REQ-053/054, §9.6): no more appends or signing, reads continue. Persisted, so it survives
   * restarts and can be lifted only through the admin clear endpoint. Returns the incident id.
   */
  markQuarantine(code: string, minSize: number, alertKind: string): string {
    const prev = this.forcedQuarantine === undefined ? undefined : (JSON.parse(this.forcedQuarantine) as { incident: string; min_size: number });
    const incident = prev?.incident ?? `inc_${b64u(randomBytes(9))}`;
    const min = Math.max(prev?.min_size ?? 0, minSize);
    const first = this.forcedQuarantine === undefined;
    const forced = JSON.stringify({ code, incident, min_size: min });
    this.forcedQuarantine = forced;
    this.maintain('integrity', (db) => {
      db.setQuarantine(forced);
      this.env.control.setQuarantineFlag(this.id, forced);
      if (first) this.emitNow((out, writer) => this.record(out, 'alert', null, { kind: alertKind, detail_code: code }, writer));
    });
    return incident;
  }

  /** Public `alert` event (SSE / webhooks) that leaves the log's state unchanged. */
  raiseAlert(kind: string, code: string): void {
    this.emitNow((out, db) => this.record(out, 'alert', null, { kind, detail_code: code }, db));
  }

  /** Lifts a forced quarantine (admin endpoint only). */
  clearForcedQuarantine(committed?: (db: ElectionDb) => void): void {
    if (!this.localAnchorMatches()) throw new ApiError(409, 'STATE_CONFLICT', 'restore the log history recorded by the independent runtime anchor before clearing quarantine');
    this.persistRuntimeAnchor(); // Legacy quarantines may predate migration 8; clearing must not enable unanchored receipts.
    const out: EventRow[] = [];
    try {
      this.maintain('integrity', (db) => db.tx(() => {
        db.setQuarantine(null);
        this.record(out, 'alert', null, { kind: 'quarantine_cleared', detail_code: 'ADMIN_CLEARED' }, db);
        committed?.(db);
      }));
    } catch (error) {
      this.poisoned = true; // Reopen from durable state even when completion failed after COMMIT.
      throw error;
    }
    this.forcedQuarantine = undefined;
    this.signingReady = true; // Admin clear has already rechecked independent witness evidence.
    this.env.control.setQuarantineFlag(this.id, null);
    this.publish(out);
  }

  private projectedPhase(type: EntryType, rec: unknown, seq: number): {
    state: ElectionStateName; phaseSeq: Record<string, number>; event: LifecycleEvent['t'] | undefined;
  } {
    const event = lifecycleEventForEntry(type, rec);
    if (event === undefined) return { state: this.st.state, phaseSeq: this.st.phaseSeq, event };
    const next = transition(this.st.state, event);
    if (next === undefined) throw new Error(`lifecycle: ${event} not valid in ${this.st.state}`);
    return { state: next, phaseSeq: { ...this.st.phaseSeq,
      [event === 'election_open' ? 'open' : event === 'election_close' ? 'close' : event]: seq }, event };
  }

  private fire(type: EntryType, rec: unknown, seq: number, at: number): void {
    const next = this.projectedPhase(type, rec, seq);
    if (next.event === undefined) throw new Error('lifecycle: entry has no transition');
    this.st.state = next.state;
    this.st.lastTransitionAt = at;
    this.st.phaseSeq = next.phaseSeq;
  }

  /** Applies an already-admitted entry to the in-memory projection. */
  private async apply(seq: number, type: EntryType, rec: unknown, at: number, persist = true): Promise<void> {
    const st = this.st;
    if ((rec as { body?: { type?: string } })?.body?.type === 'control') {
      const r = rec as MultiSignedRecord<ControlBody>;
      if (!st.manifest || !st.mh || checkControlRecord(r) !== null || CONTROL_ENTRY[r.body.action] !== type ||
          !verifyMultiSig(st.mh, r, st.manifest.coordinator.keys, st.manifest.coordinator.m)) {
        throw new Error('stored control record failed authentication');
      }
      const next = advanceControlSeq(st.controlSeq, r.body);
      if (!next.ok) throw new Error('stored control record has an invalid control sequence');
      st.controlSeq = next.value;
    }
    switch (type) {
      case 'manifest': {
        const r = rec as MultiSignedRecord<Manifest>;
        st.manifestRec = r;
        st.manifest = r.body;
        st.mh = manifestHash(r.body);
        this.indexManifestKeys(r.body);
        this.fire(type, rec, seq, at);
        if (persist) this.edb.setTitle(r.body.title);
        break;
      }
      case 'ceremony_start':
        st.markers.set('dkg-open', seq);
        this.fire(type, rec, seq, at);
        break;
      case 'notice': {
        const b = (rec as { body: { type: string; name?: string; action?: string } }).body;
        if (b.type === 'marker') {
          st.markers.set(b.name!, seq);
          if (b.name === 'dkg-r3-close') await this.computeDkgPre();
        } else if (b.type === 'control') {
          const a = b.action;
          if (a === 'pause') {
            this.fire(type, rec, seq, at);
            st.halts++;
          } else if (a === 'resume') this.fire(type, rec, seq, at);
          else if (a === 'invalidate') this.fire(type, rec, seq, at);
        }
        break;
      }
      case 'dkg_round1': {
        const r = rec as SignedRecord<CommitBody | DealingBody>;
        if (r.body.type === 'dkg-commit') st.commits.push({ seq, body: r.body });
        else st.dealings.push({ seq, body: r.body as DealingBody });
        break;
      }
      case 'dkg_round2':
        st.shares.push({ seq, body: (rec as SignedRecord<SharesBody>).body });
        break;
      case 'dkg_complaint':
        st.complaints.push({ seq, body: (rec as SignedRecord<ComplaintBody>).body });
        break;
      case 'key_confirm': {
        const b = (rec as SignedRecord<KeyconfBody>).body;
        st.keyconfs.push({ seq, body: b });
        const Yj = st.dkgPre?.Y.get(b.j);
        if (Yj !== undefined && verifyKeyconf(st.dkgPre!.ctx, Yj, b)) st.decrypters.add(b.j);
        break;
      }
      case 'joint_key': {
        st.markers.set('dkg-final', seq);
        const d = st.dkgPre;
        if (d === undefined || st.manifest === undefined || st.mh === undefined) throw new Error('joint_key without DKG outcome');
        st.params = { manifest: st.manifest, mh: st.mh, K: d.K, ctx: d.ctx };
        this.fire(type, rec, seq, at);
        break;
      }
      case 'roll_commit': {
        // New pinned elections have a complete immutable list. Historical committed
        // elections can recover only their actual committed membership, never a subset
        // of registrations. This is replay, not re-admission under a new wire policy.
        const pinned = this.edb.pinnedRoll();
        const keys = pinned?.keys ?? this.edb.committedKeysHex();
        const body = (rec as MultiSignedRecord<RollCommitBody>).body;
        const root = rollRoot(keys);
        if (!root.ok || bytesToHex(root.value) !== body.root || keys.length !== body.size) throw new Error('stored committed membership differs from roll_commit');
        if (st.manifest?.roll.root !== undefined && (st.manifest.roll.root !== body.root || st.manifest.roll.size !== body.size)) throw new Error('stored roll_commit differs from pinned manifest');
        if (pinned !== undefined && st.manifest !== undefined) this.bindPinnedManifest(pinned, st.manifest);
        st.rollSet = new Set(keys);
        st.rollRootHex = body.root;
        this.fire(type, rec, seq, at);
        break;
      }
      case 'election_open':
        st.openSeq = seq;
        this.fire(type, rec, seq, at);
        break;
      case 'ballot': case 'ballot_audit': {
        const env = rec as CastEnvelope | SpoilEnvelope;
        const voter = env.body.voter;
        const code = bytesToHex(ballotCode(st.params!.ctx, env.body));
        if (env.intent === 'cast') {
          collectAlphas(env.body, st.castAlphas);
          st.last.set(voter, code);
          st.casts.set(voter, (st.casts.get(voter) ?? 0) + 1);
          if (!st.codeOwner.has(code)) st.codeOwner.set(code, voter);
        } else {
          collectAlphas(env.body, st.spoilAlphas);
          st.spoils.set(voter, (st.spoils.get(voter) ?? 0) + 1);
          st.spoiledCodes.add(code);
          if (!st.admittedSpoils.has(code)) st.admittedSpoils.set(code, { seq, code, voter, env });
        }
        break;
      }
      case 'election_close':
        st.closeSeq = seq;
        this.fire(type, rec, seq, at);
        break;
      case 'tally_aggregate': {
        const b = (rec as SignedRecord<AggregateBody>).body;
        st.aggregateBody = b;
        st.aggs = new Map();
        for (const a of b.aggregates) {
          let contest = st.aggs.get(a.contest);
          if (!contest) st.aggs.set(a.contest, contest = new Map());
          contest.set(a.option, { A: pointFromBytes(hexToBytes(a.A, 32)), B: pointFromBytes(hexToBytes(a.B, 32)) });
        }
        st.aggregateSeq = seq;
        st.tallyingSince = at;
        this.fire(type, rec, seq, at);
        break;
      }
      case 'decryption_share': {
        const b = (rec as SignedRecord<DecSharesBody>).body;
        const set: ShareSet = new Map();
        for (const s of b.shares) {
          const p = shareFromHex(s);
          if (p.ok) set.set(shareKey(s.contest, s.opt), p.value);
        }
        st.decShares.set(b.j, { seq, set });
        this.tallyDrafts.clear();
        break;
      }
      case 'tally_result':
        st.tallySeq = seq;
        st.auditSince = at;
        this.fire(type, rec, seq, at);
        break;
      case 'audit_close':
        this.fire(type, rec, seq, at);
        break;
      case 'election_cancel':
        this.fire(type, rec, seq, at);
        break;
      case 'ceremony_abort':
        this.fire(type, rec, seq, at);
        break;
      default:
        break;
    }
  }

  private async computeDkgPre(): Promise<void> {
    const st = this.st;
    if (st.manifest === undefined || st.mh === undefined) return;
    const g = (n: string): number => st.markers.get(n) ?? -1;
    const r = await adjudicateDkg({
      mh: st.mh, n: st.manifest.n, t: st.manifest.t,
      markers: { 'dkg-open': g('dkg-open'), 'dkg-r1-open': g('dkg-r1-open'), 'dkg-r1-close': g('dkg-r1-close'), 'dkg-r2-close': g('dkg-r2-close'), 'dkg-r3-close': g('dkg-r3-close'), 'dkg-final': Number.MAX_SAFE_INTEGER },
      commits: st.commits, dealings: st.dealings, shares: st.shares, complaints: st.complaints,
    });
    if (r.ok) {
      st.dkgPre = r.value;
      st.dkgError = undefined;
    } else st.dkgError = `${r.error}${r.detail ? `: ${r.detail}` : ''}`;
  }

  /** Number of contiguous DKG markers present (0..6). */
  private dkgStep(): number {
    let n = 0;
    for (const m of DKG_STEP_MARKERS) {
      if (this.st.markers.has(m)) n++;
      else break;
    }
    return n;
  }

  // ------------------------------------------------------------------ admission pipeline (QV-29 §6.1)

  private sizeCap(type: EntryType): number {
    const cfg = this.env.cfg;
    // The QV-18 §5.2 cap that verifiers apply; two of them grow with the number of trustees.
    const cap = maxBody(type, this.st.manifest?.n ?? 1);
    if (type === 'ballot' || type === 'ballot_audit') return Math.min(cap, cfg.maxBallotBytes);
    if (CTRL_TYPES.has(type)) return Math.min(cap, cfg.maxControlEntryBytes);
    return cap;
  }

  /** The board returns its refusals. A throw means it could not sign or store: the transaction rolls back, so nothing is appended. */
  private logged<T>(step: () => T): T {
    try { return step(); }
    catch (e) {
      this.env.logger.event('internal_error', { route: 'append', error_code: (e as Error)?.name ?? 'Error', outcome: 'error' });
      throw new ApiError(503, 'LOG_UNAVAILABLE', 'the log could not take this entry; nothing was appended');
    }
  }

  private mapBoardErr(code: string, message: string): ApiError {
    switch (code) {
      case 'QV_BOARD_TOO_LARGE': return new ApiError(413, 'ENTRY_TOO_LARGE', message);
      case 'QV_BOARD_MALFORMED': return new ApiError(400, 'MALFORMED_ENTRY', message);
      case 'QV_BOARD_AUTHOR_UNRESOLVED': return new ApiError(403, 'AUTHOR_NOT_AUTHORIZED', 'author key is not authorized for this entry type');
      case 'QV_BOARD_BAD_SIGNATURE': return new ApiError(401, 'BAD_SIGNATURE', message);
      case 'QV_BOARD_NONCE_REUSE': return conflict('author nonce reused with a different entry', 'NONCE_REUSE');
      case 'QV_BOARD_GRAMMAR': return wrongPhase(message);
      case 'QV_BOARD_QUARANTINE': return new ApiError(503, 'QUARANTINED', 'log is quarantined; reads still work');
      case 'QV_BOARD_READ_ONLY': return new ApiError(503, 'LOG_UNAVAILABLE', 'log is read-only');
      case 'QV_BOARD_CLOCK_SKEW': return invalid('CLOCK_SKEW', message);
      default: return invalid(code.replace(/^QV_BOARD_/, ''), message);
    }
  }

  /** Steps 1-6 of the pipeline: no proof verification happens here. Returns the decoded header or a duplicate outcome. */
  private precheck(headerBytes: Uint8Array, body: Uint8Array, internal: boolean): { header: EntryHeader } | { dup: AppendOutcome } {
    const d = decodeHeader(headerBytes);
    if (!d.ok) throw this.mapBoardErr(d.error.code, d.error.message);
    const h = d.value;
    if (h.origin !== this.origin) throw invalid('ORIGIN_MISMATCH', 'entry is bound to a different election');
    if (body.length > this.sizeCap(h.type) || h.bodyLen > this.sizeCap(h.type)) throw new ApiError(413, 'ENTRY_TOO_LARGE', `body exceeds the ${this.sizeCap(h.type)} byte limit for ${h.type}`);
    // idempotent replay of identical bytes returns the original receipt (QV-09 §4.4)
    const prior = this.edb.store.findByNonce(nonceKey(toHex(h.author), h.type, toHex(h.authorNonce)));
    if (prior !== undefined) {
      const e = this.edb.store.getEntry(prior);
      if (e && Buffer.compare(Buffer.from(e.headerBytes), Buffer.from(headerBytes)) === 0) return { dup: this.outcomeFor(prior, true) };
      throw conflict('author nonce reused with a different entry', 'NONCE_REUSE');
    }
    const c = checkEntry(headerBytes, body, this.origin, (x) => this.resolveAuthor(x), this.log.size);
    if (!c.ok) throw this.mapBoardErr(c.error.code, c.error.message);
    if (!internal) {
      const kid = b64u(h.author);
      const t = this.env.limiter.take(`wk:${this.id}:${kid}`, this.env.cfg.rate.writeKey);
      if (!t.ok) {
        this.env.logger.limitHit('writeKey');
        throw new ApiError(429, 'RATE_LIMITED', 'too many submissions for this key', { retryAfter: t.retryAfterSec });
      }
      if (h.type === 'ballot' || h.type === 'ballot_audit') {
        const cfg = this.env.cfg;
        const iv = this.env.limiter.take(`bi:${this.id}:${kid}`, { limit: 1, windowSec: cfg.minBallotIntervalSec, burst: 1 });
        const hr = this.env.limiter.take(`bh:${this.id}:${kid}`, { limit: cfg.maxBallotAttemptsPerHour, windowSec: 3600 });
        if (!iv.ok || !hr.ok) {
          this.env.logger.limitHit('ballotKey');
          throw new ApiError(429, 'RATE_LIMITED', 'ballot submissions from this key are too frequent', { retryAfter: Math.max(iv.retryAfterSec, hr.retryAfterSec) });
        }
      }
    }
    this.checkPhase(h.type);
    return { header: h };
  }

  private checkPhase(type: EntryType): void {
    if (this.quarantineReason() !== undefined) throw new ApiError(503, 'QUARANTINED', 'log is quarantined; reads still work');
    assertProtocolSupported(this.manifest);
    const s = this.state;
    if (!typeAllowed(s, type)) throw wrongPhase(`${type} is not accepted while the election is ${s}`);
  }

  outcomeFor(seq: number, duplicate: boolean): AppendOutcome {
    this.requireSigningReady();
    const r = this.log.getReceipt(seq);
    if (!r.ok && (r.error.code === 'QV_BOARD_READ_ONLY' || r.error.code === 'QV_BOARD_QUARANTINE')) throw this.mapBoardErr(r.error.code, r.error.message);
    if (!r.ok) throw new ApiError(500, 'INTERNAL', 'receipt unavailable');
    return { status: r.value.inclusion ? 'included' : 'sequenced', receipt: r.value, duplicate, seq };
  }

  /** Public entry point for POST log/entries. */
  async append(headerBytes: Uint8Array, body: Uint8Array): Promise<AppendOutcome> {
    await this.refreshRollbackGuard();
    this.requireSigningReady();
    const pre = this.precheck(headerBytes, body, false);
    if ('dup' in pre) return pre.dup;
    return this.admitted(async () => {
      // Proofs of one ballot are checked off thread while others are sequenced; the result is judged under the lock.
      const reply = this.preverify(pre.header, body);
      if (reply === undefined) {
        // Everything else (a pause, a cancel, a voter's own replacement ballot) stays behind the ballots that came first.
        await Promise.allSettled([...this.checking]);
        return this.mutex.run(() => this.processLocked(headerBytes, body));
      }
      const work = reply.then((r) => this.mutex.run(() => this.processLocked(headerBytes, body, { reply: r })));
      this.checking.add(work);
      try { return await work; }
      finally { this.checking.delete(work); }
    });
  }

  /** Ballots with a verification worker, until they are appended or refused. */
  private readonly checking = new Set<Promise<AppendOutcome>>();

  private queued<T>(fn: () => Promise<T>): Promise<T> {
    return this.admitted(() => this.mutex.run(fn));
  }

  /** Bounds appends waiting for a verification worker or the lock; the same count drives load shedding. */
  private async admitted<T>(work: () => Promise<T>): Promise<T> {
    const env = this.env;
    if (env.inflight.n >= env.cfg.maxVerifyQueue) throw new ApiError(503, 'BUSY', 'verification queue is full', { retryAfter: 2 });
    env.inflight.n++;
    this.inUse++; // not evictable while its handle is awaited
    try {
      return await work();
    } finally {
      this.inUse--;
      env.inflight.n--;
    }
  }

  /**
   * Starts off-thread verification for a ballot that passes the state checks now; they all run again under the lock.
   * A ballot that fails them is not sent (proofs last, QV-29-REQ-001) and takes the inline path.
   */
  private preverify(h: EntryHeader, body: Uint8Array): Promise<VerifyReply | undefined> | undefined {
    const verifier = this.env.verifier;
    if (!verifier || (h.type !== 'ballot' && h.type !== 'ballot_audit') || !this.st.params) return undefined;
    try { this.screenBallot(h, this.jsonBody(body)); }
    catch { return undefined; }
    return verifier.verify(plainParams(this.st.params), body);
  }

  /** The off-thread verdict counts only when it answers for these exact bytes and parameters; anything else refuses. */
  private judged(checked: Preverified, body: Uint8Array): BallotVerdict {
    const r = checked.reply;
    if (!r || r.body !== bodyDigest(body) || r.params !== paramsDigest(plainParams(this.st.params!))) {
      throw new ApiError(503, 'BUSY', 'ballot verification did not complete; nothing was appended', { retryAfter: 2 });
    }
    return r.verdict;
  }

  private async processLocked(headerBytes: Uint8Array, body: Uint8Array, checked?: Preverified): Promise<AppendOutcome> {
    this.requireSigningReady();
    const pre = this.precheck(headerBytes, body, true); // re-check under the lock (state may have moved)
    if ('dup' in pre) return pre.dup;
    const h = pre.header;
    assertClockNotBehindLog(this.log.size === 0 ? undefined : this.edb.store.getEntry(this.log.size - 1)?.sequencedAt, this.env.nowSec());
    this.guards(body);
    const v = await this.validate(h, body, checked);
    this.gates(h);
    const at = this.env.nowSec();
    const seq = this.log.size;
    let receipt: Receipt | undefined;
    const evs: EventRow[] = [];
    const from = this.st.state;
    let alerted = false;
    try {
      this.edb.tx(() => {
        const next = this.projectedPhase(h.type, v.rec, seq);
        const r = this.logged(() => this.log.append(headerBytes, body));
        if (!r.ok) throw this.mapBoardErr(r.error.code, r.error.message);
        receipt = r.value.receipt;
        this.project(h, seq, v);
        this.edb.setState(next.state, next.phaseSeq, this.log.size);
        const cp = this.logged(() => this.log.checkpoint());
        if (!cp.ok) throw this.mapBoardErr(cp.error.code, cp.error.message);
        // entry events carry no bodies (QV-09 §9); written atomically with the append
        this.record(evs, 'entry', seq, { seq, type: h.type, author: b64u(h.author), leaf_hash: b64u(r.value.receipt.leafHash) });
        this.record(evs, 'checkpoint', seq, this.checkpointData());
        const completedAt = this.env.nowMs();
        if (next.state !== from) evs.push(this.edb.insertEvent(completedAt, 'phase', seq, JSON.stringify({ from, to: next.state, seq })));
        alerted = this.quarantineAlert(evs, completedAt);
        this.edb.queueAppendCompletion(seq, completedAt, true);
      });
    } catch (e) {
      // A failed return can follow COMMIT too. Reopen before exposing an outcome whose anchor/projection completion is unknown.
      if (receipt !== undefined || this.log.size !== this.edb.store.size()) this.poisoned = true;
      throw e;
    }
    this.persistRuntimeAnchor();
    if (alerted) this.alertedQuarantine = true;
    try {
      await this.apply(seq, h.type, v.rec, at, false); // Durable state/title already share the append transaction.
      if (h.type === 'audit_close') this.finalizeArchive();
      this.syncRegistryState();
    } catch (error) {
      // Committed phase rows must not escape through a cached handle before archive/registry recovery finishes.
      this.poisoned = true;
      throw error;
    }
    try {
      evs.push(...this.completeAppendEvents(seq, from)); // Never publish rows whose transaction rolled back (their IDs can be reused).
    } catch {
      this.env.logger.event('append_events', { outcome: 'error', note: 'completion_pending' });
    }
    this.publish(evs);
    this.env.stats.appended++;
    this.env.logger.event('append', { seq, entry_type: h.type, outcome: 'ok', tree_size: seq + 1 }, h.type === 'ballot' || h.type === 'ballot_audit');
    const out = this.outcomeFor(seq, false);
    if (h.type === 'election_close') {
      // QV-01-REQ-006: the close is durable and must be reported as such. A failed aggregate append changed nothing and
      // is retried by the pool's periodic tick.
      try { await this.maybeAggregateLocked(); }
      catch { this.env.logger.event('tally_aggregate', { outcome: 'error', note: 'retry_pending' }); }
    }
    if (this.st.state === 'ARCHIVED') {
      try { this.edb.makeReadOnly(); }
      catch (error) { this.close(); throw error; } // Never cache a writable archive after failed reader acquisition.
    }
    return out;
  }

  private guards(body: Uint8Array): void {
    const cfg = this.env.cfg;
    if (this.edb.totalBodyBytes() + body.length > cfg.maxLogBytes) throw new ApiError(507, 'LOG_FULL', 'per-election log size cap reached');
    if (cfg.minFreeBytes > 0) {
      try {
        const fs = statfsSync(cfg.dataDir, { bigint: true });
        // QV-29 §6.6: retain a 5% reserve as well as QV-28's configured byte floor.
        // Integer products preserve the strict boundary even on very large filesystems.
        if (fs.bavail * fs.bsize < BigInt(Math.ceil(cfg.minFreeBytes)) || fs.bavail * 20n < fs.blocks) {
          throw new ApiError(507, 'LOG_FULL', 'insufficient free disk space; reads continue');
        }
      } catch (e) {
        if (e instanceof ApiError) throw e;
      }
    }
  }

  private gates(h: EntryHeader): void {
    const st = this.st;
    if (h.type === 'election_open') {
      const rc = st.phaseSeq['roll_commit'];
      if (rc !== undefined && !this.witnessedWithin(rc + 1, this.log.size)) {
        throw new ApiError(409, 'WITNESS_QUORUM_REQUIRED', 'latest checkpoint covering roll_commit is not witnessed by a quorum', { retryAfter: 5 });
      }
    }
  }

  private project(h: EntryHeader, seq: number, v: Validated): void {
    if (h.type === 'manifest') this.edb.setTitle((v.rec as MultiSignedRecord<Manifest>).body.title);
    if (h.type === 'roll_commit' && v.rollKeys) this.edb.commitRoll(v.rollKeys);
    if (v.ballot) {
      const e = this.edb.store.getEntry(seq)!;
      this.edb.recordBallot(seq, v.ballot.kid, v.ballot.kind, e.leafHash);
    }
  }

  // ------------------------------------------------------------------ type-specific validation (proofs LAST)

  private jsonBody(body: Uint8Array): unknown {
    let v: unknown;
    try {
      v = parseQvJson(body);
    } catch {
      throw invalid('E_PARSE', 'body is not valid QV-JSON');
    }
    const canon = jcs(v);
    if (canon.length !== body.length || Buffer.compare(Buffer.from(canon), Buffer.from(body)) !== 0) throw invalid('E_NONCANONICAL', 'body is not the canonical (JCS) serialization');
    return v;
  }

  private schema(sch: Parameters<typeof check>[0], v: unknown): void {
    const e = check(sch, v);
    if (e !== null) throw invalid('E_SCHEMA', e);
  }

  private needManifest(): { m: Manifest; mh: Uint8Array } {
    const { manifest: m, mh } = this.st;
    if (m === undefined || mh === undefined) throw wrongPhase('no manifest has been published');
    return { m, mh };
  }

  private multi(rec: MultiSignedRecord<{ type: string }>, scope: Uint8Array, header: EntryHeader): void {
    const { m } = this.needManifest();
    if (!verifyMultiSig(scope, rec, m.coordinator.keys, m.coordinator.m)) throw invalid('E_SIG', `fewer than ${m.coordinator.m} valid coordinator signatures`);
    const author = bytesToHex(this.coordByKid.get(b64u(header.author)) ?? new Uint8Array());
    if (!rec.sigs.some((s) => s.key === author)) throw invalid('E_SIG', 'entry author did not sign the record');
  }

  private trusteeIdx(h: EntryHeader): { index: number; pkHex: string } {
    const t = this.trusteeByKid.get(b64u(h.author));
    if (!t) throw forbidden('author is not a trustee', 'AUTHOR_NOT_AUTHORIZED');
    return { index: t.index, pkHex: bytesToHex(t.pk) };
  }

  private signed(rec: SignedRecord<{ type: string }>, scope: Uint8Array, expectKey: string): void {
    if (!verifySig(scope, rec.body.type, rec.body, rec.sig, expectKey)) throw invalid('E_SIG', `record signature invalid for ${rec.body.type}`);
  }

  private async validate(h: EntryHeader, body: Uint8Array, checked?: Preverified): Promise<Validated> {
    const rec = this.jsonBody(body);
    const st = this.st;
    switch (h.type) {
      case 'manifest': return this.vManifest(h, rec);
      case 'ceremony_start': {
        const { mh } = this.needManifest();
        this.schema(S.multiSigned(S.marker), rec);
        const r = rec as MultiSignedRecord<MarkerBody>;
        if (r.body.name !== 'dkg-open') throw invalid('E_MARKERS', 'ceremony_start must carry the dkg-open marker');
        this.multi(r, mh, h);
        return { rec };
      }
      case 'notice': return this.vNotice(h, rec);
      case 'dkg_round1': return this.vRound1(h, rec);
      case 'dkg_round2': return this.vRound2(h, rec);
      case 'dkg_complaint': {
        const { mh } = this.needManifest();
        this.schema(S.signed(S.dkgComplaint), rec);
        const r = rec as SignedRecord<ComplaintBody>;
        const who = this.trusteeIdx(h);
        if (this.dkgStep() !== 4) throw wrongPhase('complaints are accepted between dkg-r2-close and dkg-r3-close');
        if (r.body.accuser !== who.index) throw invalid('E_DKG_COMPLAINT', 'accuser is not the author');
        this.signed(r, mh, who.pkHex);
        const hasDealing = (i: number): boolean => st.dealings.some((d) => d.body.i === i);
        if (r.body.accused === r.body.accuser || !hasDealing(r.body.accused) || !hasDealing(r.body.accuser)) throw invalid('E_DKG_COMPLAINT', 'accuser/accused did not both deal');
        const ent = st.shares.find((s) => s.body.i === r.body.accused)?.body.shares.some((x) => x.j === r.body.accuser);
        if (!ent) throw invalid('E_DKG_COMPLAINT', 'accused published no share for the accuser');
        return { rec };
      }
      case 'key_confirm': {
        this.needManifest();
        this.schema(S.signed(S.dkgKeyconf), rec);
        const r = rec as SignedRecord<KeyconfBody>;
        const who = this.trusteeIdx(h);
        if (this.dkgStep() !== 5) throw wrongPhase('key confirmations are accepted between dkg-r3-close and dkg-final');
        const d = st.dkgPre;
        if (d === undefined) throw invalid('E_DKG_FINAL', `DKG cannot complete: ${st.dkgError ?? 'no outcome'}`);
        if (r.body.j !== who.index || !d.Q.includes(r.body.j)) throw invalid('E_DKG_KEYCONF', 'trustee is not a qualified dealer or not the author');
        if (st.keyconfs.some((k) => k.body.j === r.body.j)) throw conflict('key confirmation already posted');
        this.signed(r, st.mh!, who.pkHex);
        this.env.stats.proofVerifications++;
        if (!verifyKeyconf(d.ctx, d.Y.get(r.body.j)!, r.body)) throw invalid('E_DKG_KEYCONF', 'key confirmation proof invalid');
        return { rec };
      }
      case 'joint_key': {
        const { m, mh } = this.needManifest();
        this.schema(S.multiSigned(S.marker), rec);
        const r = rec as MultiSignedRecord<MarkerBody>;
        if (r.body.name !== 'dkg-final') throw invalid('E_MARKERS', 'joint_key must carry the dkg-final marker');
        if (this.dkgStep() !== 5) throw wrongPhase('dkg-final requires dkg-r3-close');
        this.multi(r, mh, h);
        const d = st.dkgPre;
        if (d === undefined) throw invalid('E_DKG_FINAL', `DKG failed: ${st.dkgError ?? 'no outcome'}; abort the ceremony`);
        if (r.body.qmask !== undefined && (r.body.qmask !== d.qmask || r.body.K !== bytesToHex(pointToBytes(d.K)))) throw invalid('E_DKG_FINAL', 'qmask/K differ from the adjudicated outcome');
        if (st.decrypters.size < m.t) throw invalid('E_DKG_KEYCONF', `only ${st.decrypters.size} verified key confirmations, need t=${m.t}`);
        return { rec };
      }
      case 'roll_commit': return this.vRollCommit(h, rec);
      case 'election_open': {
        const { m } = this.needManifest();
        this.schema(S.multiSigned(S.marker), rec);
        const r = rec as MultiSignedRecord<MarkerBody>;
        if (r.body.name !== 'election-open') throw invalid('E_MARKERS', 'election_open must carry the election-open marker');
        this.multi(r, st.params!.ctx, h);
        // QV-ADR-015: election-open binds (manifest_hash, joint_key_seq, roll_commit_seq); reject absent/forward/mismatched refs (fail closed)
        {
          const jk = st.markers.get('dkg-final');
          const rc = st.phaseSeq['roll_commit'];
          const b = r.body;
          if (b.manifest_hash === undefined || b.joint_key_seq === undefined || b.roll_commit_seq === undefined) throw invalid('E_MARKERS', 'election-open must carry manifest_hash, joint_key_seq and roll_commit_seq');
          if (b.manifest_hash !== bytesToHex(st.mh!)) throw invalid('E_MARKERS', 'election-open manifest_hash differs from the manifest hash');
          if (jk === undefined || b.joint_key_seq !== jk) throw invalid('E_MARKERS', 'election-open joint_key_seq does not point at the joint_key (dkg-final) entry');
          if (rc === undefined || b.roll_commit_seq !== rc) throw invalid('E_MARKERS', 'election-open roll_commit_seq does not point at the roll_commit entry');
          if (b.joint_key_seq >= this.log.size || b.roll_commit_seq >= this.log.size) throw invalid('E_MARKERS', 'election-open references a record that is not earlier in the log');
        }
        if (this.env.nowSec() < sec(m.voting_open) - m.clock_skew_s) throw wrongPhase('voting_open has not been reached');
        return { rec };
      }
      case 'election_close': {
        const { m } = this.needManifest();
        this.schema(S.multiSigned(S.marker), rec);
        const r = rec as MultiSignedRecord<MarkerBody>;
        if (r.body.name !== 'election-close') throw invalid('E_MARKERS', 'election_close must carry the election-close marker');
        this.multi(r, st.params!.ctx, h);
        if (this.env.nowSec() < sec(m.voting_close)) throw wrongPhase('voting_close has not been reached');
        return { rec };
      }
      case 'ballot': case 'ballot_audit': return this.vBallot(h, rec, body, checked);
      case 'tally_aggregate': {
        this.schema(S.signed(aggregateSchema), rec);
        if (st.aggs === undefined || this.srvKeys === undefined) throw wrongPhase('aggregate is posted by the server only');
        return { rec };
      }
      case 'decryption_share': return this.vDecShares(h, rec);
      case 'tally_result': return this.vTally(h, rec);
      case 'audit_close': {
        const { mh } = this.needManifest();
        const c = this.control(rec, mh, h);
        if (c.action !== 'audit-close') throw invalid('E_SCHEMA', 'audit_close must carry the audit-close action');
        if (st.auditSince === undefined || this.env.nowSec() < st.auditSince + this.env.cfg.auditWindowSec) throw wrongPhase('audit window has not elapsed');
        return { rec };
      }
      case 'election_cancel': case 'ceremony_abort': {
        const { mh } = this.needManifest();
        const c = this.control(rec, mh, h);
        const want = h.type === 'election_cancel' ? 'cancel' : 'abort';
        if (c.action !== want) throw invalid('E_SCHEMA', `${h.type} must carry the ${want} action`);
        return { rec };
      }
      default:
        throw wrongPhase(`entry type ${h.type} is not accepted`);
    }
  }

  private control(rec: unknown, mh: Uint8Array, h: EntryHeader): ControlBody {
    this.schema(S.multiSigned(controlSchema), rec);
    const r = rec as MultiSignedRecord<ControlBody>;
    this.multi(r, mh, h);
    if (ACTION_ENTRY[r.body.action] !== h.type) throw invalid('E_SCHEMA', `action ${r.body.action} does not belong in a ${h.type} entry`);
    const next = advanceControlSeq(this.st.controlSeq, r.body);
    if (!next.ok) throw new ApiError(409, 'STATE_CONFLICT', 'control sequence is stale or out of order', {
      reason: 'CONTROL_SEQUENCE', body: { control_seq: this.st.controlSeq,
        next_control_seq: this.st.controlSeq < Number.MAX_SAFE_INTEGER ? this.st.controlSeq + 1 : null },
    });
    return r.body;
  }

  private vManifest(h: EntryHeader, rec: unknown): Validated {
    if (this.log.size !== 0) throw wrongPhase('manifest is only accepted at seq 0');
    this.schema(S.multiSigned(manifestSchema()), rec);
    const r = rec as MultiSignedRecord<Manifest>;
    const pinned = this.edb.pinnedRoll();
    const v = validateManifest(r.body, pinned?.size ?? r.body.roll.size ?? this.edb.voterCount());
    if (!v.ok) throw invalid(v.error, `manifest: ${v.detail ?? ''}`);
    const m = v.value.manifest;
    if (m.election_id !== this.id) throw invalid('E_MANIFEST', 'manifest election_id differs from this election');
    // QV-17-REQ-003: this server creates elections with at most 15; verification and existing logs keep the schema's 32.
    if (m.trustees.length > 15) throw invalid('E_MANIFEST', 'this server accepts at most 15 trustees');
    if (m.bb.log_pk !== bytesToHex(this.logPk)) throw invalid('E_MANIFEST', 'manifest bb.log_pk is not this election\'s log key');
    if (m.ballots.max_per_voter > 20) throw invalid('E_MANIFEST', 'ballots.max_per_voter exceeds the hard bound 20');
    if (m.bb.witness_quorum > (m.bb.witnesses?.length ?? this.env.cfg.witnesses.length)) throw invalid('E_MANIFEST', 'witness_quorum exceeds the number of election witnesses');
    const mhb = manifestHash(m);
    if (!verifyMultiSig(mhb, r, m.coordinator.keys, m.coordinator.m)) throw invalid('E_MANIFEST_SIG', 'fewer than m valid coordinator signatures');
    if (pinned !== undefined) this.bindPinnedManifest(pinned, m);
    else if (m.roll.root !== undefined) throw new ApiError(503, 'PINNED_ROLL_UNAVAILABLE', 'create the election with its complete pinned_roll before publishing a pinned manifest');
    void h;
    return { rec };
  }

  private vNotice(h: EntryHeader, rec: unknown): Validated {
    const { mh } = this.needManifest();
    const b = (rec as { body?: { type?: unknown } } | null)?.body;
    if (b?.type === 'marker') {
      this.schema(S.multiSigned(S.marker), rec);
      const r = rec as MultiSignedRecord<MarkerBody>;
      const step = this.dkgStep();
      const allowed = ['dkg-r1-open', 'dkg-r1-close', 'dkg-r2-close', 'dkg-r3-close'];
      if (this.state !== 'CEREMONY' || step < 1 || step > 4 || r.body.name !== allowed[step - 1]) {
        throw wrongPhase(`expected marker ${allowed[step - 1] ?? 'none'} in the current ceremony step`);
      }
      this.multi(r, mh, h);
      return { rec };
    }
    const c = this.control(rec, mh, h);
    const s = this.state;
    switch (c.action) {
      case 'pause':
        if (s !== 'OPEN') throw wrongPhase('only an OPEN election can be paused');
        if (this.st.halts >= this.env.cfg.maxHalts) throw conflict(`max_halts (${this.env.cfg.maxHalts}) reached`);
        break;
      case 'resume':
        if (s !== 'PAUSED') throw wrongPhase('only a PAUSED election can be resumed');
        break;
      case 'invalidate':
        if (transition(this.st.state, 'invalidate') === undefined) throw wrongPhase(`cannot invalidate in state ${s}`);
        break;
      case 'security-notice':
        break;
      default:
        throw invalid('E_SCHEMA', 'action does not belong in a notice entry');
    }
    return { rec };
  }

  private vRound1(h: EntryHeader, rec: unknown): Validated {
    const { m, mh } = this.needManifest();
    const who = this.trusteeIdx(h);
    const type = (rec as { body?: { type?: unknown } } | null)?.body?.type;
    const step = this.dkgStep();
    if (type === 'dkg-commit') {
      this.schema(S.signed(S.dkgCommit), rec);
      const r = rec as SignedRecord<CommitBody>;
      if (step !== 1) throw wrongPhase('commitments are accepted between dkg-open and dkg-r1-open');
      if (r.body.i !== who.index) throw invalid('E_DKG_R1', 'commit index is not the author');
      if (this.st.commits.some((c) => c.body.i === r.body.i)) throw conflict('commitment already posted');
      this.signed(r, mh, who.pkHex);
      return { rec };
    }
    this.schema(S.signed(S.dkgDealing(m.t)), rec);
    const r = rec as SignedRecord<DealingBody>;
    if (step !== 2) throw wrongPhase('dealings are accepted between dkg-r1-open and dkg-r1-close');
    if (r.body.i !== who.index) throw invalid('E_DKG_R1', 'dealing index is not the author');
    if (this.st.dealings.some((d) => d.body.i === r.body.i)) throw conflict('dealing already posted');
    this.signed(r, mh, who.pkHex);
    const c = this.st.commits.find((x) => x.body.i === r.body.i);
    if (c === undefined || c.body.h !== bytesToHex(dealingCommitHash(mh, r.body.i, r.body))) throw invalid('E_DKG_R1', 'dealing does not match the earlier commitment');
    this.env.stats.proofVerifications++;
    const ck = checkDealing(mh, m.t, r.body);
    if (!ck.ok) throw invalid('E_DKG_R1', ck.detail ?? 'dealing invalid');
    return { rec };
  }

  private vRound2(h: EntryHeader, rec: unknown): Validated {
    const { mh } = this.needManifest();
    this.schema(S.signed(S.dkgShares), rec);
    const r = rec as SignedRecord<SharesBody>;
    const who = this.trusteeIdx(h);
    if (this.dkgStep() !== 3) throw wrongPhase('share packages are accepted between dkg-r1-close and dkg-r2-close');
    if (r.body.i !== who.index) throw invalid('E_DKG_R2', 'share package index is not the author');
    if (this.st.shares.some((s) => s.body.i === r.body.i)) throw conflict('share package already posted');
    this.signed(r, mh, who.pkHex);
    const dealers = this.st.dealings.map((d) => d.body.i);
    if (!dealers.includes(r.body.i)) throw invalid('E_DKG_R2', 'author did not post a dealing in round 1');
    const need = dealers.filter((j) => j !== r.body.i).sort((a, b) => a - b);
    if (r.body.shares.length !== need.length || r.body.shares.some((s, k) => s.j !== need[k])) throw invalid('E_DKG_R2', 'share package must hold exactly one entry per other dealer, ascending');
    return { rec };
  }

  private vRollCommit(h: EntryHeader, rec: unknown): Validated {
    const { m, mh } = this.needManifest();
    this.schema(S.multiSigned(S.rollCommit), rec);
    const r = rec as MultiSignedRecord<RollCommitBody>;
    this.multi(r, mh, h);
    const keys = [...this.canonicalRollKeys()];
    const rr = rollRoot(keys);
    if (!rr.ok) throw invalid('E_ROLL', rr.detail ?? 'roll invalid');
    const rootHex = bytesToHex(rr.value);
    if (r.body.root !== rootHex || r.body.size !== keys.length) throw invalid('E_ROLL', 'roll_commit does not match the election membership');
    if (m.roll.root !== undefined && (m.roll.root !== rootHex || m.roll.size !== keys.length)) throw invalid('E_ROLL', 'roll differs from manifest roll.root/size');
    const floor = effectiveMinCounted(m, keys.length);
    if (keys.length < floor) throw invalid('E_ROLL', `roll of ${keys.length} is smaller than min_counted_ballots ${floor}; the tally could never be decrypted`);
    return { rec, rollKeys: keys };
  }

  private inVotingWindow(): void {
    const { m } = this.needManifest();
    const now = this.env.nowSec();
    if (now < sec(m.voting_open) - m.clock_skew_s) throw wrongPhase('voting has not opened yet');
    if (now >= sec(m.voting_close)) throw wrongPhase('voting_close has passed; ballots are no longer accepted');
  }

  private vBallot(h: EntryHeader, rec: unknown, body: Uint8Array, checked?: Preverified): Validated {
    const ballot = this.screenBallot(h, rec);
    // ---- expensive part: voter signature then zero-knowledge proofs (QV-29-REQ-001)
    this.env.stats.proofVerifications++;
    const bad = checked ? this.judged(checked, body) : checkBallot(this.st.params!, this.st.rollSet!, rec);
    if (bad) throw invalid(bad.code, bad.detail);
    return { rec, ballot };
  }

  /** Every ballot check that depends on election state, all cheap. */
  private screenBallot(h: EntryHeader, rec: unknown): NonNullable<Validated['ballot']> {
    const st = this.st;
    const p = st.params;
    const { m } = this.needManifest();
    if (p === undefined || st.rollSet === undefined || this.state !== 'OPEN') throw wrongPhase(`ballots are not accepted while the election is ${this.state}`);
    this.inVotingWindow();
    const isCast = h.type === 'ballot';
    this.schema(isCast ? castEnvelopeSchema() : spoilEnvelopeSchema(), rec);
    const env = rec as CastEnvelope | SpoilEnvelope;
    if ((env.intent === 'cast') !== isCast) throw invalid('E_SCHEMA', `a ${env.intent} envelope does not belong in a ${h.type} entry`);
    const voter = env.body.voter;
    const authorPk = this.resolveAuthor(h);
    if (authorPk === undefined || bytesToHex(authorPk) !== voter || !st.rollSet.has(voter)) throw invalid('E_VOTER_NOT_ELIGIBLE', 'ballot voter is not the entry author or not on the roll');
    if (env.body.ctx !== bytesToHex(p.ctx)) throw invalid('E_CTX', 'ballot is bound to a different election context');
    const code = bytesToHex(ballotCode(p.ctx, env.body));
    const kid = b64u(h.author);
    if (env.intent === 'cast') {
      const expect = st.last.get(voter) ?? NO_SUPERSEDES;
      if (env.body.supersedes !== expect) throw invalid('E_SUPERSEDES', 'supersedes must reference the voter\'s previous admissible ballot');
      if ((st.casts.get(voter) ?? 0) + 1 > m.ballots.max_per_voter) throw new ApiError(429, 'REVOTE_LIMIT', 'max_per_voter reached', { reason: 'E_REVOTE_LIMIT', retryable: false });
      const owner = st.codeOwner.get(code);
      if (owner !== undefined && owner !== voter) throw invalid('E_DUP_CODE', 'ballot code already used by another voter');
      if (st.spoiledCodes.has(code)) throw invalid('E_SPOILED_CODE_CAST', 'this ballot code was spoiled');
      const alphas = new Set<string>();
      collectAlphas(env.body, alphas);
      if ([...alphas].some((a) => st.spoilAlphas.has(a))) throw invalid('E_SPOILED_CODE_CAST', 'cast shares ciphertexts with an admitted spoil (S1-02)');
    } else {
      if ((st.spoils.get(voter) ?? 0) + 1 > m.ballots.max_spoils_per_voter) throw new ApiError(429, 'REVOTE_LIMIT', 'max_spoils_per_voter reached', { reason: 'E_REVOTE_LIMIT', retryable: false });
      if (st.codeOwner.has(code)) throw invalid('E_SPOILED_CODE_CAST', 'this ballot code was already cast');
      const alphas = new Set<string>();
      collectAlphas(env.body, alphas);
      if ([...alphas].some((a) => st.castAlphas.has(a))) throw invalid('E_SPOILED_CODE_CAST', 'spoil shares ciphertexts with a cast ballot (CP-01/TR-01)');
      if (env.reveal === undefined && env.reveal_digest === ZERO32 && m.spoil_trustee_decrypt !== true) throw invalid('E_SPOIL_MISMATCH', 'trustee-mode spoils are disabled by the manifest');
    }
    return { kid, kind: env.intent, voter, code };
  }

  // ------------------------------------------------------------------ tally relay

  /** Counted-ballot analysis (cached; only meaningful after election_close). */
  private ensureAnalysis(): BallotAnalysis {
    const st = this.st;
    if (st.analysis) return st.analysis;
    if (st.params === undefined || st.rollSet === undefined || st.openSeq === undefined || st.closeSeq === undefined) throw conflict('election is not closed');
    const raws: { seq: number; raw: unknown }[] = [];
    for (const type of ['ballot', 'ballot_audit'] as const) {
      let from = 0;
      for (;;) {
        const page = this.edb.entries(from, 500, type);
        for (const r of page.rows) if (r.body) raws.push({ seq: r.seq, raw: parseQvJson(r.body) });
        if (!page.more) break;
        from = (page.rows.at(-1)?.seq ?? from) + 1;
      }
    }
    raws.sort((a, b) => a.seq - b.seq);
    st.analysis = analyzeBallotLog(st.params, st.rollSet, raws, st.openSeq, st.closeSeq);
    return st.analysis;
  }

  private ensureAggs(): Map<string, Map<string, Aggregate>> {
    const st = this.st;
    if (st.aggs) return st.aggs;
    const an = this.ensureAnalysis();
    st.aggs = aggregate(st.params!, an.counted);
    return st.aggs;
  }

  /** Posts the tally-aggregate entry once the close checkpoint is witnessed (QV-18 §9.4). Caller holds the mutex. */
  /** Set by the pool, which schedules the retry. */
  onAggregateFailed: (() => void) | undefined;

  async maybeAggregateLocked(): Promise<void> {
    try { await this.appendAggregateLocked(); }
    catch (error) { this.onAggregateFailed?.(); throw error; }
  }

  private async appendAggregateLocked(): Promise<void> {
    const st = this.st;
    if (st.aggregateSeq !== undefined) return; // at most one aggregate per election: never double-count
    if (this.state !== 'CLOSED' || st.closeSeq === undefined || this.srvKeys === undefined || st.params === undefined || st.manifest === undefined) return;
    await this.refreshRollbackGuard();
    this.requireSigningReady();
    if (!this.witnessedWithin(st.closeSeq, this.log.size)) return;
    const an = this.ensureAnalysis();
    const floor = effectiveMinCounted(st.manifest, st.rollSet!.size);
    if (an.counted.length < floor) {
      st.tallyBlocked = `E_BELOW_FLOOR: ${an.counted.length} counted < ${floor}`;
      return;
    }
    st.tallyBlocked = undefined;
    const aggs = this.ensureAggs();
    const body: AggregateBody = {
      proto: PROTO_ID, type: 'tally-aggregate', ctx: bytesToHex(st.params.ctx), n_counted: an.counted.length,
      counted_root: bytesToHex(countedRoot(an.counted)),
      aggregates: [...aggs].flatMap(([contest, m]) => [...m].map(([option, a]) => ({ contest, option, A: bytesToHex(pointToBytes(a.A)), B: bytesToHex(pointToBytes(a.B)) }))),
    };
    const record = signRecord(this.srvKeys.secretKey.unsafeExport(), this.srvKeys.publicKey, st.params.ctx, body);
    const bytes = jcs(record);
    const e = buildEntry({
      origin: this.origin, type: 'tally_aggregate', secretKey: this.srvKeys.secretKey.unsafeExport(), publicKey: this.srvKeys.publicKey,
      nonce: new Uint8Array(randomBytes(16)), createdAt: this.env.nowSec(), body: bytes, refs: [st.closeSeq],
    });
    await this.processLocked(e.headerBytes, bytes);
  }

  /** Startup recovery: a crash after a durable election_close and before its aggregate leaves no aggregate. Retried on load. */
  async recoverTally(): Promise<void> {
    await this.queued(() => this.maybeAggregateLocked());
  }

  async attachCosignatures(size: number, lines: string[]): Promise<{ accepted: string[]; rejected: string[]; witnessed: boolean }> {
    return this.queued(async () => {
      const stored = this.edb.store.getCheckpoint(size);
      if (!stored) throw new ApiError(404, 'NOT_FOUND', 'no checkpoint of that size');
      const cp = parseCheckpoint(stored.note);
      if (!cp.ok) throw invalid('E_SCHEMA', 'stored checkpoint does not parse');
      const policy = this.witnessPolicy();
      const known = new Set(policy.witnesses.map((w) => w.name));
      const valid: string[] = [];
      const rejected: string[] = [];
      let unknown = false;
      for (const [i, line] of lines.entries()) {
        const p = parseCheckpoint(cp.value.text + '\n' + line.replace(/\n$/, '') + '\n');
        const name = p.ok && p.value.lines.length === 1 ? p.value.lines[0]!.name : undefined;
        if (name === undefined || !known.has(name) || !p.ok || !witnessStatus(p.value, policy, this.env.nowSec() + 300).valid.has(name)) {
          rejected.push(name ?? `line:${i + 1}`);
          if (name !== undefined && !known.has(name)) unknown = true;
        } else valid.push(line);
      }
      if (valid.length === 0) {
        if (unknown) throw forbidden('cosignature key is not in the election witness policy', 'AUTHOR_NOT_AUTHORIZED');
        throw invalid('E_SIG', 'no valid cosignature lines');
      }
      const beforeNames = witnessStatus(cp.value, policy).valid;
      const had = new Set(this.witnessInfo().cosigners);
      const events: EventRow[] = [];
      const result = this.maintain('checkpoint', (db) => db.tx(() => {
        // A terminal reader stays unchanged; use the existing BoardLog verifier over the maintenance store.
        const log = db === this.edb ? this.log : new BoardLog({ origin: this.origin, store: db.store, publicKey: this.logPk, clock: () => this.env.nowSec() });
        if (log.size !== this.log.size || !Buffer.from(log.root()).equals(this.log.root())) {
          this.poisoned = true;
          throw new ApiError(503, 'LOG_UNAVAILABLE', 'checkpoint storage changed; recovery is required');
        }
        const r = log.attachCosignatures(size, valid, policy);
        if (!r.ok) throw this.mapBoardErr(r.error.code, r.error.message);
        const after = parseCheckpoint(r.value.note);
        const accepted = after.ok ? [...witnessStatus(after.value, policy).valid.keys()].filter((n) => !beforeNames.has(n)) : [];
        const info = this.witnessInfo(db);
        const fresh = info.cosigners.filter((x) => !had.has(x));
        if (fresh.length > 0) {
          const e = db.store.getEntry(Math.max(0, size - 1));
          const lag = e ? Math.max(0, this.env.nowSec() - e.sequencedAt) : 0;
          for (const wname of fresh) this.record(events, 'witness', null, { witness: wname, lag_seconds: lag, quorum_met: r.value.witnessed }, db);
          if (info.size === size) this.record(events, 'checkpoint', null, this.checkpointData(db), db);
        }
        return { accepted, rejected, witnessed: r.value.witnessed };
      }));
      this.publish(events);
      await this.maybeAggregateLocked();
      return result;
    });
  }

  private vDecShares(h: EntryHeader, rec: unknown): Validated {
    const st = this.st;
    this.schema(S.signed(decSharesSchema), rec);
    const r = rec as SignedRecord<DecSharesBody>;
    const who = this.trusteeIdx(h);
    if (st.aggregateSeq === undefined || st.params === undefined || st.dkgPre === undefined) throw wrongPhase('no tally aggregate has been posted');
    const aggs = this.ensureAggs();
    if (r.body.j !== who.index || !st.decrypters.has(r.body.j)) throw forbidden('trustee did not complete key confirmation', 'AUTHOR_NOT_AUTHORIZED');
    if (st.decShares.has(r.body.j)) throw conflict('decryption shares already posted by this trustee');
    this.signed(r, st.params.ctx, who.pkHex);
    const Yj = st.dkgPre.Y.get(r.body.j)!;
    const expect = [...aggs].flatMap(([c, m]) => [...m.keys()].map((o) => shareKey(c, o)));
    if (r.body.shares.length !== expect.length) throw invalid('E_DEC_PROOF', 'shares must cover every aggregate exactly once');
    const seen = new Set<string>();
    this.env.stats.proofVerifications++;
    for (const s of r.body.shares) {
      const k = shareKey(s.contest, s.opt);
      const a = aggs.get(s.contest)?.get(s.opt);
      if (a === undefined || seen.has(k)) throw invalid('E_DEC_PROOF', `unexpected or duplicate share for ${k}`);
      seen.add(k);
      const p = shareFromHex(s);
      if (!p.ok) throw invalid(p.error, `share ${k} undecodable`);
      if (!decVerify({ ctx: st.params.ctx, cid: s.contest, oid: s.opt, j: r.body.j, Yj, A: a.A, B: a.B, M: p.value.M }, { c: p.value.c, s: p.value.s })) {
        throw invalid('E_DEC_PROOF', `share proof invalid for ${k}`);
      }
    }
    return { rec };
  }

  private spoilShareSets(code: string): Map<number, ShareSet> {
    const out = new Map<number, ShareSet>();
    for (const row of this.edb.spoilSharesOf(code)) {
      const col = collectSpoilShares(this.st.manifest!, this.st.params!.ctx, code, [JSON.parse(row.record)]);
      for (const [j, mp] of col.sets) out.set(j, mp);
    }
    return out;
  }

  private spoilSetValid(p: ElectionParams, Y: ReadonlyMap<number, Point>, rec: { code: string; env: SpoilEnvelope }, j: number, set: ShareSet): boolean {
    const Yj = Y.get(j);
    if (Yj === undefined) return false;
    for (const c of rec.env.body.contests) {
      for (const s of c.sel) {
        const sp = set.get(shareKey(c.id, s.opt));
        if (sp === undefined) return false;
        if (!spoilDecVerify({ ctx: p.ctx, ballotCode: hexToBytes(rec.code, 32), cid: c.id, oid: s.opt, j, Yj, alpha: pointFromBytes(hexToBytes(s.a, 32), { nonIdentity: true }), beta: pointFromBytes(hexToBytes(s.b, 32), { nonIdentity: true }), M: sp.M }, { c: sp.c, s: sp.s })) return false;
      }
    }
    return true;
  }

  /**
   * QV-ADR-020: accept one trustee-signed spoil-share record for a trustees-mode spoil. Not a board log record;
   * stored in the election DB and published via the tally. Returns `duplicate` for a byte-identical replay.
   */
  async addSpoilShare(raw: unknown): Promise<{ j: number; code: string; duplicate: boolean }> {
    if (this.quarantineReason() !== undefined) throw new ApiError(503, 'QUARANTINED', 'log is quarantined; reads still work');
    const e = check(spoilShareRecordSchema, raw);
    if (e !== null) throw invalid('E_SCHEMA', e);
    const rec = raw as SignedRecord<SpoilShareBody>;
    return this.queued(async () => {
      const st = this.st;
      if (this.poisoned) throw new ApiError(503, 'LOG_UNAVAILABLE', 'election runtime is being reloaded');
      if (this.imported) throw conflict('read-only mirrors do not accept spoil shares');
      if (st.closeSeq === undefined || st.params === undefined || st.dkgPre === undefined || st.manifest === undefined) throw wrongPhase('election is not closed');
      if (st.tallySeq !== undefined) throw wrongPhase('the tally has been posted');
      const m = st.manifest;
      if (m.spoil_trustee_decrypt !== true) throw invalid('E_TRUSTEE_REFUSE', 'trustee-mode spoil decryption is disabled by the manifest');
      const j = rec.body.j;
      const trustee = m.trustees[j - 1];
      if (trustee === undefined || j > m.n) throw forbidden('unknown trustee index', 'AUTHOR_NOT_AUTHORIZED');
      if (rec.body.ctx !== bytesToHex(st.params.ctx)) throw invalid('E_CTX', 'record is bound to a different election');
      if (!verifySig(st.params.ctx, 'spoil-share', rec.body, rec.sig, trustee.sign_pk)) throw invalid('E_SIG', 'spoil-share signature invalid');
      if (!st.decrypters.has(j)) throw forbidden('trustee did not complete key confirmation', 'AUTHOR_NOT_AUTHORIZED');
      const kb = this.env.limiter.take(`ss:${this.id}:${j}`, this.env.cfg.rate.writeKey);
    if (!kb.ok) throw new ApiError(429, 'RATE_LIMITED', 'too many submissions for this trustee', { retryAfter: kb.retryAfterSec });
      const an = this.ensureAnalysis();
      const sp = an.spoiled.get(rec.body.code);
      if (sp === undefined) throw new ApiError(404, 'NOT_FOUND', 'no analysed spoiled ballot has this code');
      if (sp.env.reveal !== undefined || sp.env.reveal_digest !== ZERO32) throw invalid('E_SPOIL_MISMATCH', 'this spoil is reveal-mode, not trustees-mode');
      if (sp.seq !== rec.body.spoil_seq) throw invalid('E_SPOIL_MISMATCH', 'spoil_seq does not match the spoil record');
      const prior = this.edb.spoilShare(rec.body.code, j);
      const text = JSON.stringify(rec);
      if (prior !== undefined) {
        if (prior.record === text) return { j, code: rec.body.code, duplicate: true };
        throw conflict('this trustee already posted spoil shares for this ballot code');
      }
      const col = collectSpoilShares(m, st.params.ctx, rec.body.code, [rec]);
      const set = col.sets.get(j);
      if (set === undefined) throw invalid('E_DEC_PROOF', `spoil shares rejected: ${col.rejected[0]?.why ?? 'undecodable'}`);
      const expected = sp.env.body.contests.reduce((n, c) => n + c.sel.length, 0);
      if (set.size !== expected || rec.body.shares.length !== expected) throw invalid('E_DEC_PROOF', 'shares must cover every option of the spoiled ballot exactly once');
      this.env.stats.proofVerifications++;
      if (!this.spoilSetValid(st.params, st.dkgPre.Y, sp, j, set)) throw invalid('E_DEC_PROOF', 'spoil share proof invalid');
      this.edb.insertSpoilShare(rec.body.code, j, sp.seq, text, this.env.nowSec());
      this.tallyDrafts.clear();
      return { j, code: rec.body.code, duplicate: false };
    });
  }

  /** The tally record the coordinator should sign, from received shares (`use` selects a subset of trustees). */
  buildTallyDraft(use?: number[]): TallyBody {
    const st = this.st;
    if (st.params === undefined || st.dkgPre === undefined || st.manifest === undefined) throw conflict('election has no key');
    if (st.aggregateSeq === undefined) throw wrongPhase('no tally aggregate has been posted');
    // Imported logs can contain rejected ballot records. Their raw replay projection is not an admission result.
    // A read-only mirror exposes the published tally/export, not a new coordinator draft.
    if (this.imported) throw conflict('read-only mirrors do not issue tally drafts; use the published tally or export');
    const shares = new Map<number, ShareSet>();
    for (const [j, v] of [...st.decShares].sort((a, b) => a[0] - b[0])) if (use === undefined || use.includes(j)) shares.set(j, v.set);
    if (shares.size < st.manifest.t) throw conflict('tally cannot be built yet: E_TALLY_INSUFFICIENT', 'STATE_CONFLICT');
    const cacheKey = [...shares.keys()].join(',');
    const cached = this.tallyDrafts.get(cacheKey);
    if (cached) return cached;
    const spoiled: Parameters<typeof buildTallyFromAggregate>[1]['spoiled'] = [];
    const { params, dkgPre, manifest } = st;
    for (const rec of st.admittedSpoils.values()) {
      // Old native databases may predate the admission fix; preserve the protocol's ciphertext-level CP-01 exclusion.
      const alphas = new Set<string>();
      collectAlphas(rec.env.body, alphas);
      if (!st.codeOwner.has(rec.code) && [...alphas].some((a) => st.castAlphas.has(a))) continue;
      if (rec.env.reveal !== undefined) {
        spoiled.push({ rec, mode: 'reveal', selections: rec.env.reveal.selections });
        continue;
      }
      // QV-ADR-020: a trustees-mode spoil is published only once >= t verified distinct-trustee share sets exist for it.
      if (rec.env.reveal_digest !== ZERO32 || manifest.spoil_trustee_decrypt !== true) continue;
      const sets = this.spoilShareSets(rec.code);
      const dr = decryptSpoiled(params, dkgPre.Y, st.decrypters, { code: rec.code, body: rec.env.body }, sets);
      if (!dr.ok) continue;
      // publish exactly the t lowest valid trustee sets (the ones decryptSpoiled used), so late extra shares do not change the record
      const valid = [...sets.keys()].filter((j) => this.spoilSetValid(params, dkgPre.Y, rec, j, sets.get(j)!)).sort((a, b) => a - b).slice(0, manifest.t);
      spoiled.push({ rec, mode: 'trustees', selections: dr.value.selections, shares: new Map(valid.map((j) => [j, sets.get(j)!])) });
    }
    const b = st.aggregateBody!;
    const t = buildTallyFromAggregate(st.params, { nCounted: b.n_counted, countedRoot: hexToBytes(b.counted_root, 32), aggs: st.aggs!, shares, Y: st.dkgPre.Y, decrypters: st.decrypters, rollSize: st.rollSet!.size, spoiled });
    if (!t.ok) throw conflict(`tally cannot be built yet: ${t.error}`, 'STATE_CONFLICT');
    if (this.tallyDrafts.size >= 16) this.tallyDrafts.delete(this.tallyDrafts.keys().next().value!);
    this.tallyDrafts.set(cacheKey, t.value.body);
    return t.value.body;
  }

  private vTally(h: EntryHeader, rec: unknown): Validated {
    const st = this.st;
    if (st.params === undefined) throw wrongPhase('election has no key');
    this.schema(S.signed(tallySchema()), rec);
    const r = rec as SignedRecord<TallyBody>;
    const author = bytesToHex(this.coordByKid.get(b64u(h.author)) ?? new Uint8Array());
    if (r.sig.key !== author || !st.manifest!.coordinator.keys.includes(r.sig.key)) throw invalid('E_SIG', 'tally must be signed by the submitting coordinator key');
    if (!verifySig(st.params.ctx, 'tally', r.body, r.sig, author)) throw invalid('E_SIG', 'tally signature invalid');
    this.env.stats.proofVerifications++;
    let expected: TallyBody;
    try {
      expected = this.buildTallyDraft(r.body.decrypters);
    } catch (e) {
      if (e instanceof ApiError) throw invalid('E_RESULT', e.message);
      throw e;
    }
    if (bytesToHex(jcs(expected)) !== bytesToHex(jcs(r.body))) throw invalid('E_RESULT', 'tally differs from the server\'s recomputation from the received shares');
    return { rec };
  }

  // ------------------------------------------------------------------ operator actions

  /** Called after an audit_close entry: erase signing keys and make the store read-only (QV-28 §5: deleted at ARCHIVED). */
  finalizeArchive(): void {
    if (this.st.state !== 'ARCHIVED') return;
    const row = this.edb.row();
    if (row.log_sk_enc === null && row.srv_sk_enc === null && this.edb.store.isReadOnly()) return;
    this.edb.withMaintenance('recovery', (db) => db.tx(() => {
      db.eraseKeys();
      db.store.setReadOnly(true);
    }));
  }

  quarantineReason(): string | undefined {
    return this.forcedQuarantine ?? (this.log.status.state === 'quarantine' ? this.log.status.reason : undefined);
  }

  get registry(): RegistryRow {
    return this.reg;
  }

  decrypterList(): number[] {
    return [...this.st.decrypters].sort((a, b) => a - b);
  }
}

