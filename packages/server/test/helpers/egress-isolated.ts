// Parent side of the egress guard: runs the real server in helpers/egress-worker.ts and drives it with a World.
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { bytesToHex } from '@quietvote/crypto';
import { World } from './world.ts';

export interface Attempt { api: string; allowed: boolean; target: string; pinned?: string }
export interface Report {
  calls: Attempt[]; bindLookups: number; stats: { delivered: number; failed: number; blocked: number; retries: number };
  outbox: number | null; url?: string; guards?: string[];
}
interface Reply { id: number; ok: boolean; value: Report; error?: string }
export async function isolated(w: World, localTls?: { port: number; ca: string }, defaults = false) {
  const shared = new SharedArrayBuffer(8), clock = new BigInt64Array(shared);
  Atomics.store(clock, 0, BigInt(w.clock));
  const pending = new Map<number, { resolve(value: Report): void; reject(error: Error): void; timer: NodeJS.Timeout }>();
  let next = 0, exited = false;
  function wait(id: number): Promise<Report> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`egress worker response ${id} timed out`)); }, 30_000);
      pending.set(id, { resolve, reject, timer });
    });
  }
  const ready = wait(0), worker = new Worker(new URL('./egress-worker.ts', import.meta.url), {
    workerData: { dir: w.dir, clock: shared, witness: bytesToHex(w.witnesses[0]!.publicKey), ...(localTls ? { localTls } : {}), ...(defaults ? { defaults } : {}) },
  });
  const fail = (error: Error): void => {
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); } pending.clear();
  };
  worker.on('error', fail);
  const ended = new Promise<number>((resolve) => worker.on('exit', (code) => { exited = true; fail(new Error(`egress worker exited ${code}`)); resolve(code); }));
  worker.on('message', (reply: Reply) => {
    const p = pending.get(reply.id); if (!p) return;
    pending.delete(reply.id); clearTimeout(p.timer);
    if (reply.ok) p.resolve(reply.value); else p.reject(new Error(reply.error ?? 'egress worker failed'));
  });
  async function send(op: string, arg?: string): Promise<Report> {
    const id = ++next, result = wait(id); worker.postMessage({ id, op, ...(arg === undefined ? {} : { arg }) }); return result;
  }
  async function dispose(): Promise<void> {
    if (!exited) await worker.terminate();
    await ended; rmSync(w.dir, { recursive: true, force: true });
  }
  try {
    const initial = await ready; assert.deepEqual(initial.calls, [], 'startup has no outbound attempts'); assert.ok(initial.url);
    w.base = initial.url;
    const req = w.req.bind(w);
    w.req = (...args: Parameters<World['req']>) => { Atomics.store(clock, 0, BigInt(w.clock)); return req(...args); };
    w.audience = `qv:${(await w.get('/api/v1/instance')).json.instance_id}@http://localhost`;
    return {
      send, dispose,
      async stop(): Promise<Report> {
        const result = await send('stop'); let timer: NodeJS.Timeout | undefined;
        try {
          const code = await Promise.race([ended, new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('egress worker did not exit after shutdown')), 30_000);
          })]);
          assert.equal(code, 0); return result;
        } finally { clearTimeout(timer); }
      },
    };
  } catch (error) { await dispose(); throw error; }
}
