// @verifies QV-28-REQ-021
// Startup refusal on a runtime whose SQLite lacks STRICT tables. The old version is injected; no old runtime is run, and
// an old Node.js (below `engines`) is not covered: it cannot load these TypeScript sources at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/qv-server.ts', import.meta.url));
const preload = new URL('./helpers/old-sqlite.ts', import.meta.url).href;

test('the server refuses to start on SQLite older than 3.37 and says why', { timeout: 60_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-runtime-'));
  try {
    const config = join(dir, 'server.json');
    writeFileSync(config, JSON.stringify({ dataDir: join(dir, 'data'), publicUrl: 'http://127.0.0.1:8080', registrationMode: 'closed', port: 0 }));
    for (const version of ['3.36.0', '2.8.17']) {
      const run = spawnSync(process.execPath, ['--import', preload, bin, '--config', config],
        { encoding: 'utf8', timeout: 20_000, env: { ...process.env, QV_TEST_SQLITE_VERSION: version } });
      assert.equal(run.status, 1, run.stderr);
      assert.match(run.stderr, /SQLite >= 3\.37 \(STRICT tables\) required/);
      assert.doesNotMatch(run.stdout, /listening/);
    }
    assert.ok(!readdirSync(join(dir, 'data'), { recursive: true, encoding: 'utf8' }).some((f) => f.endsWith('.sqlite-wal')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the declared engine range is at least the one the specification requires', () => {
  const engines = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node as string;
  const [, major, minor] = /^>=(\d+)\.(\d+)$/.exec(engines)!;
  assert.ok(Number(major) > 22 || (Number(major) === 22 && Number(minor) >= 16), engines);
});
