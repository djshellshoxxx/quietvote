// @verifies QV-30-REQ-032
// A real server process ends on an unhandled exception or rejection, says so without the error's content, and the next start
// treats the stop as unclean.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { PRIVATE_VALUES } from './helpers/fault-inject.ts';

const bin = fileURLToPath(new URL('../bin/qv-server.ts', import.meta.url));
const preload = new URL('./helpers/fault-inject.ts', import.meta.url).href;

interface Child { child: ChildProcess; output: () => string; exited: Promise<unknown[]> }
async function start(t: TestContext, config: string): Promise<Child> {
  const child = spawn(process.execPath, ['--import', preload, bin, '--config', config], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  t.after(() => { child.kill('SIGKILL'); });
  let out = '';
  const exited = once(child, 'close');
  await new Promise<void>((resolve, reject) => {
    const read = (chunk: string): void => { out += chunk; if (out.includes('"listening"')) resolve(); };
    child.stdout!.setEncoding('utf8').on('data', read);
    child.stderr!.setEncoding('utf8').on('data', read);
    child.once('exit', (code) => reject(new Error(`server exited ${code}: ${out}`)));
  });
  return { child, output: () => out, exited };
}
function read(dataDir: string, sql: string): unknown {
  const db = new DatabaseSync(join(dataDir, 'control.sqlite'), { readOnly: true });
  try { return Object.values(db.prepare(sql).get()!)[0]; } finally { db.close(); }
}

for (const [fault, code] of [['fault:exception', 'UNCAUGHT_EXCEPTION'], ['fault:rejection', 'UNHANDLED_REJECTION']] as const) {
  test(`${code}: the server exits 1, logs no error content and is seen as unclean next time`, { timeout: 60_000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'qv-fatal-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const dataDir = join(dir, 'data'), config = join(dir, 'config.json');
    writeFileSync(config, JSON.stringify({ dataDir, publicUrl: 'http://127.0.0.1:8080', registrationMode: 'closed', port: 0 }));

    const first = await start(t, config);
    first.child.send(fault);
    assert.deepEqual(await first.exited, [1, null], first.output());
    assert.match(first.output(), new RegExp(`^qv-server: fatal ${code}; stopping$`, 'm'));
    for (const value of [...PRIVATE_VALUES, '    at ', 'Error:']) assert.ok(!first.output().includes(value), value);
    assert.equal(read(dataDir, "SELECT value FROM instance_meta WHERE key='server_run_state'"), 'running', 'not recorded as a clean stop');

    // The data lock is left in place on purpose; the operator removes it once no process uses the volume.
    rmdirSync(join(dataDir, '.qv-server.lock'));
    const next = await start(t, config);
    for (let i = 0; i < 500 && read(dataDir, "SELECT COUNT(*) FROM operator_audit WHERE action='self_audit.sweep'") === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(read(dataDir, "SELECT COUNT(*) FROM operator_audit WHERE action='self_audit.sweep'"), 1, 'the audit owed after an unclean stop ran');
    next.child.send('qv-server:shutdown');
    assert.deepEqual(await next.exited, [0, null], next.output());
    assert.equal(read(dataDir, "SELECT value FROM instance_meta WHERE key='server_run_state'"), 'stopped');
  });
}
