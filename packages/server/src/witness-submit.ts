// Submits each new checkpoint to the policy witnesses (QV-18-REQ-021, §9.2) with C2SP tlog-witness `add-checkpoint` and
// attaches the returned cosignature lines to the stored checkpoint. Nothing here runs under the election lock except the final
// attach, so voting never waits for a witness (REQ-051). A witness is submitted to only when the policy names it and the
// server config gives a URL for its key.
//
// One queue per witness holds election ids, not checkpoints: the newest checkpoint is read when the request is sent. A witness
// that does not answer pauses its whole queue; a refusal about one election delays only that election. Both back off
// 1, 2, 4 ... 60 s.
import { b64, parseCheckpoint, witnessStatus, type Checkpoint } from '@quietvote/board';
import { hexToBytes, utf8 } from '@quietvote/crypto';
import type { ElectionRuntime } from './election.ts';
import type { Env } from './env.ts';
import type { RegistryRow } from './controldb.ts';
import { askWitnesses, guardedWitnesses, subjectOf, type Judge, type OwnNote } from './witness-watch.ts';
import { httpsTransport, systemResolver, validateTarget, TargetRejected } from './ssrf.ts';

const CONCURRENCY = 2; // requests in flight per witness
const MAX_ANSWER = 16 * 1024;
const FUTURE_SKEW_SEC = 300; // QV-18 §9.3, online use

export const backoffMs = (failures: number): number => Math.min(60_000, 1000 * 2 ** Math.min(Math.max(failures, 1) - 1, 16));

interface Item { failures: number; busy: boolean; again: boolean; timer: NodeJS.Timeout | undefined; known: number }
interface Lane { url: string; publicKey: string; items: Map<string, Item>; ready: Set<string>; busy: number; failures: number; paused: NodeJS.Timeout | undefined }
/** `down`: the witness did not serve us at all. `retry`: it refused or misanswered for this election. */
type Outcome = 'done' | 'drop' | 'retry' | 'down';

export interface SubmitterDeps {
  env: Env;
  get(id: string): Promise<ElectionRuntime | undefined>;
  /** Every election that may sign, live ones first. */
  elections(): RegistryRow[];
  /** Read from the stored database, without opening a runtime. */
  latestNote(reg: RegistryRow): string | undefined;
  ownNote: OwnNote;
  judge: Judge;
  /** New cosignatures are stored for this election. */
  attached(id: string): void;
}

export class WitnessSubmitter {
  private readonly d: SubmitterDeps;
  private readonly lanes: Lane[];
  private readonly alerted = new Set<string>();
  private readonly waiting: (() => void)[] = [];
  private running = 0;
  private stopped = false;
  private scanning = false;

  constructor(d: SubmitterDeps) {
    this.d = d;
    this.lanes = guardedWitnesses(d.env.cfg).map((w) => ({ url: w.url.replace(/\/+$/, ''), publicKey: w.publicKey, items: new Map(), ready: new Set(), busy: 0, failures: 0, paused: undefined }));
  }

  /** A checkpoint may be waiting. Never blocks or throws. */
  kick(id: string): void {
    if (this.stopped) return;
    for (const lane of this.lanes) {
      let item = lane.items.get(id);
      if (item === undefined) lane.items.set(id, (item = { failures: 0, busy: false, again: false, timer: undefined, known: 0 }));
      if (item.busy) item.again = true;
      else if (item.timer === undefined) lane.ready.add(id);
      this.pump(lane);
    }
  }

