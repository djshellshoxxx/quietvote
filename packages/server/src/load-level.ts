// QV-29 §9 load levels L0-L3 (QV-29-REQ-016): a pure state machine with an injected clock, a small request-window sampler and
// the priority order used when buckets are reduced. Ballot submission and receipt retrieval are never reduced or refused here.
import type { RateSpec } from './config.ts';
import type { RateLimiter, Take } from './ratelimit.ts';

export type LoadLevel = 0 | 1 | 2 | 3;

export interface LoadSample {
  /** Verification queue depth divided by its capacity. */
  queueRatio: number;
  /** p95 ballot submission latency over the window (0 when there are too few samples). */
  p95SubmitMs: number;
  ratio429: number;
  ratio503: number;
  /** Process CPU as a percentage of one core. */
  cpuPercent: number;
}

export const SUSTAIN_MS = 30_000;
export const CPU_SUSTAIN_MS = 60_000;
export const RELAX_MS = 5 * 60_000;

/** §9 table, triggers other than CPU (which has its own 60 s duration). */
const TRIGGERS: ((s: LoadSample) => boolean)[] = [
  (s) => s.queueRatio >= 0.25 || s.p95SubmitMs > 1000 || s.ratio429 > 0.1,
  (s) => s.queueRatio >= 0.6 || s.p95SubmitMs > 3000,
  (s) => s.queueRatio >= 0.9 || s.ratio503 > 0.05,
];

/** Each level latches on after its trigger is sustained and off after 5 minutes below it; the level is the highest latch. */
export class LoadLevelMachine {
  private readonly now: () => number;
  private readonly latches = TRIGGERS.map(() => ({ on: false, above: undefined as number | undefined, below: undefined as number | undefined }));
  private cpuSince: number | undefined;
  constructor(now: () => number) {
    this.now = now;
  }

  get level(): LoadLevel {
    for (let i = this.latches.length - 1; i >= 0; i--) if (this.latches[i]!.on) return (i + 1) as LoadLevel;
    return 0;
  }

  update(s: LoadSample): LoadLevel {
    const t = this.now();
    this.cpuSince = s.cpuPercent > 90 ? this.cpuSince ?? t : undefined;
    const cpuHeld = this.cpuSince !== undefined && t - this.cpuSince >= CPU_SUSTAIN_MS;
    this.latches.forEach((l, i) => {
      const trigger = TRIGGERS[i]!(s);
      // CPU above 90% that has not yet lasted 60 s neither raises L2 nor counts against it once latched.
      const cpu = i === 1 && this.cpuSince !== undefined;
      if (trigger || cpu) {
        l.below = undefined;
        l.above = trigger ? l.above ?? t : undefined;
        if ((trigger && t - l.above! >= SUSTAIN_MS) || (i === 1 && cpuHeld)) l.on = true;
      } else {
        l.above = undefined;
        l.below ??= t;
        if (l.on && t - l.below >= RELAX_MS) l.on = false;
      }
    });
    return this.level;
  }
}

/** §9 priority order: 1 ballot submission, 2 proofs/receipts, 3 static, 4 board/export reads, 5 registration, 6 creation. */
export type Priority = 1 | 2 | 3 | 4 | 5 | 6;
export const SUBMIT_ROUTE = 'POST /api/v1/elections/:id/log/entries';
const PROOF_ROUTE = /^GET \/api\/v1\/elections\/:id\/log\/(checkpoints?$|proof\/|entries\/by-leaf\/)/;

/** `route` is "METHOD /template" or "(static)". Undefined: not part of the §9 list, so never reduced. */
export function priorityOf(route: string): Priority | undefined {
  if (route === SUBMIT_ROUTE) return 1;
  if (PROOF_ROUTE.test(route)) return 2;
  if (route === '(static)') return 3;
  if (route === 'POST /api/v1/elections/:id/registrations') return 5;
  if (route === 'POST /api/v1/orgs' || route === 'POST /api/v1/orgs/:org/elections') return 6;
  if (route.startsWith('GET /api/v1/elections/:id/')) return 4;
  return undefined;
}

/** L1 and above: "buckets halve" for priorities 3-6 only; voters' submission and proofs stay prioritised. */
export function adjustRate(spec: RateSpec, route: string, level: LoadLevel): RateSpec {
  const p = priorityOf(route);
  if (level === 0 || p === undefined || p <= 2) return spec;
  const half = (n: number): number => Math.max(1, Math.floor(n / 2));
  return { limit: half(spec.limit), windowSec: spec.windowSec, burst: half(spec.burst ?? spec.limit) };
}

