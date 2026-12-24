// QV-31 §4.1 metrics (QV-31-REQ-001/002/007): a checked-in default-deny allowlist and a small Prometheus text registry. An unknown
// metric, label or label value is dropped and counted, so nothing taken from a request can become a series.

export interface MetricDef {
  type: 'counter' | 'gauge' | 'histogram';
  labels: readonly string[];
  help: string;
  /** Where the entry was reviewed. A new metric or label needs a privacy review (QV-31 §6). */
  review: 'QV-31 4.1' | 'QV-31 12';
}

const def = (type: MetricDef['type'], labels: readonly string[], help: string, review: MetricDef['review'] = 'QV-31 4.1'): MetricDef => ({ type, labels, help, review });

export const METRIC_SCHEMA: Readonly<Record<string, MetricDef>> = {
  qv_http_requests_total: def('counter', ['route', 'status_class', 'method'], 'HTTP requests by route template.'),
  qv_http_request_duration_seconds: def('histogram', ['route', 'status_class'], 'HTTP request duration.'),
  qv_rate_limited_total: def('counter', ['route'], 'Requests refused with 429.'),
  qv_ballots_rejected_total: def('counter', ['code'], 'Ballot entries refused, by reason class; counted per completed minute, in steps of 5.'),
  qv_log_entries_total: def('counter', [], 'Log entries appended since process start.'),
  qv_active_elections: def('gauge', ['state'], 'Elections by state.'),
  qv_db_size_bytes: def('gauge', [], 'Total size of database files.'),
  qv_wal_size_bytes: def('gauge', [], 'Total size of write-ahead logs.'),
  qv_disk_free_bytes: def('gauge', [], 'Free bytes on the data volume.'),
  qv_sth_age_seconds: def('gauge', [], 'How long the oldest entry not yet covered by a checkpoint has waited, over open elections; 0 when all are covered.'),
  qv_backup_age_seconds: def('gauge', ['kind'], 'Age of the newest complete backup.'),
  qv_process_resident_memory_bytes: def('gauge', [], 'Resident memory.'),
  qv_process_cpu_seconds_total: def('counter', [], 'Process CPU time.'),
  qv_nodejs_eventloop_lag_seconds: def('gauge', [], 'Mean event loop delay since the previous scrape.'),
  qv_build_info: def('gauge', ['version'], 'Build information.'),
  qv_telemetry_dropped_fields_total: def('counter', ['sink'], 'Fields dropped by the telemetry allowlist.', 'QV-31 12'),
};

export const MAX_SERIES = 200;

/** The closed reason classes of QV-31 §4.1 (QV-20 §13). */
export const REJECT_CODES = ['E_ENCODING', 'E_PROOF', 'E_AUTH', 'E_SUPERSEDED', 'E_CLOSED', 'E_RATE'] as const;
export type RejectCode = (typeof REJECT_CODES)[number];
const REJECT_CLASS: Readonly<Record<string, RejectCode>> = {
  MALFORMED_ENTRY: 'E_ENCODING', E_PARSE: 'E_ENCODING', E_SCHEMA: 'E_ENCODING', E_VERSION: 'E_ENCODING', E_NONCANONICAL: 'E_ENCODING',
  E_STRUCTURE: 'E_ENCODING', E_POINT_DECODE: 'E_ENCODING', E_SCALAR_RANGE: 'E_ENCODING', E_IDENTITY: 'E_ENCODING',
  E_CDS: 'E_PROOF', E_LIMIT_PROOF: 'E_PROOF', E_SPOIL_MISMATCH: 'E_PROOF',
  E_SIG: 'E_AUTH', BAD_SIGNATURE: 'E_AUTH', E_VOTER_NOT_ELIGIBLE: 'E_AUTH', E_CTX: 'E_AUTH', ORIGIN_MISMATCH: 'E_AUTH',
  E_SUPERSEDES: 'E_SUPERSEDED', WRONG_PHASE: 'E_CLOSED', E_TIME_WINDOW: 'E_CLOSED', RATE_LIMITED: 'E_RATE', E_REVOTE_LIMIT: 'E_RATE',
};
/** The class of a refusal, from its problem code or protocol reason; undefined for faults and reasons outside the classes. */
export const rejectClass = (code: string, reason?: unknown): RejectCode | undefined => {
  const key = typeof reason === 'string' && Object.hasOwn(REJECT_CLASS, reason) ? reason : code;
  return Object.hasOwn(REJECT_CLASS, key) ? REJECT_CLASS[key] : undefined;
};

/**
 * Counts that no scrape can read one voter from (QV-31 §4, §22): only completed minutes are published, rounded down to a
 * multiple of 5.
 */
export class CoarseCounts {
  private readonly settled = new Map<string, number>();
  private readonly pending = new Map<string, number>();
  private minute = 0;

  private roll(nowMs: number): void {
    const minute = Math.floor(nowMs / 60_000);
    if (minute <= this.minute) return;
    for (const [k, n] of this.pending) this.settled.set(k, (this.settled.get(k) ?? 0) + n);
    this.pending.clear();
    this.minute = minute;
  }