  /**
   * After a restart nothing is queued. Every election is looked at once, one per turn of the event loop, from its stored
   * checkpoint: only one that lacks a cosignature of a configured witness is queued, so finished elections are not opened.
   */
  startup(): void {
    if (this.lanes.length === 0 || this.scanning) return;
    this.scanning = true;
    void (async () => {
      for (const reg of this.d.elections()) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (this.stopped) break;
        const note = this.d.latestNote(reg);
        if (note !== undefined && this.lacksCosignature(note)) this.kick(reg.election_id);
      }
    })().catch(() => this.log('WITNESS_SUBMIT_FAILED')).finally(() => {
      this.scanning = false;
      this.wake();
    });
  }

  private lacksCosignature(note: string): boolean {
    const p = parseCheckpoint(note);
    if (!p.ok) return false;
    return this.lanes.some((lane) => {
      const publicKey = hexToBytes(lane.publicKey, 32);
      // The policy name lives in the manifest; the pinned key decides, under whatever name the stored line carries.
      return !p.value.lines.some((l) => witnessStatus(p.value, { witnesses: [{ name: l.name, alg: 'ed25519', publicKey }], quorum: 1, noneAcknowledged: false }).valid.has(l.name));
    });
  }

  /** Resolves when nothing is in flight or ready; delayed retries do not count. */
  idle(): Promise<void> {
    if (this.settledNow()) return Promise.resolve();
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  stop(): Promise<void> {
    this.stopped = true;
    for (const lane of this.lanes) {
      clearTimeout(lane.paused);
      lane.paused = undefined;
      lane.ready.clear();
      for (const item of lane.items.values()) clearTimeout(item.timer);
    }
    return this.idle();
  }

  private pump(lane: Lane): void {
    while (!this.stopped && lane.paused === undefined && lane.busy < (lane.failures > 0 ? 1 : CONCURRENCY)) {
      const id = lane.ready.values().next().value;
      if (id === undefined) return;
      lane.ready.delete(id);
      const item = lane.items.get(id)!;
      item.busy = true;
      lane.busy++;
      this.running++;
      // setImmediate: the append that raised the event finishes first.
      void new Promise<void>((resolve) => setImmediate(resolve))
        .then(() => (this.stopped ? 'drop' : this.submit(lane, id, item)))
        .catch((): Outcome => {
          this.log('WITNESS_SUBMIT_FAILED');
          return 'retry';
        })
        .then((outcome) => this.settle(lane, id, item, outcome));
    }
  }

  private settle(lane: Lane, id: string, item: Item, outcome: Outcome): void {
    item.busy = false;
    lane.busy--;
    this.running--;
    if (outcome !== 'down') lane.failures = 0;
    if (outcome === 'done' || outcome === 'drop') item.failures = 0;
    const again = item.again;
    item.again = false;
    if (!this.stopped) {
      if (outcome === 'down') {
        lane.ready.add(id);
        if (lane.paused === undefined) {
          lane.paused = setTimeout(() => { lane.paused = undefined; this.pump(lane); }, backoffMs(++lane.failures));
          lane.paused.unref();
        }
      } else if (outcome === 'retry') {
        item.timer = setTimeout(() => { item.timer = undefined; lane.ready.add(id); this.pump(lane); }, backoffMs(++item.failures));
        item.timer.unref();
      } else if (again) lane.ready.add(id);
      this.pump(lane);
    }
    this.wake();
  }

  private settledNow(): boolean {
    return !this.scanning && this.running === 0 && this.lanes.every((l) => l.ready.size === 0 || l.paused !== undefined);
  }

  private wake(): void {
    if (this.settledNow()) for (const resolve of this.waiting.splice(0)) resolve();
  }

  private log(code: string): void {
    this.d.env.logger.event('witness_submit', { outcome: 'error', error_code: code });
  }

  /** Operator misconfiguration (§9.2): one public `alert` per election, witness and code while this process runs. */
  private alert(rt: ElectionRuntime, lane: Lane, code: string): void {
    this.log(code);
    const key = `${rt.id}|${lane.publicKey}|${code}`;
    if (this.alerted.has(key)) return;
    this.alerted.add(key);
    rt.raiseAlert('witness', code);
  }

  private async submit(lane: Lane, id: string, item: Item): Promise<Outcome> {
    const { env } = this.d;
    const rt = await this.d.get(id);
    if (rt === undefined || rt.imported) return 'drop';
    await rt.refreshRollbackGuard();
    if (rt.quarantineReason() !== undefined) return 'drop';
    const stored = rt.edb.store.latestCheckpoint();
    if (stored === undefined) return 'drop';
    const parsed = parseCheckpoint(stored.note);
    if (!parsed.ok) return 'drop';
    const cp = parsed.value;
    const policy = rt.witnessPolicy();
    const witness = policy.witnesses.find((w) => Buffer.from(w.publicKey).equals(hexToBytes(lane.publicKey, 32)));
    // A link election is named only to witnesses its signed manifest lists.
    if (witness === undefined || (rt.registry.access !== 'public' && rt.st.manifest?.bb.witnesses === undefined)) return 'drop';
    const only = { witnesses: [witness], quorum: 1, noneAcknowledged: false };
    if (witnessStatus(cp, only).valid.has(witness.name)) return 'done';
    if (!rt.maySign()) return 'retry';

    const logLines = stored.note.slice(cp.text.length + 1).split('\n').filter((l) => l.startsWith(`— ${cp.origin} `));
    const note = `${cp.text}\n${logLines.join('\n')}\n`;
    let old = item.known <= cp.size ? item.known : 0;
    for (let attempt = 0; ; attempt++) {
      let proof: Uint8Array[] = [];
      if (old > 0 && old < cp.size) {
        const p = rt.log.consistencyProof(old, cp.size);
        if (!p.ok) return 'retry';
        proof = p.value;
      }
      const answer = await this.post(lane, `old ${old}\n${proof.map((h) => `${b64(h)}\n`).join('')}\n${note}`);
      if (typeof answer === 'string') {
        this.log(answer);
        return answer === 'WITNESS_TARGET_BLOCKED' ? 'retry' : 'down';
      }
      if (this.stopped || env.control.election(id) === undefined) return 'drop';
      const current = await this.d.get(id);
      if (current === undefined || current.quarantineReason() !== undefined) return 'drop';
      if (answer.status === 200) return this.attach(current, item, cp, only, answer.body);
      if (answer.status === 409) {
        const size = /^(0|[1-9][0-9]{0,15})\n?$/.exec(answer.body);
        if (size !== null && Number(size[1]) <= cp.size) {
          if (attempt > 0) { this.log('WITNESS_409'); return 'retry'; }
          old = item.known = Number(size[1]);
          continue;
        }
        // A larger size is a claim. It is judged only with this log's own signature: in the answer itself, or else from
        // the witness's monitoring endpoint, where a cosignature is required as well.
        const claimed = this.d.ownNote(current, answer.body);
        this.log('WITNESS_409');
        if (claimed !== undefined && claimed.size > cp.size) this.d.judge(current, claimed, answer.body);
        else await askWitnesses(env, subjectOf(current, this.d.judge), this.d.ownNote);
        return current.quarantineReason() === undefined ? 'retry' : 'drop';
      }
      if (answer.status === 422) {
        // §9.2 and §14: the witness holds our history to be inconsistent. Stop signing; never retry blindly.
        this.log('WITNESS_422');
        current.markQuarantine('WITNESS_INCONSISTENT', 0, 'quarantine');
        return 'drop';
      }
      if (answer.status === 403) this.alert(current, lane, 'WITNESS_KEY_REFUSED');
      else if (answer.status === 404) this.alert(current, lane, 'WITNESS_UNKNOWN_ORIGIN');
      else this.log('WITNESS_HTTP_STATUS');
      return answer.status === 429 || answer.status >= 500 ? 'down' : 'retry';
    }
  }

  /** Stores only lines that verify under this witness's pinned key over exactly the checkpoint that was sent. */
  private async attach(rt: ElectionRuntime, item: Item, sent: Checkpoint, only: Parameters<typeof witnessStatus>[1], body: string): Promise<Outcome> {
    const max = this.d.env.nowSec() + FUTURE_SKEW_SEC;
    const lines = body.split('\n').filter((line) => {
      const p = parseCheckpoint(`${sent.text}\n${line}\n`);
      return p.ok && p.value.lines.length === 1 && witnessStatus(p.value, only, max).valid.size === 1;
    });
    if (lines.length === 0) {
      this.log('WITNESS_BAD_COSIGNATURE');
      return 'retry';
    }
    rt.inUse++;
    try {
      await rt.attachCosignatures(sent.size, lines.slice(0, 1).map((l) => `${l}\n`));
    } finally {
      rt.inUse--;
    }
    item.known = sent.size;
    this.d.attached(rt.id);
    // Appends may have happened while we waited.
    if (rt.log.size > sent.size) item.again = true;
    return 'done';
  }

  private async post(lane: Lane, body: string): Promise<{ status: number; body: string } | string> {
    const { cfg } = this.d.env;
    const timeoutMs = cfg.gossipTimeoutMs;
    const sent = async (): Promise<{ status: number; body: string }> => {
      const t = await validateTarget(`${lane.url}/add-checkpoint`, cfg.gossipResolver ?? systemResolver);
      const bytes = Buffer.from(utf8(body));
      const r = await (cfg.gossipTransport ?? httpsTransport())({ method: 'POST', url: t.url, ip: t.ip, family: t.family, timeoutMs,
        maxResponseBytes: MAX_ANSWER, captureBody: true, headers: { 'Content-Type': 'text/plain', 'User-Agent': 'quietvote-gossip/1' }, body: bytes });
      return { status: r.truncated ? 0 : r.status, body: r.body?.toString('utf8') ?? '' };
    };
    let timer: NodeJS.Timeout | undefined;
    const answer = await Promise.race([
      sent().catch((e: unknown) => (e instanceof TargetRejected ? 'WITNESS_TARGET_BLOCKED' : 'WITNESS_UNREACHABLE')),
      new Promise<string>((resolve) => { timer = setTimeout(() => resolve('WITNESS_UNREACHABLE'), timeoutMs); }),
    ]);
    clearTimeout(timer);
    return answer;
  }
}
