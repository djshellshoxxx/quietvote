// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-14-REQ-009
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findChain } from './check-no-chain.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-no-chain.mjs');

test('the repository has no chain dependency, contract source or chain tooling', () => {
  const { manifests, findings } = findChain();
  assert.ok(manifests > 10, 'the scan saw the package and crate manifests');
  assert.deepEqual(findings, []);
});

test('planted chain dependencies and a contract are found, and the command fails', () => {
  const root = mkdtempSync(join(tmpdir(), 'qv-chain-'));
  const files = {
    'packages/a/package.json': '{"dependencies":{"ethers":"6"},"devDependencies":{"@solana/web3.js":"1"}}',
    'package-lock.json': '{"packages":{"node_modules/x/node_modules/viem":{}}}',
    'rust/a/Cargo.toml': '[dependencies]\nsolana-sdk = "1"\n',
    'py/requirements.txt': 'web3==7.0\n',
    'contracts/Token.sol': 'contract T {}',
    'ok/package.json': '{"dependencies":{"@noble/hashes":"2"}}',
  };
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  const { findings } = findChain(root);
  for (const hit of ['ethers', '@solana/web3.js', 'viem', 'solana-sdk', 'web3', 'Token.sol']) assert.ok(findings.some(f => f.includes(hit)), hit);
  assert.equal(findings.length, 6);
  assert.equal(spawnSync(process.execPath, [script, '--root', root]).status, 1);
});
