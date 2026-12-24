#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-24-REQ-006
//
// Format check for QV-24 section 5.3 waivers. The file is trace/waivers.yaml written in the JSON subset of YAML (this
// repository has no YAML dependency): a list of entries. No file, or an empty list, is valid. It never creates a waiver.
// It CANNOT check: that approvers are real people who approved, that one is the security lead, signatures, renewal count,
// the grant date (90 days is measured from today), or which requirements sit behind gates SG-1..SG-6 and SG-9.
// Usage: node scripts/check-waivers.mjs [--root <dir>] [--release-notes <file>] [waivers-file]
// Exit: 0 ok, 1 findings, 2 usage or unreadable input.
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InputError, readRegular } from './release-input.mjs';
import { parseSpec, RETAINED_DRAFTS } from './trace.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIELDS = ['id', 'requirement', 'reason', 'risk', 'compensatingControls', 'approvedBy', 'expires', 'releaseScope'];
export const UNCHECKED = 'not checked: approver identity or authenticity, security lead, signature, renewal count, grant date, SG gate exclusions';
const filled = (v) => typeof v === 'string' && v.trim() !== '' && !/\[(?:FILL|OWNER|PLACEHOLDER)|\bTBD\b/i.test(v);

export function requirementIds(root) {
  const docs = join(root, 'docs');
  return new Set(readdirSync(docs).filter(f => /^\d{2}-.*\.md$/.test(f) && !RETAINED_DRAFTS.has(f))
    .flatMap(f => parseSpec(readRegular(join(docs, f), { text: true, maxBytes: 8 * 1024 * 1024 }).text, f).map(r => r.id)));
}

export function checkWaivers(text, { requirements, today = new Date(), releaseNotes } = {}) {
  let list;
  try { list = JSON.parse(text); } catch { return { waivers: 0, findings: ['waiver file must be a JSON-form YAML list'] }; }
  if (!Array.isArray(list)) return { waivers: 0, findings: ['waiver file must be a list'] };
  const findings = [], seen = new Set();
  const now = Date.parse(`${today.toISOString().slice(0, 10)}T00:00:00Z`);
  list.forEach((w, i) => {
    const at = typeof w?.id === 'string' && /^QV-WVR-\d{4}-\d{3}$/.test(w.id) ? w.id : `entry ${i + 1}`;
    const bad = (why) => findings.push(`${at}: ${why}`);
    if (w === null || typeof w !== 'object' || Array.isArray(w)) return bad('not an object');
    if (Object.keys(w).some(k => !FIELDS.includes(k))) bad('unknown field');
    if (at !== w.id) bad('id must be QV-WVR-<yyyy>-<nnn>');
    else if (seen.has(w.id)) bad('duplicate id');
    seen.add(w.id);
    if (typeof w.requirement !== 'string' || !requirements.has(w.requirement)) bad('requirement is not a defined requirement id');
    for (const k of ['reason', 'risk', 'releaseScope']) if (!filled(w[k])) bad(`${k} is missing`);
    const controls = [w.compensatingControls].flat();
    if (controls.length === 0 || !controls.every(filled)) bad('compensatingControls is missing');
    const approvers = Array.isArray(w.approvedBy) ? w.approvedBy : [];
    if (approvers.length !== 2 || !approvers.every(filled) || new Set(approvers.map(a => String(a).trim().toLowerCase())).size !== 2) bad('approvedBy needs two different named approvers');
    const time = /^\d{4}-\d{2}-\d{2}$/.test(w.expires) ? Date.parse(`${w.expires}T00:00:00Z`) : NaN;
    if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== w.expires) bad('expires must be YYYY-MM-DD');
    else if (time < now) bad('expired');
    else if (time - now > 90 * 86400000) bad('expires more than 90 days from today');
    if (releaseNotes !== undefined && at === w.id && !releaseNotes.includes(w.id)) bad('not listed in the release notes');
  });
  return { waivers: list.length, findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let root = ROOT, notes, file;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root' && args[i + 1]) root = resolve(args[++i]);
    else if (args[i] === '--release-notes' && args[i + 1]) notes = resolve(args[++i]);
    else if (!args[i].startsWith('-') && file === undefined) file = resolve(args[i]);
    else { console.error('Usage: node scripts/check-waivers.mjs [--root <dir>] [--release-notes <file>] [waivers-file]'); process.exit(2); }
  }
  try {
    const path = file ?? join(root, 'trace/waivers.yaml');
    const text = file === undefined && !existsSync(path) ? '[]' : readRegular(path, { text: true }).text;
    const releaseNotes = notes === undefined ? undefined : readRegular(notes, { text: true }).text;
    const result = checkWaivers(text, { requirements: requirementIds(root), releaseNotes });
    for (const finding of result.findings) console.error(finding);
    console.log(`waivers: ${result.waivers}, findings: ${result.findings.length}; ${UNCHECKED}`);
    process.exitCode = result.findings.length === 0 ? 0 : 1;
  } catch (error) {
    console.error(`check-waivers: ${error instanceof InputError ? error.code : error.message}`);
    process.exitCode = 2;
  }
}
