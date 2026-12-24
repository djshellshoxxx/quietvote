// QV-26-REQ-010, application side of the onion-only profile: one Unix socket, no TCP listener. No tor process is run here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildServer } from '../src/app.ts';
import { resolveConfig, type ServerOptions } from '../src/config.ts';
import { readLauncherConfig } from '../src/launcher-config.ts';

const posix = { skip: process.platform === 'win32' && 'the onion profile is POSIX only' };
const ONION = `http://${'a'.repeat(56)}.onion`;

function fixture(): { dir: string; socketPath: string; options: ServerOptions } {
  const dir = mkdtempSync(join(tmpdir(), 'qv-onion-'));
  mkdirSync(join(dir, 'run'), { mode: 0o750 });
  const socketPath = join(dir, 'run', 'http.sock');
  return { dir, socketPath, options: { dataDir: join(dir, 'data'), publicUrl: ONION, onion: { socketPath, socketMode: '0660', socketGid: process.getgid?.() ?? 0 }, logSink: () => {}, minFreeBytes: 0 } };
}

function get(socketPath: string, path: string): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    request({ socketPath, path, headers: { host: 'hostile.example' } }, (res) => {
      let body = '';
      res.setEncoding('utf8').on('data', (d: string) => (body += d)).on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    }).on('error', reject).end();
  });
}

test('the onion profile serves only on its socket, with an explicit mode and no host or Onion-Location leak', posix, async () => {
  const f = fixture();
  const tcp = (): number => process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap').length;
  const before = tcp();
  const server = buildServer({ ...f.options, metrics: { socketPath: join(f.dir, 'run', 'metrics.sock') } });
  try {
    const started = await server.start();
    assert.equal(tcp(), before, 'no TCP listener');
    assert.equal(started.socketPath, f.socketPath);
    assert.equal(started.port, 0);
    const st = lstatSync(f.socketPath);
    assert.ok(st.isSocket());
    assert.equal(st.mode & 0o777, 0o660);
    assert.equal(st.gid, process.getgid!());
    assert.equal((await get(f.socketPath, '/metrics')).status, 404, 'metrics are never on the onion socket (QV-31-REQ-006)');
    for (const path of ['/api/v1/instance', '/healthz', '/readyz', '/api/v1/elections/none', '/nope']) {
      const r = await get(f.socketPath, path);
      assert.equal(r.headers['onion-location'], undefined, path);
      assert.equal(r.headers['strict-transport-security'], undefined, path);
      const text = JSON.stringify(r.headers) + r.body;
      for (const secret of [f.dir, 'http.sock', '127.0.0.1', 'localhost', 'hostile.example']) assert.ok(!text.includes(secret), `${path} leaks ${secret}`);
    }
  } finally {
    await server.stop();
    assert.ok(!existsSync(f.socketPath), 'the socket is removed on stop');
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test('the onion profile refuses anything that would open a clearnet path or world access', posix, () => {
  const f = fixture();
  const with_ = (change: Partial<ServerOptions>, onion: object = {}): ServerOptions =>
    ({ ...f.options, onion: { ...f.options.onion!, ...onion }, ...change }) as ServerOptions;
  try {
    resolveConfig(f.options);
    resolveConfig(with_({}, { socketMode: '0600', socketGid: undefined }));
    for (const [bad, message] of [
      [with_({ host: '127.0.0.1' }), /host/], [with_({ port: 8080 }), /port/], [with_({ bucketHeader: 'x-forwarded-for' }), /bucketHeader/],
      [with_({ metrics: { port: 9100 } }), /metrics/], [with_({ publicUrl: 'https://vote.example' }), /publicUrl/],
      [with_({ publicUrl: `https://${'a'.repeat(56)}.onion` }), /publicUrl/], [with_({ allowedOrigins: ['https://vote.example'] }), /allowedOrigins/],
      [with_({}, { socketMode: '0666' }), /socketMode/], [with_({}, { socketMode: undefined }), /socketMode/],
      [with_({}, { socketGid: undefined }), /socketGid/], [with_({}, { socketMode: '0600' }), /socketGid/],
      [with_({}, { socketPath: 'relative.sock' }), /socketPath/], [with_({}, { extra: 1 }), /unknown/],
    ] as const) assert.throws(() => resolveConfig(bad), message);
    assert.throws(() => resolveConfig(f.options, 'win32'), /Windows/);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('a world-writable socket directory refuses the start', posix, async () => {
  const f = fixture();
  chmodSync(join(f.dir, 'run'), 0o777);
  const server = buildServer(f.options);
  try {
    await assert.rejects(server.start(), /world-writable/);
    assert.ok(!existsSync(f.socketPath));
  } finally { await server.stop(); rmSync(f.dir, { recursive: true, force: true }); }
});

test('the launcher accepts the shipped onion example and rejects a TCP key added to it', posix, () => {
  const f = fixture();
  try {
    const example = JSON.parse(readFileSync(new URL('../../../deploy/server.onion.example.json', import.meta.url), 'utf8')) as Record<string, unknown>;
    const path = join(f.dir, 'server.json');
    writeFileSync(path, JSON.stringify(example));
    assert.ok(readLauncherConfig(path).onion);
    writeFileSync(path, JSON.stringify({ ...example, port: 8080 }));
    assert.throws(() => readLauncherConfig(path), /bounds|target/);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
