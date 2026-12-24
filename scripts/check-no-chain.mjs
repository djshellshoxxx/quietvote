#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-14-REQ-009 (dependency and source scan only)
//
// Fails on a blockchain or token dependency (QV-ADR-012): chain SDKs in npm, Cargo or Python manifests and lockfiles, contract
// sources and chain tool configuration. It cannot see how the project is funded or whether voting rights are sold.
// Usage: node scripts/check-no-chain.mjs [--root <dir>]     Exit: 0 clean, 1 findings, 2 usage or unreadable input.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'target', '.git', 'dist', '__pycache__']);
const NAME = /^(?:web3(?:$|[-.])|ethers(?:$|-)|viem$|wagmi$|@wagmi\/|@ethersproject\/|@solana\/|solana(?:$|-)|bitcoin(?:$|js|-)|@openzeppelin\/|openzeppelin|hardhat(?:$|-)|@nomicfoundation\/|truffle(?:$|-)|@polkadot\/|substrate(?:$|-)|@cosmjs\/|@cosmos(?:js)?\/|near-api|aptos|@aptos-labs\/|@mysten\/|starknet|@circle-fin\/|alloy(?:$|-)|opentimestamps|javascript-opentimestamps)/i;
const FILE = /\.(?:sol|vy|move)$|^(?:hardhat\.config\..+|foundry\.toml|truffle-config\.js|Anchor\.toml)$/;

function names(file, text) {
  if (file === 'package.json') {
    const j = JSON.parse(text);
    return ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].flatMap(k => Object.keys(j[k] ?? {}));
  }
  if (file === 'package-lock.json') return Object.keys(JSON.parse(text).packages ?? {}).filter(k => k.includes('node_modules/')).map(k => k.slice(k.lastIndexOf('node_modules/') + 13));
  if (file === 'Cargo.lock') return [...text.matchAll(/^name = "([^"]+)"/gm)].map(m => m[1]);
  if (file === 'Cargo.toml') return [...text.matchAll(/^\s*([A-Za-z0-9_-]+)\s*=\s*(?:"|\{)/gm)].map(m => m[1]);
  if (/^requirements.*\.txt$/.test(file)) return text.split(/\r?\n/).map(l => /^\s*([A-Za-z0-9_.-]+)/.exec(l)?.[1]).filter(Boolean);
  if (file === 'pyproject.toml') return [...text.matchAll(/["']([A-Za-z0-9_.-]+)\s*(?:[<>=~!;\[][^"']*)?["']/g)].map(m => m[1]);
  return [];
}

export function findChain(root = ROOT) {
  const findings = [];
  let manifests = 0;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (!SKIP.has(entry.name)) walk(path); continue; }
      const at = relative(root, path).split(sep).join('/');
      if (FILE.test(entry.name)) findings.push(`${at}: contract source or chain tool configuration`);
      if (!/^(?:package(?:-lock)?\.json|Cargo\.(?:toml|lock)|requirements.*\.txt|pyproject\.toml)$/.test(entry.name)) continue;
      manifests++;
      for (const name of new Set(names(entry.name, readFileSync(path, 'utf8')))) if (NAME.test(name)) findings.push(`${at}: chain dependency ${name}`);
    }
  };
  walk(root);
  return { manifests, findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 0 && !(args.length === 2 && args[0] === '--root')) { console.error('Usage: node scripts/check-no-chain.mjs [--root <dir>]'); process.exit(2); }
  try {
    const { manifests, findings } = findChain(args[1] ? resolve(args[1]) : ROOT);
    for (const finding of findings) console.error(finding);
    console.log(`manifests scanned: ${manifests}, chain findings: ${findings.length}; funding practice is not checked`);
    process.exitCode = findings.length === 0 ? 0 : 1;
  } catch (error) { console.error(`check-no-chain: ${error.message}`); process.exitCode = 2; }
}
