// LRU pool of open election runtimes (QV-28 §7: bounded pool, one DB file per election, never a cross-election query).
import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AggregateRetries } from './aggregate-retry.ts';
import { ed25519Keypair } from '@quietvote/crypto';
import { ElectionDb } from './electiondb.ts';
import { ElectionRuntime, SERVER_VERSION } from './election.ts';
import type { Env } from './env.ts';
import { seal } from './kek.ts';
import { originOf } from './util.ts';
import { sha256 } from '@quietvote/crypto';
import { ApiError, conflict, notFound } from './problem.ts';
import type { RegistryRow } from './controldb.ts';
import { bridgeOperationReceipt } from './operation-receipts.ts';
import { assertExportBeforeDelete, recoverPublicExportJobs } from './public-exports.ts';
import { Secret } from './secret.ts';

export interface CreatedElection { id: string; origin: string; logPk: Uint8Array; readKey?: string }

export class ElectionPool {
  private readonly env: Env;
  private readonly open = new Map<string, ElectionRuntime>();
  private readonly opening = new Map<string, Promise<ElectionRuntime | undefined>>();
  private readonly evicting = new Map<string, Promise<void>>();
  private readonly createdHere = new Set<string>();
  private closing: Promise<void> | undefined;
  private stopping = false;
  private readonly aggregates = new AggregateRetries();
  private retrying = false;
  constructor(env: Env) {
    this.env = env;
    // No election handles exist yet; finish crypto-erased files before accepting any work.
    this.resumeDeletions();
  }

  private cleanupDeleted(id: string, path: string): void {
    if (!/^[0-9a-f]{32}$/.test(id) || path !== join('elections', id.slice(0, 2), `${id}.sqlite`)) {
      throw new Error('invalid election cleanup path; refusing file removal');
    }
    const base = join(this.env.cfg.dataDir, path);
    for (const suffix of ['', '-wal', '-shm']) rmSync(base + suffix, { force: true });
    this.env.control.finishElectionCleanup(id);
  }

  private resumeDeletions(): void {
    for (const row of this.env.control.pendingElectionCleanup()) this.cleanupDeleted(row.election_id, row.db_path);
  }

  openCount(): number {
    return this.open.size;
  }

  private ensureRunning(): void {
    if (this.stopping || this.closing) throw new ApiError(503, 'MAINTENANCE', 'server is shutting down');
  }

  async get(id: string): Promise<ElectionRuntime | undefined> {
    for (;;) {
      this.ensureRunning();
      // A tombstone takes effect before eviction drains queued users of the cached handle.
      if (!this.env.control.election(id)) return undefined;
      const retiring = this.evicting.get(id);
      if (retiring) { await retiring; continue; }
      let p = this.opening.get(id);
      if (!p) {
        const hit = this.open.get(id);
        if (hit && !hit.poisoned) {
          if (hit.log.size > 0) this.createdHere.delete(id);
          this.open.delete(id);
          this.open.set(id, hit);
          hit.recoverEvents();
          return hit;
        }
        if (hit?.poisoned) { await this.evict(id); continue; }
        // Opening and draining handles still consume capacity. Reserve before awaiting
        // startup work; post-load trimming can otherwise close the handle being returned.
        const occupied = new Set([...this.open.keys(), ...this.opening.keys(), ...this.evicting.keys()]).size;
        if (occupied >= this.env.cfg.maxOpenElections) {
          const victim = [...this.open].find(([key, r]) => !this.opening.has(key) && !this.evicting.has(key) && r.inUse === 0 && r.mutex.pending === 0);
          if (!victim) throw new ApiError(503, 'BUSY', 'all election runtime slots are in use; retry later', { retryAfter: 2 });
          await this.evict(victim[0]);
          continue; // Another acquisition may have reserved the freed slot while eviction drained.
        }
        p = this.load(id).finally(() => this.opening.delete(id));
        this.opening.set(id, p);
      }
      const rt = await p;
      this.ensureRunning();
      if (this.evicting.has(id)) continue;
      return rt;
    }
  }

