// @verifies QV-01-REQ-003
// A full election export is verified by the real `qv-verify` executable in a tree that holds only the verifier and the
// packages below it (no server, web, cli or trustee) with the network disabled. The server is used only to make the input.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bytesToHex } from '@quietvote/crypto';
import { expectedLogId, signRecord } from '@quietvote/protocol';
import { fullElectionWorld } from './isolated-world.ts';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));

// Every way out that Node offers is replaced by a throw; the probe below proves the replacement holds.
const NO_NETWORK = `
import net from 'node:net'; import dns from 'node:dns'; import dgram from 'node:dgram'; import { syncBuiltinESMExports } from 'node:module';
const refuse = () => { throw new Error('NETWORK_DISABLED'); };
net.Socket.prototype.connect = refuse; net.Server.prototype.listen = refuse;
dgram.Socket.prototype.send = refuse; dgram.Socket.prototype.bind = refuse; dgram.Socket.prototype.connect = refuse;
for (const target of [dns, dns.promises]) for (const name of Object.keys(target)) if (/^(lookup|resolve|reverse)/.test(name)) target[name] = refuse;
for (const name of ['fetch', 'WebSocket', 'EventSource']) globalThis[name] = refuse;
syncBuiltinESMExports();
`;
const PROBE = `
import net from 'node:net'; import { lookup } from 'node:dns/promises';
const results = [];
for (const [name, attempt] of [['connect', () => net.connect(9, '127.0.0.1')], ['dns', () => lookup('localhost')], ['fetch', () => fetch('http://127.0.0.1:9')]]) {
  try { await attempt(); results.push(name + ':open'); } catch (e) { results.push(name + ':' + e.message); }
}
for (const name of ['server', 'web', 'cli', 'trustee']) {
  try { await import('@quietvote/' + name); results.push(name + ':present'); } catch (e) { results.push(name + ':' + e.code); }
}
console.log(results.join(' '));
`;

function sandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'qv-isolated-'));
  mkdirSync(join(dir, 'node_modules', '@quietvote'), { recursive: true });
  for (const name of ['crypto', 'protocol', 'board', 'verifier']) {
    for (const part of ['package.json', 'src', ...(name === 'verifier' ? ['canary'] : [])]) cpSync(join(REPO, 'packages', name, part), join(dir, 'packages', name, part), { recursive: true });
    symlinkSync(join(dir, 'packages', name), join(dir, 'node_modules', '@quietvote', name), 'junction');
  }
  cpSync(join(REPO, 'node_modules', '@noble'), join(dir, 'node_modules', '@noble'), { recursive: true, dereference: true });
  writeFileSync(join(dir, 'no-network.mjs'), NO_NETWORK);
  writeFileSync(join(dir, 'probe.mjs'), PROBE);
  return dir;
}

test('the verifier passes a full-election export with the network disabled and no server package', { timeout: 600_000 }, async () => {
  const dir = sandbox();
  const w = fullElectionWorld('isolated-verifier', expectedLogId);
  try {
    await w.run(signRecord);
    const serverKey = bytesToHex((await w.server.pool.get(w.electionId))!.srvPk);
    const exported = await w.get(`/api/v1/elections/${w.electionId}/export.json?board=1`);
    assert.equal(exported.status, 200, exported.text);
    writeFileSync(join(dir, 'election.json'), exported.text);
    await w.stop();

    // A network namespace with no interfaces as well, where the host allows one (Linux).
    const unshare = process.platform === 'linux' && spawnSync('unshare', ['-rn', 'true']).status === 0;
    const node = (args: string[]) => {
      const argv = ['--import', pathToFileURL(join(dir, 'no-network.mjs')).href, ...args];
      return spawnSync(unshare ? 'unshare' : process.execPath, unshare ? ['-rn', process.execPath, ...argv] : argv, { cwd: dir, encoding: 'utf8', timeout: 300_000, env: { PATH: process.env.PATH ?? '' } });
    };
    const probe = node(['probe.mjs']);
    assert.equal(probe.stdout.trim(), 'connect:NETWORK_DISABLED dns:NETWORK_DISABLED fetch:NETWORK_DISABLED server:ERR_MODULE_NOT_FOUND web:ERR_MODULE_NOT_FOUND cli:ERR_MODULE_NOT_FOUND trustee:ERR_MODULE_NOT_FOUND', probe.stderr);
    assert.ok(!existsSync(join(dir, 'packages', 'server')));

    const bin = join('packages', 'verifier', 'src', 'bin.ts');
    const full = node([bin, 'election.json', '--json', '--extra-author-key', serverKey, '--content-only']);
    assert.equal(full.status, 0, full.stdout + full.stderr);
    const report = JSON.parse(full.stdout);
    assert.equal(report.verdict, 'PASS');
    assert.equal(report.selfTest.ok, true);
    assert.equal(report.counts.counted, 4);
    // Without the content-only scope the same offline run is INCOMPLETE (the fixture has no witnesses), never a pass.
    assert.equal(node([bin, 'election.json', '--extra-author-key', serverKey]).status, 3);
  } finally {
    await w.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