  add(key: string, nowMs: number): void {
    this.roll(nowMs);
    this.pending.set(key, (this.pending.get(key) ?? 0) + 1);
  }

  read(key: string, nowMs: number): number {
    this.roll(nowMs);
    return Math.floor((this.settled.get(key) ?? 0) / 5) * 5;
  }
}
export const DURATION_BUCKETS: readonly number[] = [0.05, 0.25, 1, 5];
/**
 * The only route templates with a duration histogram, so that which ones appear never depends on traffic. Seven routes,
 * four status classes and seven lines each are 196 series. Ballot submission and the entry list share one template.
 */
export const HISTOGRAM_ROUTES: readonly string[] = [
  '/api/v1/elections/:id/log/entries',
  '/api/v1/elections/:id/log/entries/by-leaf/:leaf',
  '/api/v1/elections/:id/log/proof/inclusion',
  '/api/v1/elections/:id/log/checkpoint',
  '/api/v1/elections/:id/registrations',
  '/api/v1/elections/:id/export.qvb',
  '(static)',
];
/** Exposed lines per histogram label set: the buckets, +Inf, sum and count. */
const HISTOGRAM_LINES = DURATION_BUCKETS.length + 3;
export const METHODS: readonly string[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'OTHER'];

interface Series { labels: string; value: number; buckets: number[]; count: number }

export class MetricsRegistry {
  private readonly values: Readonly<Record<string, ReadonlySet<string>>>;
  private readonly series = new Map<string, Map<string, Series>>();
  /** Samples refused by the allowlist or the series cap. */
  dropped = 0;

  /** `values` is the closed set of values for every label name. */
  constructor(values: Record<string, Iterable<string>>) {
    this.values = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, new Set(v)]));
  }

  private at(name: string, type: MetricDef['type'], labels: Record<string, string>): Series | undefined {
    const d = Object.hasOwn(METRIC_SCHEMA, name) ? METRIC_SCHEMA[name]! : undefined;
    const keys = Object.keys(labels);
    if (d === undefined || d.type !== type || keys.length !== d.labels.length || !d.labels.every((l) => keys.includes(l) && this.values[l]?.has(labels[l]!))) {
      this.dropped++;
      return undefined;
    }
    const text = d.labels.map((l) => `${l}="${labels[l]!.replace(/[\\"]/g, '\\$&')}"`).join(',');
    let m = this.series.get(name);
    if (m === undefined) this.series.set(name, (m = new Map()));
    let s = m.get(text);
    if (s === undefined) {
      // QV-31-REQ-007 bounds exposed series, not label sets.
      if ((m.size + 1) * (type === 'histogram' ? HISTOGRAM_LINES : 1) > MAX_SERIES) {
        this.dropped++;
        return undefined;
      }
      m.set(text, (s = { labels: text, value: 0, buckets: DURATION_BUCKETS.map(() => 0), count: 0 }));
    }
    return s;
  }

  /** Forgets a metric whose value is no longer known: absent, never a stale or zero sample. */
  clear(name: string): void {
    this.series.delete(name);
  }

  inc(name: string, labels: Record<string, string> = {}, by = 1): void {
    const s = this.at(name, 'counter', labels);
    if (s) s.value += by;
  }

  /** Sets a gauge, or a counter that is kept elsewhere and copied at scrape time. */
  set(name: string, value: number, labels: Record<string, string> = {}): void {
    const s = this.at(name, METRIC_SCHEMA[name]?.type === 'counter' ? 'counter' : 'gauge', labels);
    if (s) s.value = value;
  }

  observe(name: string, seconds: number, labels: Record<string, string> = {}): void {
    const s = this.at(name, 'histogram', labels);
    if (!s) return;
    s.value += seconds;
    s.count++;
    DURATION_BUCKETS.forEach((le, i) => { if (seconds <= le) s.buckets[i]!++; });
  }

  render(): string {
    const out: string[] = [];
    const line = (name: string, labels: string, v: number): void => void out.push(`${name}${labels ? `{${labels}}` : ''} ${v}`);
    for (const [name, d] of Object.entries(METRIC_SCHEMA)) {
      const m = this.series.get(name);
      if (m === undefined) continue;
      out.push(`# HELP ${name} ${d.help}`, `# TYPE ${name} ${d.type}`);
      for (const s of m.values()) {
        if (d.type !== 'histogram') {
          line(name, s.labels, s.value);
          continue;
        }
        const le = (v: string): string => `${s.labels}${s.labels ? ',' : ''}le="${v}"`;
        DURATION_BUCKETS.forEach((b, i) => line(`${name}_bucket`, le(String(b)), s.buckets[i]!));
        line(`${name}_bucket`, le('+Inf'), s.count);
        line(`${name}_sum`, s.labels, s.value);
        line(`${name}_count`, s.labels, s.count);
      }
    }
    return out.join('\n') + '\n';
  }
}
