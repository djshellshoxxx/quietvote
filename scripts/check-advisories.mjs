#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-33-REQ-007 QV-27-REQ-013 QV-33-REQ-008
//
// Checks advisories/QV-SA-YYYY-NNN.md: the QV-33 section 8 fields, the Critical/High post-mortem rule (QV-27-REQ-013), the
// presence of a detached signature file (never verified here; signing is external), and, for every fixed vulnerability,
// that the advisory id appears in a test name AND in a trace/links.json row (QV-33-REQ-008). Zero advisories passes.
// Usage: node scripts/check-advisories.mjs [--root <dir>]     Exit: 0 ok, 1 findings, 2 usage or unreadable input.
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InputError, readRegular } from './release-input.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const FIELDS = ['Severity', 'CVE', 'CWE', 'Published', 'Reported', 'Reporter(s)', 'Affected components', 'Fixed versions',
  'Protocol versions affected', 'Security properties affected', 'Summary', 'Impact', 'Impact on active elections', 'Who must act',
  'Workaround / mitigation', 'Detection', 'Technical details', 'Timeline (UTC)', 'Credits', 'References'];
const ROLES = ['Voters', 'Stewards/organizers', 'Trustees', 'Operators/self-hosters'];
const NAME = /^(QV-SA-\d{4}-\d{3})\.md$/;
const SIDE = /^(?:README\.md|QV-SA-\d{4}-\d{3}\.(?:md\.asc|md\.minisig|asc|minisig|json))$/;

const day = (text) => {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(text ?? '');
  const time = match ? Date.parse(`${match[0]}T00:00:00Z`) : NaN;
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== match[0] ? null : time;
};

/** Findings for one advisory document; `fixed` says whether REQ-008 linkage applies. */
export function checkAdvisory(id, text, today = new Date()) {
  const findings = [];
  const body = text.replace(/<!--[\s\S]*?-->/g, '');
  if (!body.split(/\r?\n/).some(line => line.startsWith(`# ${id} `))) findings.push('title does not start with the advisory id');
  if (/\[FILL|\bTBD\b/.test(body)) findings.push('unfilled template value');
  const labels = [...body.matchAll(/\*\*([^*\n]+?):\*\*/g)];
  const values = new Map();
  labels.forEach((match, i) => {
    const label = match[1];
    if (![...FIELDS, 'Post-mortem'].includes(label)) return;
    if (values.has(label)) findings.push(`field given twice: ${label}`);
    values.set(label, body.slice(match.index + match[0].length, labels[i + 1]?.index ?? body.length).replace(/\s*(?:^|\n|·)\s*-?\s*$/, '').trim());
  });
  for (const field of FIELDS) if (!values.get(field)) findings.push(`missing or empty field: ${field}`);
  const who = values.get('Who must act') ?? '';
  for (const role of ROLES) if (!new RegExp(`^\\s*-\\s*${role.replace(/[/]/g, '\\/')}:[ \\t]*\\S`, 'm').test(who)) findings.push(`who must act lacks: ${role}`);
  const severity = /^(Critical|High|Medium|Low)\b/.exec(values.get('Severity') ?? '')?.[1];
  if (values.get('Severity') && !severity) findings.push('severity must start with Critical, High, Medium or Low');
  const published = day(values.get('Published'));
  if (values.get('Published') && published === null) findings.push('Published is not a date');
  if (values.get('Reported') && day(values.get('Reported')) === null) findings.push('Reported is not a date');
  if (severity === 'Critical' || severity === 'High') {
    const postMortem = values.get('Post-mortem') ?? '';
    const due = /^due (\d{4}-\d{2}-\d{2})\b/.exec(postMortem);
    if (due) {
      const limit = day(due[1]);
      if (limit === null || published === null || limit > published + 30 * 86400000) findings.push('post-mortem due date is not within 30 days of Published');
      else if (today.getTime() >= limit + 86400000) findings.push('post-mortem is overdue: give its link');
    } else if (!/(?:https:\/\/\S+|\]\([^)\s]+\)|\S+\.md\b)/.test(postMortem)) {
      findings.push('Critical/High needs a post-mortem link or "due YYYY-MM-DD"');
    }
  }
  return { findings, fixed: !/^none\b/i.test(values.get('Fixed versions') ?? '') };
}

