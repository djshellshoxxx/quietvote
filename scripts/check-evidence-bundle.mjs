#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-24-REQ-010 (bundle structure only)
//
// Structural check of evidence/<release>/ against QV-24 sections 6.1(e) and 10: every listed item is present, manifest.json
// is well formed and its artifact hashes match, and waivers.yaml passes the waiver check. It does not judge whether the
// evidence is sufficient, evaluate gate results, verify signatures or check the release-manifest hash pin (the
// qv-release/1 schema in QV-19 section 10.1 has no field for it).
// Usage: node scripts/check-evidence-bundle.mjs <evidence-dir>     Exit: 0 complete, 1 findings, 2 usage or unreadable.
import { lstatSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWaivers, requirementIds } from './check-waivers.mjs';
import { evidencePath, InputError, readRegular } from './release-input.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const FILES = ['manifest.json', 'rtm.json', 'waivers.yaml', 'claims-lint.log', 'known-bad-versions.json'];
export const DIRS = ['test-results', 'vectors', 'repro', 'sbom', 'provenance', 'reviews', 'privacy-canary', 'drills'];
const obj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const filled = (v) => typeof v === 'string' && v !== '';
const big = { text: true, maxBytes: 16 * 1024 * 1024 };

export function checkEvidenceBundle(dir, { requirements = requirementIds(ROOT), today = new Date() } = {}) {
  const findings = [];
  const kind = (path) => { try { const s = lstatSync(path); return s.isDirectory() ? 'dir' : s.isFile() ? 'file' : 'other'; } catch { return 'none'; } };
  if (kind(dir) !== 'dir') throw new InputError('not_a_directory');
  const read = (name) => {
    try { return readRegular(join(dir, name), big).text; }
    catch (error) { findings.push(`${name}: ${error.code ?? 'unreadable'}`); return undefined; }
  };
  const json = (name) => {
    const text = read(name);
    if (text === undefined) return undefined;
    try { return JSON.parse(text); } catch { findings.push(`${name}: not JSON`); return undefined; }
  };
  for (const name of DIRS) if (kind(join(dir, name)) !== 'dir' || readdirSync(join(dir, name)).length === 0) findings.push(`${name}/: missing or empty`);
  json('rtm.json');
  json('known-bad-versions.json');
  read('claims-lint.log');
  const waivers = read('waivers.yaml');
  if (waivers !== undefined) findings.push(...checkWaivers(waivers, { requirements, today }).findings.map(f => `waivers.yaml: ${f}`));
  const manifest = json('manifest.json');
  if (manifest !== undefined) {
    const bad = (why) => findings.push(`manifest.json: ${why}`);
    if (!obj(manifest)) bad('not an object');
    else {
      if (manifest.release !== basename(resolve(dir))) bad('release does not match the directory name');
      if (!/^[0-9a-f]{40}$/.test(manifest.commit)) bad('commit must be 40 hex characters');
      if (!filled(manifest.created) || Number.isNaN(Date.parse(manifest.created))) bad('created is not a timestamp');
      if (!obj(manifest.gates)) bad('gates must be an object');
      if (!Array.isArray(manifest.signatures) || manifest.signatures.length === 0 || !manifest.signatures.every(s => filled(s?.keyId) && filled(s?.sig))) bad('signatures are missing (presence only; never verified here)');
      if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) bad('artifacts must be a non-empty list');
      else {
        const ids = new Set();
        manifest.artifacts.forEach((a, i) => {
          if (!obj(a) || ![a.id, a.kind, a.path, a.sha256].every(filled) || !Array.isArray(a.covers)) return bad(`artifact ${i + 1} is incomplete`);
          if (!a.id.startsWith(`QV-EVD-${manifest.release}-`) || ids.has(a.id)) bad(`artifact ${i + 1} has a wrong or duplicate id`);
          ids.add(a.id);
          try {
            if (readRegular(evidencePath(resolve(dir), a.path), { maxBytes: 64 * 1024 * 1024 }).sha256 !== a.sha256) bad(`hash mismatch: artifact ${i + 1}`);
          } catch (error) { bad(`artifact ${i + 1}: ${error.code ?? 'unreadable'}`); }
        });
      }
    }
  }
  return { findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || args[0].startsWith('-')) {
    console.error('Usage: node scripts/check-evidence-bundle.mjs <evidence-dir>');
    process.exit(2);
  }
  try {
    const { findings } = checkEvidenceBundle(resolve(args[0]));
    for (const finding of findings) console.error(finding);
    console.log(`evidence bundle findings: ${findings.length}; structure only: signatures, approvers and gate results are not verified`);
    process.exitCode = findings.length === 0 ? 0 : 1;
  } catch (error) {
    console.error(`check-evidence-bundle: ${error instanceof InputError ? error.code : error.message}`);
    process.exitCode = 2;
  }
}
