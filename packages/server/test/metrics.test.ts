// QV-31-REQ-001/002/003/006/007: allowlisted aggregate metrics on a separate loopback/Unix-socket listener.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, request, type Server } from 'node:http';
import { createServer, type Server as NetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOG_ALLOWLIST, LOG_FIELD_REVIEW } from '../src/logger.ts';
import { resolveMetricsBind } from '../src/metrics-server.ts';
import { listenOwnerOnly } from '../src/metrics-socket.ts';
import { HISTOGRAM_ROUTES, MAX_SERIES, METRIC_SCHEMA, MetricsRegistry } from '../src/metrics.ts';
import { World } from './helpers/world.ts';

const DOC = readFileSync(new URL('../../../docs/31-telemetry-observability.md', import.meta.url), 'utf8');
const section = (from: string, to: string): string => DOC.slice(DOC.indexOf(from), DOC.indexOf(to));

/** Rows of the §4.1 table: metric name patterns and the labels each allows. */
function allowed(): { name: RegExp; labels: string[] }[] {
  return section('### 4.1', '### 4.2').split('\n').filter((l) => l.startsWith('| `qv_')).flatMap((l) => {
    const [, names, , labels] = l.split('|');
    const labelNames = [...labels!.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]!);
    return [...names!.matchAll(/`(qv_[a-z_*]+)`/g)].map((m) => ({ name: new RegExp(`^${m[1]!.replace('*', '[a-z_]+')}$`), labels: labelNames }));
  });
}

// Labels that would give one election, voter or client its own series (QV-31-REQ-007).
const FORBIDDEN_LABEL = /(^|_)(election|org|voter|ballot|kid|key|id|ip|addr|address|user|agent|session|request)(_|$)/;

function lint(schema: Record<string, { labels: readonly string[]; review?: string }>, fields: Record<string, string | undefined> = {}): string[] {
  const rows = allowed();
  const doc = section('### 4.2', '### 4.3');
  const bad: string[] = [];
  for (const [name, d] of Object.entries(schema)) {
    if (!d.review?.startsWith('QV-31 ')) bad.push(`${name} unreviewed`);
    for (const l of d.labels) if (FORBIDDEN_LABEL.test(l)) bad.push(`${name}{${l}} forbidden`);
    // QV-31 §12 adds the telemetry self-monitoring counter outside the §4.1 table.
    if (name === 'qv_telemetry_dropped_fields_total' && DOC.includes(`\`${name}\``)) continue;
    const row = rows.find((r) => r.name.test(name));
    if (!row) bad.push(name);
    else for (const l of d.labels) if (!row.labels.includes(l)) bad.push(`${name}{${l}}`);
  }
  for (const [field, review] of Object.entries(fields)) {
    if (!review?.startsWith('QV-31 ')) bad.push(`log ${field} unreviewed`);
    if (!doc.includes(`\`${field}\``)) bad.push(`log ${field}`);
  }
  return bad;
}