  private async load(id: string): Promise<ElectionRuntime | undefined> {
    const reg = this.env.control.election(id);
    if (!reg) return undefined;
    const rt = await ElectionRuntime.open(this.env, reg, this.createdHere.has(id));
    try {
      if (rt.log.size > 0) this.createdHere.delete(id);
      // Finish recovery before the handle becomes available to later callers.
      // A failed aggregate is retried by the periodic tick (and, as before, on cosignature).
      rt.onAggregateFailed = () => this.aggregates.failed(id, performance.now());
      await rt.recoverTally().catch(() => {
        if (!this.aggregates.has(id)) this.aggregates.failed(id, performance.now());
        this.env.logger.event('tally_recover', { outcome: 'error' });
      });
      rt.recoverEvents();
      this.open.set(id, rt);
      return rt;
    } catch (error) {
      rt.close();
      throw error;
    }
  }

  /** Periodic: retries due aggregate appends, one pass at a time. Never throws. */
  async retryAggregates(): Promise<void> {
    if (this.retrying || this.stopping) return;
    this.retrying = true;
    try {
      for (const id of this.aggregates.due(performance.now())) {
        const attempts = this.aggregates.attempts(id);
        try {
          const rt = await this.get(id);
          if (!rt) { this.aggregates.done(id); continue; }
          if (this.aggregates.attempts(id) !== attempts) continue; // reopening the handle already tried
          rt.inUse++;
          try { await rt.recoverTally(); }
          finally { rt.inUse--; }
          if (this.aggregates.attempts(id) === attempts) this.aggregates.done(id);
        } catch {
          if (this.aggregates.attempts(id) === attempts) this.aggregates.failed(id, performance.now());
          this.env.logger.event('tally_aggregate', { outcome: 'error', note: 'retry_pending' });
        }
      }
    } finally { this.retrying = false; }
  }

  async evict(id: string): Promise<void> {
    const retiring = this.evicting.get(id);
    if (retiring) return retiring;
    const opening = this.opening.get(id);
    if (!opening && !this.open.has(id)) return;
    const work = (async () => {
      await opening?.catch(() => undefined);
      const rt = this.open.get(id);
      this.open.delete(id);
      // Retain the reservation until the old writer is closed. Reopening earlier
      // would give the same election two runtimes with independent sequencing locks.
      if (rt) {
        await rt.mutex.run(async () => undefined).catch(() => undefined);
        rt.close();
      }
    })().finally(() => this.evicting.delete(id));
    this.evicting.set(id, work);
    return work;
  }

  async create(orgId: string, title: string, access: 'public' | 'link', committed?: (db: ElectionDb, result: CreatedElection) => void): Promise<CreatedElection> {
    this.ensureRunning();
    const { control, kek, cfg } = this.env;
    if (control.countElections(orgId) >= cfg.maxElectionsPerOrg) throw new ApiError(429, 'RATE_LIMITED', 'election quota reached for this organization', { retryable: false });
    const id = randomBytes(16).toString('hex');
    const origin = originOf(id);
    const rel = join('elections', id.slice(0, 2), `${id}.sqlite`);
    mkdirSync(dirname(join(cfg.dataDir, rel)), { recursive: true, mode: 0o700 });
    const dek = new Secret(new Uint8Array(randomBytes(32)));
    const logKp = ed25519Keypair();
    const srvKp = ed25519Keypair();
    let readKey: string | undefined;
    let readKeyHash: Uint8Array | null = null;
    if (access === 'link') {
      readKey = randomBytes(16).toString('base64url');
      readKeyHash = sha256(new TextEncoder().encode(`QV-READKEY-v1\0${readKey}`));
    }
    control.insertElection({ election_id: id, org_id: orgId, db_path: rel, access, title, dek_wrapped: seal(kek.unsafeExport(), dek.unsafeExport(), `dek:${id}`) });
    const result: CreatedElection = { id, origin, logPk: logKp.publicKey, ...(readKey === undefined ? {} : { readKey }) };
    let edb: ElectionDb | undefined;
    try {
      edb = new ElectionDb(join(cfg.dataDir, rel), SERVER_VERSION);
      const db = edb;
      db.tx(() => {
        db.init({
          election_id: id, origin, state: 'DRAFT', log_pk: logKp.publicKey, log_sk_enc: seal(dek.unsafeExport(), logKp.secretKey, 'log_sk'),
          srv_pk: srvKp.publicKey, srv_sk_enc: seal(dek.unsafeExport(), srvKp.secretKey, 'srv_sk'), access, read_key_hash: readKeyHash, title, org_id: orgId,
          created_at: this.env.nowMs(),
        });
        db.db.prepare("UPDATE election SET registration_scheme='hashed-pop-v1'").run();
        committed?.(db, result);
      });
    } catch (e) {
      // A completion failure can occur after the election transaction committed. Only a proven absent
      // election may be erased; an unreadable/uncertain database retains its registry binding.
      try { if (edb && !edb.db.prepare('SELECT 1 FROM election LIMIT 1').get()) control.markDeleted(id); } catch { /* retain uncertain work */ }
      throw e;
    } finally { edb?.close(); }
    this.createdHere.add(id);
    return result;
  }

