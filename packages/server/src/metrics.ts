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
  qv_log_entries_total: def('counter', [], 'Log entries appended since process start.'),
  qv_active_elections: def('gauge', ['state'], 'Elections by state.'),
  qv_db_size_bytes: def('gauge', [], 'Total size of database files.'),
  qv_wal_size_bytes: def('gauge', [], 'Total size of write-ahead logs.'),
  qv_disk_free_bytes: def('gauge', [], 'Free bytes on the data volume.'),
  qv_sth_age_seconds: def('gauge', [], 'Age of the oldest latest checkpoint among open elections.'),
  qv_backup_age_seconds: def('gauge', ['kind'], 'Age of the newest complete backup.'),
  qv_process_resident_memory_bytes: def('gauge', [], 'Resident memory.'),
  qv_process_cpu_seconds_total: def('counter', [], 'Process CPU time.'),
  qv_nodejs_eventloop_lag_seconds: def('gauge', [], 'Mean event loop delay since the previous scrape.'),
  qv_build_info: def('gauge', ['version'], 'Build information.'),
  qv_telemetry_dropped_fields_total: def('counter', ['sink'], 'Fields dropped by the telemetry allowlist.', 'QV-31 12'),
};

export const MAX_SERIES = 200;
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
