#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-11-REQ-016
//
// Looks for test hooks in (a) the production web build output and (b) what each package entry point exports.
// Hooks known to exist today are listed in scripts/test-hooks-known-gaps.json: for those QV-11-REQ-016 / QV-34-REQ-013
// are NOT met. The default run fails when the found set differs from that list; --release fails while any hook exists.
// Dependency-injection parameters that only take effect when a caller passes its own function are not treated as hooks.
// Usage: node scripts/check-test-hooks.mjs [--release] [--web <built-dir>]     Exit: 0 ok, 1 findings, 2 usage or error.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Strings and property names that survive minification.
const WEB_MARKERS = ['QV-STREAM-RNG', 'QuietVote test vectors v1', 'allowWeak'];
const HOOK_EXPORT = /^(?:streamRng|constantRng|vecrng)$|^__test|ForTests?$|testOnly/;

export function scanBuild(dir) {
  const findings = [];
  let files = 0;
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) { walk(path); continue; }
      files++;
      const text = readFileSync(path, 'utf8');
      for (const marker of WEB_MARKERS) if (text.includes(marker)) findings.push(`web:${relative(dir, path).split(sep).join('/')}:${marker}`);
    }
  };
  walk(dir);
  if (files === 0) throw new Error('the build directory is empty');
  return findings;
}

export async function scanEntryPoints(root = ROOT) {
  const findings = [];
  for (const name of readdirSync(join(root, 'packages')).sort()) {
    const manifest = join(root, 'packages', name, 'package.json');
    if (!existsSync(manifest)) continue;
    for (const [subpath, target] of Object.entries(JSON.parse(readFileSync(manifest, 'utf8')).exports ?? {})) {
      const loaded = await import(pathToFileURL(join(root, 'packages', name, target)).href);
      for (const symbol of Object.keys(loaded)) if (HOOK_EXPORT.test(symbol)) findings.push(`export:${name}:${subpath}:${symbol}`);
      // Behavioural probe: does the exported sealer accept a work factor below the production floor when asked?
      if (typeof loaded.sealWithPassphrase === 'function') {
        try {
          await loaded.sealWithPassphrase(new Uint8Array(1), 'probe passphrase', { bytes: (n) => new Uint8Array(n) }, { logN: 4, allowWeak: true });
          findings.push(`option:${name}:${subpath}:sealWithPassphrase.allowWeak`);
        } catch { /* refused: no hook */ }
      }
    }
  }
  return findings;
}

export function compare(found, known) {
  return { added: found.filter(f => !known.includes(f)), gone: known.filter(k => !found.includes(k)) };
}

async function main(args) {
  let release = false, web;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--release') release = true;
    else if (args[i] === '--web' && args[i + 1]) web = resolve(args[++i]);
    else { console.error('Usage: node scripts/check-test-hooks.mjs [--release] [--web <built-dir>]'); return 2; }
  }
  let temporary;
  try {
    if (web === undefined) {
      temporary = mkdtempSync(join(tmpdir(), 'qv-hooks-'));
      web = join(temporary, 'site');
      const { buildSite } = await import(pathToFileURL(join(ROOT, 'packages/web/src/build/site.ts')).href);
      await buildSite(web);
    }
    const found = [...scanBuild(web), ...await scanEntryPoints()].sort();
    const known = JSON.parse(readFileSync(join(ROOT, 'scripts/test-hooks-known-gaps.json'), 'utf8')).hooks;
    const { added, gone } = compare(found, known);
    for (const f of found) console.log(`${known.includes(f) ? 'KNOWN GAP (QV-11-REQ-016 not met)' : 'NEW TEST HOOK'}: ${f}`);
    for (const f of gone) console.log(`listed as known but no longer found, remove it from the list: ${f}`);
    console.log(`test hooks found: ${found.length}, new: ${added.length}, stale: ${gone.length}`);
    return added.length > 0 || gone.length > 0 || (release && found.length > 0) ? 1 : 0;
  } finally {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2)).catch((error) => { console.error(`check-test-hooks: ${error.message}`); return 2; });
}
