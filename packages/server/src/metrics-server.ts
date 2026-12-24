// The metrics listener (QV-31-REQ-003/006): off unless configured, and then a second server bound only to loopback or a Unix
// socket. Nothing here is registered on the public listener, and nothing is ever sent anywhere: a scraper must pull.
import { statfsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Env } from './env.ts';
import { listenOwnerOnly } from './metrics-socket.ts';
import { METHODS, MetricsRegistry } from './metrics.ts';

export interface MetricsOptions {
  /** TCP port on a loopback address (0 picks a free one). Exactly one of `port` and `socketPath`. */
  port?: number;
  host?: '127.0.0.1' | '::1';
  /** Absolute Unix socket path, mode 0600. POSIX only: refused on Windows, where no file mode protects a named pipe. */
  socketPath?: string;
}

export function resolveMetricsBind(o: MetricsOptions | undefined, platform: NodeJS.Platform = process.platform): MetricsOptions | undefined {
  if (o === undefined) return undefined;
  const { port, host, socketPath } = o;
  if ((port === undefined) === (socketPath === undefined)) throw new Error('config metrics: exactly one of port and socketPath is required');
  if (socketPath !== undefined) {
    if (platform === 'win32') throw new Error('config metrics: socketPath is not supported on Windows; use a loopback port');
    if (host !== undefined || typeof socketPath !== 'string' || !isAbsolute(socketPath)) throw new Error('config metrics: socketPath must be absolute, without host');
    return { socketPath };
  }
  if (!Number.isInteger(port) || port! < 0 || port! > 65535) throw new Error('config metrics: bad port');
  if (host !== undefined && host !== '127.0.0.1' && host !== '::1') throw new Error('config metrics: host must be a loopback address (127.0.0.1 or ::1)');
  return { port: port!, host: host ?? '127.0.0.1' };
}

// A browser on the operator's machine can be pointed at loopback by DNS rebinding; its Host header then names another site.
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/;

export interface MetricsSources {
  env: Env;
  version: string;
  /** Route templates of the public listener; no other route label is ever accepted. */
  routes: Iterable<string>;
}

const STATES = ['DRAFT', 'SETUP', 'CEREMONY', 'SETUP_KEYED', 'READY', 'OPEN', 'PAUSED', 'CLOSED', 'TALLYING', 'STALLED', 'TALLIED', 'CHALLENGED', 'AUDIT', 'ARCHIVED', 'INVALIDATED', 'CANCELLED', 'ABORTED', 'IMPORTED'];

/** Database sizes are re-read at most this often, so scraping cannot be used to make the server walk the data directory. */
export const SIZE_CACHE_MS = 5000;

/** Asynchronous so that thousands of election files never stall the event loop. */
async function databaseSizes(dataDir: string): Promise<{ db: number; wal: number }> {
  const total = { db: 0, wal: 0 };
  const size = async (path: string): Promise<void> => {
    if (!path.endsWith('.sqlite') && !path.endsWith('.sqlite-wal')) return;
    try {
      const n = (await stat(path)).size;
      if (path.endsWith('.sqlite')) total.db += n;
      else total.wal += n;
    } catch {
      /* removed while scraping */
    }
  };
  const walk = async (dir: string): Promise<void> => {
    try {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        if (e.isDirectory()) await walk(join(dir, e.name));
        else await size(join(dir, e.name));
      }
    } catch {
      /* no elections yet */
    }
  };
  await size(join(dataDir, 'control.sqlite'));
  await size(join(dataDir, 'control.sqlite-wal'));
  await walk(join(dataDir, 'elections'));
  return total;
}

export class Telemetry {
  private sizes: { at: number; value: Promise<{ db: number; wal: number }> } | undefined;
  readonly registry: MetricsRegistry;
  private readonly src: MetricsSources;
  private readonly bind: MetricsOptions;
  private readonly lag = monitorEventLoopDelay({ resolution: 20 });
  private server: ReturnType<typeof createServer> | undefined;

  constructor(bind: MetricsOptions, src: MetricsSources) {
    this.bind = bind;
    this.src = src;
    this.registry = new MetricsRegistry({
      route: [...src.routes, '(static)', '-'], status_class: ['2xx', '3xx', '4xx', '5xx'], method: METHODS, state: STATES,
      version: [src.version], sink: ['log', 'metrics'],
    });
  }

  /** `route` is "METHOD /template", "(static)" or "-". Only the template becomes a label. */
  request(route: string, method: string, status: number, ms: number): void {
    const template = route.slice(route.indexOf(' ') + 1);
    const status_class = `${Math.floor(status / 100)}xx`;
    this.registry.inc('qv_http_requests_total', { route: template, status_class, method: METHODS.includes(method) ? method : 'OTHER' });
    this.registry.observe('qv_http_request_duration_seconds', Math.max(0, ms) / 1000, { route: template, status_class });
    if (status === 429) this.registry.inc('qv_rate_limited_total', { route: template });
  }

  async render(): Promise<string> {
    const at = performance.now();
    if (this.sizes === undefined || at - this.sizes.at >= SIZE_CACHE_MS) this.sizes = { at, value: databaseSizes(this.src.env.cfg.dataDir) };
    const { db, wal } = await this.sizes.value;
    const r = this.registry;
    const { env, version } = this.src;
    r.set('qv_log_entries_total', env.stats.appended);
    const byState = env.control.electionsByState();
    for (const s of STATES) r.set('qv_active_elections', byState[s] ?? 0, { state: s });
    r.set('qv_db_size_bytes', db);
    r.set('qv_wal_size_bytes', wal);
    try {
      const s = statfsSync(env.cfg.dataDir);
      r.set('qv_disk_free_bytes', Number(s.bavail) * Number(s.bsize));
    } catch {
      /* statfs unsupported: the gauge is absent */
    }
    r.set('qv_process_resident_memory_bytes', process.memoryUsage.rss());
    const cpu = process.cpuUsage();
    r.set('qv_process_cpu_seconds_total', (cpu.user + cpu.system) / 1e6);
    r.set('qv_nodejs_eventloop_lag_seconds', Number.isFinite(this.lag.mean) ? this.lag.mean / 1e9 : 0);
    this.lag.reset();
    r.set('qv_build_info', 1, { version });
    r.set('qv_telemetry_dropped_fields_total', env.logger.droppedFields, { sink: 'log' });
    r.set('qv_telemetry_dropped_fields_total', r.dropped, { sink: 'metrics' });
    return r.render();
  }

  /** The bound TCP port, or undefined for a socket or before listen(). */
  get port(): number | undefined {
    const a = this.server?.address();
    return typeof a === 'object' && a ? a.port : undefined;
  }

  listen(): Promise<void> {
    const tcp = this.bind.socketPath === undefined;
    const server = createServer({ maxHeaderSize: 4096, headersTimeout: 5000, requestTimeout: 5000 }, (req, res) => {
      const reply = (status: number, text: string): void => {
        res.writeHead(status, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
        res.end(text);
      };
      if (tcp && !LOOPBACK_HOST.test(req.headers.host ?? '')) return reply(421, '');
      if (req.url !== '/metrics') return reply(404, '');
      if (req.method !== 'GET') return reply(405, '');
      this.render().then((text) => reply(200, text), () => reply(500, ''));
    });
    server.maxConnections = 8;
    this.server = server;
    this.lag.enable();
    if (!tcp) return listenOwnerOnly(server, this.bind.socketPath!);
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.bind.port, this.bind.host, () => resolve());
    });
  }

  close(): Promise<void> {
    this.lag.disable();
    const server = this.server;
    if (!server?.listening) return Promise.resolve();
    return new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
}