  /** Inspect only canonical existing storage, without opening keys or replaying lifecycle state. */
  private stored(reg: RegistryRow, visit: (db: ElectionDb) => void): boolean {
    let db: ElectionDb | undefined;
    try {
      if (!/^[0-9a-f]{32}$/.test(reg.election_id) || reg.db_path !== join('elections', reg.election_id.slice(0, 2), `${reg.election_id}.sqlite`)) throw new Error('invalid election path');
      const path = join(this.env.cfg.dataDir, reg.db_path);
      if (!lstatSync(path).isFile() || realpathSync.native(path) !== path) throw new Error('election path must be a canonical regular file');
      db = ElectionDb.openExisting(path, SERVER_VERSION, reg.imported === 1 || reg.state === 'ARCHIVED' || reg.state === 'IMPORTED');
      const row = db.row();
      if (row.election_id !== reg.election_id || row.org_id !== reg.org_id) throw new Error('election registry mismatch');
      visit(db);
      return true;
    } catch {
      this.env.logger.event('operation_recovery', { outcome: 'error', note: 'election_recovery_pending' });
      return false;
    } finally { db?.close(); }
  }

  /** The runtime only if it is already open: no load, no eviction, no change to the eviction order. */
  peek(id: string): ElectionRuntime | undefined {
    const hit = this.open.get(id);
    return hit === undefined || hit.poisoned || this.evicting.has(id) ? undefined : hit;
  }

  /** What a rollback check needs to know about an election, read without a runtime; undefined when it cannot be read. */
  storedHead(reg: RegistryRow): { origin: string; logPk: Uint8Array; imported: boolean; size: number; note: string | undefined; witnessKeys: string[] } | undefined {
    let head: ReturnType<ElectionPool['storedHead']>;
    this.stored(reg, (db) => {
      const row = db.row();
      head = { origin: row.origin, logPk: new Uint8Array(row.log_pk), imported: row.imported === 1, size: db.store.size(),
        note: db.store.latestCheckpoint()?.note, witnessKeys: db.manifestWitnessKeys() };
    });
    return head;
  }

  /** The root of the stored checkpoint at `size`, if there is one. */
  storedRootAt(reg: RegistryRow, size: number): Uint8Array | undefined {
    let root: Uint8Array | undefined;
    this.stored(reg, (db) => { root = db.store.getCheckpoint(size)?.root; });
    return root;
  }

  /** The latest stored checkpoint note, read without opening a runtime; undefined when there is none or it cannot be read. */
  storedCheckpoint(reg: RegistryRow): string | undefined {
    let note: string | undefined;
    this.stored(reg, (db) => { note = db.store.latestCheckpoint()?.note; });
    return note;
  }

  /** Startup bridges committed responses, then replays elections with pending append or anchor recovery. */
  async recoverStored(reg: RegistryRow): Promise<void> {
    let pending = false;
    this.stored(reg, (db) => {
      // CLOSED means no aggregate yet: opening the election appends it (or leaves it for the tick to retry).
      pending = db.hasAppendCompletions() || (reg.imported !== 1 && db.row().state === 'CLOSED');
      // Recover a committed append's independent anchor before startup forwards its durable events.
      const anchor = this.env.control.runtimeAnchor(reg.election_id);
      const size = db.store.size();
      // An untouched empty draft has no append to recover. Its first runtime acquisition still checks
      // the independent anchor and configured peers before allowing any signature or deletion.
      if (reg.imported !== 1 && (anchor ? anchor.tree_size !== size : size > 0)) pending = true;
      for (const receipt of db.operationReceipts(this.env.nowMs())) bridgeOperationReceipt(this.env, db, receipt);
      recoverPublicExportJobs(this.env, db);
    });
    if (pending) {
      try { await this.get(reg.election_id); }
      catch { this.env.logger.event('append_recovery', { outcome: 'error', note: 'election_recovery_pending' }); }
    }
  }

