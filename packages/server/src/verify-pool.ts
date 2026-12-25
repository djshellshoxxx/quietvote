// Bounded pool of ballot verification workers. A job ends with the worker's answer or with `undefined` (crash, timeout,
// wrong or malformed answer, shutdown); the caller refuses the ballot for `undefined`. The queue is bounded by the
// append admission counter (`maxVerifyQueue`), which the caller holds across the job.
import { Worker } from 'node:worker_threads';
import type { BallotVerdict, PlainParams } from './ballot-verify.ts';

export interface VerifyRequest { id: number; params: PlainParams; body: Uint8Array }
export interface VerifyReply { id: number; body: string; params: string; verdict: BallotVerdict }

interface Job { request: VerifyRequest; done: (reply: VerifyReply | undefined) => void }
interface Slot { worker: Worker; job: Job | undefined; timer: NodeJS.Timeout | undefined }

const defaultSpawn = (): Worker => new Worker(new URL('./ballot-verify-worker.ts', import.meta.url));

function wellFormed(m: unknown, id: number): m is VerifyReply {
  const r = m as Partial<VerifyReply> | null;
  if (typeof r !== 'object' || r === null || r.id !== id || typeof r.body !== 'string' || typeof r.params !== 'string') return false;
  const v = r.verdict;
  return v === null || (typeof v === 'object' && typeof v.code === 'string' && typeof v.detail === 'string');
}

export class VerifyPool {
  private readonly slots = new Set<Slot>();
  private readonly queue: Job[] = [];
  private nextId = 0;
  private closed = false;
  private readonly size: number;
  private readonly timeoutMs: number;
  private readonly spawn: () => Worker;

  constructor(size: number, timeoutMs: number, spawn: () => Worker = defaultSpawn) {
    this.size = size;
    this.timeoutMs = timeoutMs;
    this.spawn = spawn;
  }

  verify(params: PlainParams, body: Uint8Array): Promise<VerifyReply | undefined> {
    if (this.closed) return Promise.resolve(undefined);
    return new Promise((done) => {
      // A private copy: the worker checks these bytes whatever happens to the caller's buffer.
      this.queue.push({ request: { id: ++this.nextId, params, body: new Uint8Array(body) }, done });
      this.pump();
    });
  }

  private pump(): void {
    while (this.queue.length > 0) {
      let slot = [...this.slots].find((s) => s.job === undefined);
      if (!slot) {
        if (this.slots.size >= this.size) return;
        try { slot = this.start(); }
        catch { this.queue.shift()!.done(undefined); continue; }
      }
      const job = this.queue.shift()!;
      slot.job = job;
      slot.worker.ref();
      const busy = slot;
      slot.timer = setTimeout(() => this.drop(busy), this.timeoutMs);
      try { slot.worker.postMessage(job.request); }
      catch { this.drop(slot); }
    }
  }

  private start(): Slot {
    const slot: Slot = { worker: this.spawn(), job: undefined, timer: undefined };
    slot.worker.on('message', (m: unknown) => {
      const job = slot.job;
      if (!job || !wellFormed(m, job.request.id)) { this.drop(slot); return; }
      this.settle(slot, m);
      this.pump();
    });
    slot.worker.on('error', () => this.drop(slot));
    slot.worker.on('exit', () => this.drop(slot));
    slot.worker.unref();
    this.slots.add(slot);
    return slot;
  }

  private settle(slot: Slot, reply: VerifyReply | undefined): void {
    clearTimeout(slot.timer);
    const job = slot.job;
    slot.job = undefined;
    slot.worker.unref();
    job?.done(reply);
  }

  /** A worker that misbehaved is never reused; its job fails and is not retried elsewhere. */
  private drop(slot: Slot): void {
    if (!this.slots.delete(slot)) return;
    this.settle(slot, undefined);
    void slot.worker.terminate();
    if (!this.closed) this.pump();
  }

  /** Fails everything outstanding and stops the workers. */
  async close(): Promise<void> {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.done(undefined);
    await Promise.all([...this.slots].map((slot) => {
      this.slots.delete(slot);
      this.settle(slot, undefined);
      return slot.worker.terminate();
    }));
  }
}
