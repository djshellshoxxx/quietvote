// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-08-REQ-014 (partial: the score is checked by the CI step this file requires)
// @verifies QV-08-REQ-013 (partial: the base image has a shell; no image scan)
// @verifies QV-07-REQ-065 (partial: the settings in the files; no container scan, and compose does not restrict egress)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../deploy/${name}`, import.meta.url), 'utf8');
/** Non-comment lines, trimmed. Both files are small and hand-written; no YAML parser is a dependency here. */
const lines = (name) => read(name).split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));

test('the systemd unit runs unprivileged, confined and within resource limits', () => {
  const unit = lines('quietvote.service');
  const need = ['User=quietvote', 'NoNewPrivileges=true', 'ProtectSystem=strict', 'PrivateTmp=true', 'CapabilityBoundingSet=',
    'AmbientCapabilities=', 'SystemCallFilter=@system-service', 'SystemCallArchitectures=native', 'UMask=0077',
    'StateDirectory=quietvote', 'StateDirectoryMode=0700', 'IPAddressDeny=any', 'MemoryMax=768M', 'MemorySwapMax=0',
    'CPUQuota=200%', 'TasksMax=256', 'PrivateDevices=true', 'RestrictNamespaces=true', 'ProtectKernelTunables=true',
    'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK', 'SystemCallFilter=~@privileged @resources', 'SystemCallFilter=@chown'];
  assert.deepEqual(need.filter((l) => !unit.includes(l)), []);
  // Only loopback ships open; an operator adds peers.
  assert.deepEqual(unit.filter((l) => l.startsWith('IPAddressAllow=')), ['IPAddressAllow=localhost']);
  assert.ok(!unit.some((l) => l.startsWith('ReadWritePaths=')), 'only StateDirectory is writable');
  // Node would not start with the first; the onion profile's socketGid would fail with the second.
  assert.ok(!unit.some((l) => /^(MemoryDenyWriteExecute|PrivateUsers)=(true|yes)$/.test(l)));
});

test('the compose file runs read-only, without capabilities, within limits, on a separate data volume', () => {
  const file = lines('compose.example.yml');
  const need = ['read_only: true', '- no-new-privileges:true', '- ALL', 'mem_limit: ${QV_MEMORY:-768m}',
    'memswap_limit: ${QV_MEMORY:-768m}', 'cpus: ${QV_CPUS:-1.0}', 'pids_limit: 256', '- ./data:/var/lib/quietvote',
    '- ./server.json:/etc/quietvote/server.json:ro', '- "127.0.0.1:8080:8080"'];
  assert.deepEqual(need.filter((l) => !file.includes(l)), []);
  assert.ok(file.some((l) => l.startsWith('- /tmp:')), 'private tmpfs');
  assert.ok(!file.some((l) => /privileged|unconfined|cap_add|network_mode|^user:/.test(l)), 'nothing loosens the defaults');
});

test('the image runs as node and creates owner-only files', () => {
  const image = lines('Dockerfile');
  assert.deepEqual(image.filter((l) => l.startsWith('USER ')), ['USER node']);
  assert.ok(image.includes('ENTRYPOINT ["node", "--import", "./deploy/umask.mjs", "packages/server/bin/qv-server.ts"]'));
  assert.ok(image.includes('COPY deploy/umask.mjs ./deploy/umask.mjs'));
});

test('CI scores the unit and fails above the QV-08-REQ-014 limit', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  // --threshold is in tenths: 25 is an exposure level of 2.5.
  assert.match(ci, /run: systemd-analyze security --offline=true --no-pager --threshold=25 deploy\/quietvote\.service$/m);
});

test('CI builds the image and runs the read-only smoke test', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci, /run: sh deploy\/smoke\.sh$/m);
  const smoke = lines('smoke.sh').join('\n');
  for (const flag of ['--read-only', '--cap-drop=ALL', '--network none', 'no-new-privileges:true']) assert.ok(smoke.includes(flag), flag);
});