function testFiles(root) {
  const found = [];
  const walk = (dir) => {
    for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (!['node_modules', 'target', '.git', 'dist', '__pycache__'].includes(entry.name)) walk(path); }
      else if (entry.isFile() && /(?:\.test\.(?:ts|mjs|js)|^test_.*\.py|\.rs)$/.test(entry.name)) found.push(path);
    }
  };
  for (const dir of ['packages', 'scripts', 'verifier-py', 'rust']) walk(join(root, dir));
  return found;
}

/** True when the id is part of a test NAME (not merely mentioned in a comment or a fixture body). */
export function namedInTest(id, path, text) {
  const snake = id.toLowerCase().replaceAll('-', '_');
  if (path.endsWith('.py')) return new RegExp(`^\\s*def test_\\w*${snake}`, 'm').test(text);
  if (path.endsWith('.rs')) return new RegExp(`#\\[test\\][^\\n]*\\n(?:\\s*#\\[[^\\n]*\\n)*\\s*(?:async )?fn \\w*${snake}`).test(text);
  return new RegExp(`^\\s*(?:test|it|describe)(?:\\.\\w+)?\\(\\s*(['"\`])(?:(?!\\1)[^\\n])*${id}`, 'm').test(text);
}

export function checkAdvisories(root = ROOT, today = new Date()) {
  const dir = join(root, 'advisories');
  const names = existsSync(dir) ? readdirSync(dir).sort() : [];
  const findings = [];
  const fixed = [];
  let advisories = 0;
  for (const name of names) {
    const id = NAME.exec(name)?.[1];
    if (!id) { if (!SIDE.test(name)) findings.push(`advisories/${name}: not an advisory, signature or OSV file name`); continue; }
    advisories++;
    const result = checkAdvisory(id, readRegular(join(dir, name), { text: true }).text, today);
    findings.push(...result.findings.map(f => `${id}: ${f}`));
    if (result.fixed) fixed.push(id);
    if (!['.md.asc', '.md.minisig', '.asc', '.minisig'].some(ext => names.includes(`${id}${ext}`))) findings.push(`${id}: no detached signature file`);
  }
  if (fixed.length > 0) {
    const tests = testFiles(root).map(path => [path, readRegular(path, { text: true, maxBytes: 8 * 1024 * 1024 }).text]);
    const linksPath = join(root, 'trace/links.json');
    let rows = {};
    if (existsSync(linksPath)) {
      try { rows = JSON.parse(readRegular(linksPath, { text: true, maxBytes: 8 * 1024 * 1024 }).text).requirements ?? {}; }
      catch { throw new InputError('invalid_trace_links'); }
    }
    for (const id of fixed) {
      if (!tests.some(([path, text]) => namedInTest(id, path, text))) findings.push(`${id}: no test name contains the advisory id`);
      if (!Object.values(rows).some(row => JSON.stringify(row).includes(id))) findings.push(`${id}: no trace/links.json row mentions the advisory id`);
    }
  }
  return { advisories, findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 0 && !(args.length === 2 && args[0] === '--root')) {
    console.error('Usage: node scripts/check-advisories.mjs [--root <dir>]');
    process.exit(2);
  }
  try {
    const result = checkAdvisories(args[1] ? resolve(args[1]) : ROOT);
    for (const finding of result.findings) console.error(finding);
    console.log(`advisories: ${result.advisories}, findings: ${result.findings.length}; signatures are not verified by this check`);
    process.exitCode = result.findings.length === 0 ? 0 : 1;
  } catch (error) {
    console.error(`check-advisories: ${error instanceof InputError ? error.code : error.message}`);
    process.exitCode = 2;
  }
}