test('lint: every metric, label and log field has an allowlist entry and a privacy-review label', () => {
  assert.ok(allowed().length > 10, 'the table was parsed');
  assert.deepEqual([...LOG_ALLOWLIST], Object.keys(LOG_FIELD_REVIEW));
  assert.deepEqual(lint(METRIC_SCHEMA, LOG_FIELD_REVIEW), []);
  // the check itself fails for each way a change can be wrong
  const review = 'QV-31 4.1';
  assert.deepEqual(lint({ qv_voters_total: { labels: [], review }, qv_http_requests_total: { labels: ['election_id'], review }, qv_build_info: { labels: [] } },
    { voter_kid: 'QV-31 4.2', msg: undefined }),
    ['qv_voters_total', 'qv_http_requests_total{election_id} forbidden', 'qv_http_requests_total{election_id}', 'qv_build_info unreviewed',
      'log voter_kid', 'log msg unreviewed']);
  // no metric name is spelled anywhere in the sources without a schema entry
  const src = new URL('../src/', import.meta.url);
  for (const f of readdirSync(src).filter((n) => n.endsWith('.ts'))) {
    for (const [, name] of readFileSync(new URL(f, src), 'utf8').matchAll(/['"`](qv_[a-z_]+)['"`]/g)) assert.ok(Object.hasOwn(METRIC_SCHEMA, name!), `${f}: ${name}`);
  }
});

test('registry drops and counts unknown metrics, labels and values, and bounds series', () => {
  const r = new MetricsRegistry({ route: Array.from({ length: MAX_SERIES + 5 }, (_, i) => `/r${i}`), method: ['GET'], status_class: ['2xx'] });
  r.inc('qv_nope_total');
  r.inc('__proto__');
  r.inc('qv_rate_limited_total', { route: '/secret-voter-key' });
  r.inc('qv_rate_limited_total', { route: '/r0', election_id: 'abc' });
  r.inc('qv_rate_limited_total', {});
  r.observe('qv_rate_limited_total', 1, { route: '/r0' });
  assert.equal(r.dropped, 6);
  assert.doesNotMatch(r.render(), /secret|abc|qv_nope/);
  for (let i = 0; i < MAX_SERIES + 5; i++) r.inc('qv_rate_limited_total', { route: `/r${i}` });
  assert.equal(r.render().split('\n').filter((l) => l.startsWith('qv_rate_limited_total{')).length, MAX_SERIES);
  assert.equal(r.dropped, 11);
});

test('the series cap counts every exposed line, including histogram buckets, sum and count', () => {
  const r = new MetricsRegistry({ route: Array.from({ length: 100 }, (_, i) => `/r${i}`), status_class: ['2xx'] });
  const lines = (): string[] => r.render().split('\n').filter((l) => l.startsWith('qv_http_request_duration_seconds'));
  const observe = (i: number): void => r.observe('qv_http_request_duration_seconds', 0.1, { route: `/r${i}`, status_class: '2xx' });
  observe(0);
  const perSet = lines().length;
  const fit = Math.floor(MAX_SERIES / perSet);
  for (let i = 1; i < fit; i++) observe(i);
  assert.equal(r.dropped, 0);
  observe(fit);
  assert.equal(r.dropped, 1, 'the first label set past the limit is refused and counted');
  assert.equal(lines().length, fit * perSet);
  assert.ok(lines().length <= MAX_SERIES && lines().length + perSet > MAX_SERIES);
  observe(0);
  assert.equal(r.dropped, 1, 'an admitted label set keeps updating at the limit');
  assert.match(r.render(), /qv_http_request_duration_seconds_count\{route="\/r0",status_class="2xx"\} 2\n/);
});

test('duration histograms cover a fixed route list, so junk requests cannot displace ballot submission', async () => {
  const w = new World({ seed: 'metrics-histogram', n: 3, t: 2, voters: 0, server: { metrics: { port: 0 } } });
  await w.start();
  try {
    const telemetry = w.server.telemetry!;
    const routes = w.server.http.routes.map((r) => r.path);
    for (const route of HISTOGRAM_ROUTES) assert.ok(route === '(static)' || routes.includes(route), `${route} is a real template`);
    for (const route of [...routes, '-']) for (const status of [200, 304, 404, 500]) {
      if (!HISTOGRAM_ROUTES.includes(route)) telemetry.request(`GET ${route}`, 'GET', status, 10);
    }
    for (const route of HISTOGRAM_ROUTES) for (const status of [200, 304, 404, 500]) telemetry.request(`POST ${route}`, 'POST', status, 10);
    const page = await telemetry.render();
    const lines = page.split('\n').filter((l) => l.startsWith('qv_http_request_duration_seconds_'));
    assert.equal(lines.length, HISTOGRAM_ROUTES.length * 4 * 7);
    assert.ok(lines.length <= MAX_SERIES);
    assert.match(page, /qv_http_request_duration_seconds_count\{route="\/api\/v1\/elections\/:id\/log\/entries",status_class="5xx"\} 1\n/);
    assert.doesNotMatch(page, /duration_seconds_count\{route="\/healthz"/);
    assert.match(page, /qv_http_requests_total\{route="\/healthz",status_class="4xx"/, 'other routes keep the request counter');
  } finally { await w.stop(); }
});

test('metrics bind: off by default, loopback or Unix socket only', () => {
  assert.equal(resolveMetricsBind(undefined), undefined);
  assert.deepEqual(resolveMetricsBind({ port: 0 }), { port: 0, host: '127.0.0.1' });
  assert.deepEqual(resolveMetricsBind({ port: 9, host: '::1' }), { port: 9, host: '::1' });
  assert.throws(() => resolveMetricsBind({ socketPath: '\\\\.\\pipe\\qv' }, 'win32'), /not supported on Windows/);
  for (const bad of [{}, { port: 1, socketPath: '/tmp/x' }, { port: 1, host: '0.0.0.0' }, { port: 1, host: '::' }, { port: 1, host: 'localhost' }, { port: 70_000 }, { socketPath: 'rel.sock' }]) {
    assert.throws(() => resolveMetricsBind(bad as never), /config metrics/, JSON.stringify(bad));
  }
});

const get = (o: { port?: number; socketPath?: string; path?: string; headers?: Record<string, string> }): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', path: '/metrics', agent: false, ...o }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    }).on('error', reject).end();
  });

test('without configuration there is no metrics listener and /metrics is not served', async () => {
  const w = new World({ seed: 'metrics-off', n: 3, t: 2, voters: 1 });
  await w.start();
  try {
    assert.equal(w.server.telemetry, undefined);
    assert.equal((await w.get('/metrics')).status, 404);
  } finally {
    await w.stop();
  }
});

test('canary: voter key, address, user agent and ids never appear in the metrics', async () => {
  const w = new World({ seed: 'metrics-canary', n: 3, t: 2, voters: 1, server: { metrics: { port: 0 }, bucketHeader: 'x-bucket' } });
  await w.start();
  try {
    await w.setupOrgAndElection();
    const pk = Buffer.alloc(32, 0x5a).toString('base64url');
    const canaries = [pk, '203.0.113.77', 'CanaryAgent/9.9', 'canary-bucket-id', w.electionId, w.orgId];
    const headers = { 'user-agent': 'CanaryAgent/9.9', 'x-forwarded-for': '203.0.113.77', 'x-bucket': 'canary-bucket-id' };
    for (const path of [`/api/v1/elections/${w.electionId}/voters/${pk}`, `/api/v1/elections/${w.electionId}/roll?cursor=${pk}`, `/${pk}`, '/healthz']) {
      await fetch(w.base + path, { headers });
    }
    await fetch(w.base + '/healthz', { method: 'PROPFIND' as string, headers });
    assert.equal((await w.get('/metrics')).status, 404, 'never on the public listener');
    const port = w.server.telemetry!.port!;
    const m = await get({ port });
    assert.equal(m.status, 200);
    assert.match(m.body, /qv_http_requests_total\{route="\/healthz",status_class="2xx",method="GET"\} 1\n/);
    assert.match(m.body, /route="\/api\/v1\/elections\/:id\/voters\/:kid"/);
    assert.match(m.body, /method="OTHER"/);
    assert.match(m.body, /qv_active_elections\{state="DRAFT"\} 1\n/);
    assert.match(m.body, /qv_telemetry_dropped_fields_total\{sink="metrics"\} 0\n/);
    assert.match(m.body, /qv_db_size_bytes [1-9]/);
    for (const c of canaries) {
      assert.ok(!m.body.includes(c), `metrics contain ${c}`);
      assert.ok(!w.logs.some((l) => l.includes(c)), `log contains ${c}`);
    }
    assert.ok(w.logs.length > 0);
    // the listener itself serves nothing else, and refuses a rebound Host name
    assert.equal((await get({ port, path: '/healthz' })).status, 404);
    assert.equal((await get({ port, headers: { host: 'evil.example' } })).status, 421);
    await w.server.stop();
    await assert.rejects(get({ port }));
  } finally {
    await w.stop();
  }
});

test('metrics over a Unix socket', { skip: process.platform === 'win32' ? 'Unix sockets only; named pipes are not exercised' : false }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qvm-'));
  const socketPath = join(dir, 'm.sock');
  const w = new World({ seed: 'metrics-sock', n: 3, t: 2, voters: 1, server: { metrics: { socketPath } } });
  await w.start();
  try {
    const m = await get({ socketPath });
    assert.equal(m.status, 200);
    assert.match(m.body, /qv_build_info\{version=/);
    assert.equal(statSync(socketPath).mode & 0o777, 0o600);
  } finally {
    await w.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

const posix = { skip: process.platform === 'win32' ? 'Unix sockets only' : false };
const listening = (s: NetServer, path: string): Promise<void> => new Promise((resolve) => s.listen(path, () => resolve()));
const closed = (s: NetServer): Promise<void> => new Promise((resolve) => s.close(() => resolve()));

test('a stale socket is replaced; a live socket, a file and a symlink are refused and left alone', posix, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qvm-'));
  const path = join(dir, 'm.sock');
  const live = createServer();
  const bound = (): Server => createHttpServer((_q, res) => res.end('ok'));
  try {
    // a process killed while listening leaves its socket behind
    const child = spawn(process.execPath, ['-e', 'require("node:net").createServer().listen(process.argv[1], () => console.log("up"))', path], { stdio: ['ignore', 'pipe', 'inherit'] });
    await once(child.stdout!, 'data');
    child.kill('SIGKILL');
    await once(child, 'exit');
    assert.ok(statSync(path).isSocket());
    const before = process.umask();
    const server = bound();
    await listenOwnerOnly(server, path);
    assert.equal(process.umask(), before, 'the umask is restored');
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal((await get({ socketPath: path })).body, 'ok');
    await closed(server);

    await listening(live, path);
    await assert.rejects(listenOwnerOnly(bound(), path), /in use/);
    assert.ok(statSync(path).isSocket(), 'the live socket is untouched');
    const link = join(dir, 'link.sock');
    symlinkSync(path, link);
    await assert.rejects(listenOwnerOnly(bound(), link), /not a socket/);
    assert.ok(lstatSync(link).isSymbolicLink());

    const file = join(dir, 'data');
    writeFileSync(file, 'keep');
    await assert.rejects(listenOwnerOnly(bound(), file), /not a socket/);
    assert.equal(readFileSync(file, 'utf8'), 'keep');
  } finally {
    if (live.listening) await closed(live);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('database sizes are walked at most once per cache period, also for concurrent scrapes', async () => {
  const w = new World({ seed: 'metrics-cache', n: 3, t: 2, voters: 1, server: { metrics: { port: 0 } } });
  await w.start();
  try {
    const size = async (): Promise<number> => Number(/^qv_db_size_bytes (\d+)$/m.exec(await w.server.telemetry!.render())![1]);
    const [a, b] = await Promise.all([size(), size()]);
    assert.equal(a, b);
    mkdirSync(join(w.dir, 'elections', 'zz'), { recursive: true });
    writeFileSync(join(w.dir, 'elections', 'zz', 'x.sqlite'), Buffer.alloc(1000));
    assert.equal(await size(), a, 'served from the cache');
  } finally {
    await w.stop();
  }
});

test('the telemetry modules open no outbound connections (QV-31-REQ-003)', () => {
  for (const f of ['metrics.ts', 'metrics-server.ts']) {
    const s = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /\bfetch\(|node:(https|net|tls|dgram|dns)'|\{[^}]*\b(request|get|connect)\b[^}]*\} from 'node:http'/, f);
  }
});