  /** A retry may reconcile a durable response; it never repeats the side effect or opens a runtime. */
  recoverResponse(principal: string, key: string): void {
    let after: string | undefined;
    for (;;) {
      const page = this.env.control.listAllElections(undefined, after, 100);
      for (const reg of page) this.stored(reg, (db) => {
        const receipt = db.operationReceipt(principal, key);
        if (receipt) bridgeOperationReceipt(this.env, db, receipt);
      });
      if (page.length < 100) break;
      after = page.at(-1)!.election_id;
    }
  }

  /** Recover only a completed, election-owned snapshot; interrupted generation is never repeated implicitly. */
  recoverExportJob(jobId: string): void {
    const job = this.env.control.job(jobId);
    if (!job || job.kind !== 'export' || job.election_id === null || job.state === 'done') return;
    const reg = this.env.control.election(job.election_id);
    if (reg) this.stored(reg, (db) => recoverPublicExportJobs(this.env, db, jobId));
  }

  private checkDeletion(rt: ElectionRuntime): void {
    rt.assertHealthy();
    const reg = this.env.control.election(rt.id);
    if (!reg) throw notFound('election');
    const deletable = (s: string): boolean => ['DRAFT', 'ARCHIVED', 'CANCELLED', 'ABORTED', 'IMPORTED'].includes(s);
    for (const state of [reg.state, rt.logState]) {
      if (!deletable(state)) throw conflict(`election in state ${state} cannot be deleted; unmet condition: state must be DRAFT, ARCHIVED, CANCELLED, ABORTED or IMPORTED`);
    }
    assertExportBeforeDelete(rt);
  }

  /** Both HTTP deletion paths preflight the authoritative state before accepting destructive work. */
  async assertDeletable(id: string): Promise<void> {
    const rt = await this.get(id);
    if (!rt) throw notFound('election');
    rt.inUse++;
    try { await rt.mutex.run(async () => this.checkDeletion(rt)); }
    finally { rt.inUse--; }
  }

  /** QV-28 §11.2: crypto-erase first, then close and unlink. */
  async remove(id: string): Promise<void> {
    this.ensureRunning();
    const reg = this.env.control.election(id);
    if (!reg) {
      const pending = this.env.control.pendingElectionCleanup().find((row) => row.election_id === id);
      if (pending) {
        await this.evict(id);
        this.cleanupDeleted(id, pending.db_path);
      }
      return;
    }
    // The registry may lag the log after a crash: the election's own replayed state is authoritative (opening it also heals the registry).
    const rt = await this.get(id);
    if (!rt) throw notFound('election');
    rt.inUse++;
    try {
      await rt.mutex.run(async () => {
        this.checkDeletion(rt);
        this.env.control.markDeleted(id); // wraps DEK away first, after the final state/export check
        // Retire this handle before releasing the lock to already queued writers.
        rt.poisoned = true;
        this.createdHere.delete(id);
      });
    } finally { rt.inUse--; }
    await this.evict(id);
    this.cleanupDeleted(id, reg.db_path);
  }

  /** Drain and evict cached runtimes, permitting later replay. Acquisition is refused during the drain. */
  closeAll(): Promise<void> {
    this.closing ??= (async () => {
      await Promise.allSettled([...this.opening.values()]);
      for (const id of [...this.open.keys()]) await this.evict(id);
      await Promise.allSettled([...this.evicting.values()]);
    })().finally(() => { this.closing = undefined; });
    return this.closing;
  }

  /** Permanently refuse acquisition and drain before process ownership can transfer. */
  shutdown(): Promise<void> {
    this.stopping = true;
    return this.closeAll();
  }
}
