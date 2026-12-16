#!/usr/bin/env node
// Checks `path:line` citations in docs/sdk/*.md against a PR #71 checkout.
// Only backticked citations whose path is a plain relative path with a file extension are checked.
// Other-branch sources must use a `bN:` / `bN@sha:` prefix, which this checker does not match.
// Usage: QV_PR71_ROOT=<pr71 checkout> node protocol/tools/sdk-doc-check.mjs [docsDir]
// Without QV_PR71_ROOT the check is skipped (exit 0). No dependencies.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, resolve, isAbsolute, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const CITE_RE = /`((?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.[A-Za-z0-9]+):(\d+)(?:-(\d+))?`/g;

/** Extract citations: [{ path, start, end, line (1-based line in the doc) }]. */
export function extractCitations(text) {
  const out = [];
  text.split('\n').forEach((docLine, i) => {
    for (const m of docLine.matchAll(CITE_RE)) {
      const start = Number(m[2]);
      const end = m[3] === undefined ? start : Number(m[3]);
      out.push({ path: m[1], start, end, line: i + 1 });
    }
  });
  return out;
}

function lineCount(text) {
  if (text.length === 0) return 0;
  const parts = text.split('\n');
  return text.endsWith('\n') ? parts.length - 1 : parts.length;
}

function listMarkdown(dir) {
  return readdirSync(dir)
    .filter((n) => n.endsWith('.md'))
    .sort()
    .map((n) => join(dir, n));
}

/** Check every citation in every *.md under docsDir against pr71Root. */
export function checkCitations({ docsDir, pr71Root }) {
  const root = resolve(pr71Root);
  const report = { checked: 0, broken: [] };
  const cache = new Map();
  for (const file of listMarkdown(docsDir)) {
    const text = readFileSync(file, 'utf8');
    for (const c of extractCitations(text)) {
      report.checked += 1;
      const broken = (reason) => report.broken.push({ file, line: c.line, cite: `${c.path}:${c.start}${c.end === c.start ? '' : `-${c.end}`}`, reason });
      const norm = normalize(c.path);
      if (isAbsolute(c.path) || norm.split(sep).includes('..')) {
        broken('path escapes PR #71 root');
        continue;
      }
      const abs = join(root, norm);
      let st;
      try {
        st = statSync(abs);
      } catch {
        st = null;
      }
      if (!st || !st.isFile()) {
        broken('missing file');
        continue;
      }
      if (!cache.has(abs)) cache.set(abs, lineCount(readFileSync(abs, 'utf8')));
      const n = cache.get(abs);
      if (c.start < 1 || c.end < c.start) {
        broken('line number must be >= 1 and range end >= start');
      } else if (c.end > n) {
        broken(`line ${c.end} beyond end of file (${n} lines)`);
      }
    }
  }
  return report;
}

function main(argv) {
  const pr71Root = process.env.QV_PR71_ROOT;
  if (!pr71Root) {
    console.log('SKIP: QV_PR71_ROOT not set; PR #71 citation check not run');
    return 0;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const docsDir = argv[2] ? resolve(argv[2]) : resolve(here, '..', '..', 'docs', 'sdk');
  try {
    if (!statSync(pr71Root).isDirectory()) throw new Error('not a directory');
  } catch {
    console.log(`error: QV_PR71_ROOT is not a directory: ${pr71Root}`);
    return 2;
  }
  const r = checkCitations({ docsDir, pr71Root });
  console.log(`citations checked: ${r.checked}`);
  console.log(`broken: ${r.broken.length}`);
  for (const b of r.broken) console.log(`  ${b.file}:${b.line}: \`${b.cite}\` ${b.reason}`);
  return r.broken.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv);
}
