#!/usr/bin/env node
// normative-lint.mjs: audit RFC 2119 keyword use and requirement IDs in the numbered
// specification files (docs/NN-*.md) of the main tree and of PR #71. Plain Node 22,
// no dependencies, read-only.
//
// Counting rules (heuristic, stated so results can be reproduced):
//  - upper: whole-word MUST, SHALL, SHOULD, MAY (RFC 2119 forms). "MUST NOT" counts as MUST.
//  - lower: whole-word must, shall, should (lower-case, not normative under RFC 2119).
//  - fenced code blocks (``` or ~~~) are skipped; a fence closes only with the same marker.
//  - reqIds: distinct QV-nn-REQ-nnn identifiers defined in a table row's first cell.
//  - keywordLinesWithoutId: table rows and list items containing a keyword but no
//    QV-nn-REQ-nnn id on the same line (headings and plain prose are not counted).
//
// Usage:
//   node protocol/tools/normative-lint.mjs                # JSON, main vs PR #71 (git object)
//   node protocol/tools/normative-lint.mjs --main-dir <docs> --pr71-dir <docs>
import { readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PR71_HEAD = '891092bf3f4d3443f6e97ef4cdfe022d3211876c';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SPEC_FILE = /^\d\d-.*\.md$/;
const REQ_ID = /\bQV-\d+-REQ-\d+\b/g;
const UPPER = ['MUST', 'SHALL', 'SHOULD', 'MAY'];
const LOWER = ['must', 'shall', 'should'];

export function analyzeSpecText(text) {
  const upper = Object.fromEntries(UPPER.map((k) => [k, 0]));
  const lower = Object.fromEntries(LOWER.map((k) => [k, 0]));
  const reqIds = new Set();
  const reqRows = [];
  const keywordLinesWithoutId = [];
  let reqRowCount = 0;
  let fence = null;
  const lines = String(text).split('\n');
  lines.forEach((line, i) => {
    const fenceMark = line.match(/^\s*(```|~~~)/);
    if (fence) {
      if (fenceMark && fenceMark[1] === fence) fence = null;
      return;
    }
    if (fenceMark) {
      fence = fenceMark[1];
      return;
    }
    for (const k of UPPER) upper[k] += (line.match(new RegExp(`\\b${k}\\b`, 'g')) ?? []).length;
    for (const k of LOWER) lower[k] += (line.match(new RegExp(`\\b${k}\\b`, 'g')) ?? []).length;
    const ids = line.match(REQ_ID) ?? [];
    // A requirement definition is a table row whose first cell is the ID itself;
    // IDs cited inside other rows (traceability, cross-references) are not definitions.
    const cells = /^\|/.test(line) ? line.split('|').map((c) => c.trim()) : [];
    const defined = /^QV-\d+-REQ-\d+$/.test(cells[1] ?? '') ? cells[1] : null;
    if (defined) {
      reqIds.add(defined);
      reqRowCount++;
      reqRows.push({ id: defined, text: cells[2] ?? '', line: i + 1 });
    }
    const isRowOrItem = /^\s*\|/.test(line) || /^\s*([-*]|\d+\.)\s/.test(line);
    const hasKeyword = /\b(MUST|SHALL|SHOULD|MAY)\b|\b(must|shall|should)\b/.test(line);
    if (isRowOrItem && hasKeyword && ids.length === 0) {
      keywordLinesWithoutId.push({ line: i + 1, text: line.trim().slice(0, 160) });
    }
  });
  return {
    upper,
    lower,
    reqIds: [...reqIds].sort(),
    reqRowCount,
    reqRows,
    keywordLinesWithoutId,
  };
}

export function totalsOf(perFile) {
  const upper = Object.fromEntries(UPPER.map((k) => [k, 0]));
  const lower = Object.fromEntries(LOWER.map((k) => [k, 0]));
  const ids = new Set();
  let reqRowCount = 0;
  let keywordLinesWithoutId = 0;
  for (const r of Object.values(perFile)) {
    for (const k of UPPER) upper[k] += r.upper[k];
    for (const k of LOWER) lower[k] += r.lower[k];
    for (const id of r.reqIds) ids.add(id);
    reqRowCount += r.reqRowCount;
    keywordLinesWithoutId += r.keywordLinesWithoutId.length;
  }
  return { upper, lower, distinctReqIds: ids.size, reqRowCount, keywordLinesWithoutId };
}

// IDs defined in both trees. An ID is a collision when its definitions (all files of
// both trees) carry more than one distinct row text.
export function reqIdCollisions(mainFiles, pr71Files) {
  const textsOf = (files) => {
    const m = new Map();
    for (const r of Object.values(files)) {
      for (const row of r.reqRows) {
        if (!m.has(row.id)) m.set(row.id, new Set());
        m.get(row.id).add(row.text);
      }
    }
    return m;
  };
  const a = textsOf(mainFiles);
  const b = textsOf(pr71Files);
  const shared = [...a.keys()].filter((id) => b.has(id)).sort();
  const differentText = shared.filter((id) => new Set([...a.get(id), ...b.get(id)]).size > 1);
  return { shared, differentText };
}

export function duplicateIdsWithinTree(files) {
  const count = new Map();
  for (const r of Object.values(files)) {
    for (const row of r.reqRows) count.set(row.id, (count.get(row.id) ?? 0) + 1);
  }
  return [...count.entries()].filter(([, n]) => n > 1).map(([id]) => id).sort();
}

function listMainDir(dir) {
  return readdirSync(dir)
    .filter((f) => SPEC_FILE.test(f))
    .sort()
    .map((name) => ({ name, text: readFileSync(resolve(dir, name), 'utf8') }));
}

function listPr71Git() {
  const names = execFileSync('git', ['ls-tree', '--name-only', PR71_HEAD, 'docs/'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .map((p) => p.replace(/^docs\//, ''))
    .filter((f) => SPEC_FILE.test(f))
    .sort();
  return names.map((name) => ({
    name,
    text: execFileSync('git', ['show', `${PR71_HEAD}:docs/${name}`], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }),
  }));
}

function summarizeTree(files) {
  const perFile = {};
  for (const f of files) perFile[f.name] = analyzeSpecText(f.text);
  return { perFile, totals: totalsOf(perFile), duplicateIds: duplicateIdsWithinTree(perFile) };
}

function strip(perFile) {
  // Keep per-file counts; drop bulky row text from JSON output.
  return Object.fromEntries(
    Object.entries(perFile).map(([name, r]) => [
      name,
      {
        upper: r.upper,
        lower: r.lower,
        reqIdCount: r.reqIds.length,
        reqRowCount: r.reqRowCount,
        keywordLinesWithoutId: r.keywordLinesWithoutId.length,
      },
    ]),
  );
}

function main(argv) {
  const opt = { mainDir: resolve(REPO_ROOT, 'docs'), pr71Dir: null };
  const rel = (p) => (p.startsWith(REPO_ROOT + '/') ? p.slice(REPO_ROOT.length + 1) : p);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--main-dir') opt.mainDir = argv[++i];
    else if (argv[i] === '--pr71-dir') opt.pr71Dir = argv[++i];
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  const mainFiles = listMainDir(opt.mainDir);
  const pr71Files = opt.pr71Dir ? listMainDir(opt.pr71Dir) : listPr71Git();
  const main = summarizeTree(mainFiles);
  const pr71 = summarizeTree(pr71Files);
  const report = {
    tool: 'protocol/tools/normative-lint.mjs',
    sources: { main: rel(opt.mainDir), pr71: opt.pr71Dir ? rel(opt.pr71Dir) : `git show ${PR71_HEAD}:docs/<file>` },
    totals: { main: main.totals, pr71: pr71.totals },
    duplicateIdsWithinTree: { main: main.duplicateIds, pr71: pr71.duplicateIds },
    idCollisionsAcrossTrees: reqIdCollisions(main.perFile, pr71.perFile),
    files: { main: strip(main.perFile), pr71: strip(pr71.perFile) },
  };
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`normative-lint: ${err.message}\n`);
    process.exitCode = 2;
  }
}
