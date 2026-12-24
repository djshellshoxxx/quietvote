// @verifies QV-28-REQ-016
// disk-guard.test.ts injects the free-space fault (507, reads continue). This covers the floor itself: the default meets
// max(500 MiB, 5 x the largest request) and an operator cannot configure less.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HARD, resolveConfig } from '../src/config.ts';
import { readLauncherConfig } from '../src/launcher-config.ts';

const MIB = 1024 * 1024;

test('the free-space floor defaults to the required value and the launcher refuses a lower one', () => {
  assert.ok(resolveConfig({ dataDir: '/unused' }).minFreeBytes >= Math.max(500 * MIB, 5 * HARD.maxRequestBytes));
  const dir = mkdtempSync(join(tmpdir(), 'qv-reserve-'));
  try {
    const path = join(dir, 'server.json');
    const read = (minFreeBytes: number): unknown => {
      writeFileSync(path, JSON.stringify({ dataDir: dir, publicUrl: 'http://127.0.0.1:8080', registrationMode: 'closed', minFreeBytes }));
      return readLauncherConfig(path);
    };
    for (const low of [0, 1, 500 * MIB - 1]) assert.throws(() => read(low), /minFreeBytes/, String(low));
    assert.ok(read(500 * MIB));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