/**
 * Takes from the route's bucket, after an extra half-sized `low:` bucket when the route is reduced. A reduced route still
 * spends the shared bucket, so nobody gains budget, and it can never use more than its half. The shared bucket is only ever
 * read with its own spec: taking from it with a halved one would clamp what receipts and proofs have left.
 */
export function takeAtLevel(limiter: RateLimiter, key: string, spec: RateSpec, route: string, level: LoadLevel): Take {
  const reduced = adjustRate(spec, route, level);
  if (reduced === spec) return limiter.take(key, spec);
  const low = limiter.take(`low:${key}`, reduced);
  if (!low.ok) return low;
  const shared = limiter.take(key, spec);
  if (!shared.ok) return shared;
  return { ...low, remaining: Math.min(low.remaining, shared.remaining), resetSec: Math.max(low.resetSec, shared.resetSec) };
}

/** §9 actions this server does not perform (proof of work and tokens are owner-gated; snapshots do not exist). */
export const UNSUPPORTED_LOAD_ACTIONS: readonly string[] = [
  'proof_of_work_unauthenticated_writes', 'proof_of_work_ballot_submit', 'emergency_voting_token', 'read_only_board_snapshots', 'automatic_pause_or_extend',
];

// Below these sample counts a ratio or percentile is noise (one refused request would read as 100%).
export const MIN_RATIO_SAMPLES = 20;
export const MIN_LATENCY_SAMPLES = 5;
const WINDOW_SLOTS = 30;
const MAX_LATENCIES = 512;

interface Slot { sec: number; total: number; n429: number; n503: number; submits: number[] }

export interface MonitorInputs {
  now: () => number;
  queueRatio: () => number;
  /** Cumulative process CPU time in milliseconds. */
  cpuMs: () => number;
  onChange?: (level: LoadLevel) => void;
}

export class LoadMonitor {
  private readonly in: MonitorInputs;
  private readonly machine: LoadLevelMachine;
  private readonly slots: Slot[] = [];
  private lastCpu: { at: number; ms: number } | undefined;
  constructor(inputs: MonitorInputs) {
    this.in = inputs;
    this.machine = new LoadLevelMachine(inputs.now);
  }

  get level(): LoadLevel {
    return this.machine.level;
  }

  private slot(): Slot {
    const sec = Math.floor(this.in.now() / 1000);
    let s = this.slots.at(-1);
    if (s === undefined || s.sec !== sec) {
      this.slots.push((s = { sec, total: 0, n429: 0, n503: 0, submits: [] }));
      while (this.slots.length > WINDOW_SLOTS) this.slots.shift();
    }
    return s;
  }

  record(route: string, status: number, ms: number): void {
    // Probes are not load: a failing readiness check must not raise the level.
    if (/^GET \/(health|healthz|readyz|status)(\/|$)/.test(route)) return;
    const s = this.slot();
    s.total++;
    if (status === 429) s.n429++;
    if (status === 503) s.n503++;
    if (route === SUBMIT_ROUTE && status !== 429 && s.submits.length < MAX_LATENCIES) s.submits.push(ms);
  }

  tick(): LoadLevel {
    const before = this.machine.level;
    const t = this.in.now();
    const oldest = Math.floor(t / 1000) - WINDOW_SLOTS;
    const live = this.slots.filter((s) => s.sec > oldest);
    const total = live.reduce((n, s) => n + s.total, 0);
    const ratio = (n: number): number => (total >= MIN_RATIO_SAMPLES ? n / total : 0);
    const lat = live.flatMap((s) => s.submits).sort((a, b) => a - b);
    const cpu = this.in.cpuMs();
    const prev = this.lastCpu;
    this.lastCpu = { at: t, ms: cpu };
    const level = this.machine.update({
      queueRatio: this.in.queueRatio(),
      p95SubmitMs: lat.length >= MIN_LATENCY_SAMPLES ? lat[Math.ceil(lat.length * 0.95) - 1]! : 0,
      ratio429: ratio(live.reduce((n, s) => n + s.n429, 0)),
      ratio503: ratio(live.reduce((n, s) => n + s.n503, 0)),
      cpuPercent: prev && t > prev.at ? ((cpu - prev.ms) / (t - prev.at)) * 100 : 0,
    });
    if (level !== before) this.in.onChange?.(level);
    return level;
  }
}
