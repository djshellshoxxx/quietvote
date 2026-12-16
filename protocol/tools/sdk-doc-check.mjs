#!/usr/bin/env node
// Checks `path:line` citations in docs/sdk/*.md against a PR #71 checkout (QV_PR71_ROOT).
//
// Grammar (strict). A citation is a backtick code span whose whole content is:
//   PATH:N | PATH:N-M | PATH:N–M | PATH:LN | PATH#LN | PATH#LN-LM (and dash variants)
// PATH is a relative path (no leading slash, no `..` segment after resolution) with a file extension.
// Branch sources use a prefix (`b2a:`, `b3:`, `b5:`, `b6:`, `main:`) and are counted as external, not checked.
//
// Fail closed: any citation-like text that does not match the grammar is reported broken:
//   - a backtick span that looks like a citation but does not parse (e.g. `PATH:1,3`, `docs/34 §9.2`);
//   - a citation-like token outside a backtick span;
//   - an absolute path.
// Symlinks are resolved; a target outside the real PR #71 root is reported broken.
// Usage: QV_PR71_ROOT=<pr71 checkout> node protocol/tools/sdk-doc-check.mjs [docsDir]
// Without QV_PR71_ROOT the check is skipped (exit 0). No dependencies.

import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PATH_RE = '(?:[A-Za-z0-9_.-]+\\/)*[A-Za-z0-9_.-]+\\.[A-Za-z0-9]+';
const DASH = '[-–]';
const STRICT_RE = new RegExp(
  `^(${PATH_RE})(?::L?(\\d+)(?:${DASH}L?(\\d+))?|#L(\\d+)(?:${DASH}L?(\\d+))?)$`,
);
const BRANCH_RE = /^(?:main|b\d+[a-z]*):/;
// Looser shapes that mean "this is meant to be a citation".
const CANDIDATE_IN_SPAN_RE = new RegExp(`^\\/?${PATH_RE}(?::|#|\\s*§)|^[A-Za-z0-9_./-]+\\s*§`);
const CANDIDATE_IN_PROSE_RE = new RegExp(
  `(?:^|[\\s(\\[,])\\/?${PATH_RE}(?::L?\\d|#L\\d|\\s*§)|(?:^|[\\s(\\[])[A-Za-z0-9_.-]*\\/\\d+[\\w-]*\\s*§`,
);

function parseSpan(content) {
  const m = STRICT_RE.exec(content);
  if (!m) return null;
  const start = Number(m[2] ?? m[4]);
  const endRaw = m[3] ?? m[5];
  const end = endRaw === undefined ? start : Number(endRaw);
  return { path: m[1], start, end };
}

/** Parse backtick spans. Returns { cites: [{path,start,end,line}], problems: [{line,token,reason}], external }. */
function scanText(text) {
  const cites = [];
  const problems = [];
  let external = 0;
  text.split('\n').forEach((docLine, i) => {
    const line = i + 1;
    const spans = [...docLine.matchAll(/`([^`]*)`/g)];
    for (const s of spans) {
      const content = s[1];
      if (BRANCH_RE.test(content)) {
        external += 1;
        continue;
      }
      const parsed = parseSpan(content);
      if (parsed) {
        cites.push({ ...parsed, line });
        continue;
      }
      if (content.startsWith('/') && CANDIDATE_IN_SPAN_RE.test(content)) {
        problems.push({ line, token: content, reason: 'absolute path not allowed' });
      } else if (CANDIDATE_IN_SPAN_RE.test(content)) {
        problems.push({ line, token: content, reason: 'unparseable citation (expected PATH:N, PATH:N-M, PATH#LN)' });
      }
    }
    // Outside code spans: any citation-like token is a failure.
    const prose = docLine.replace(/`[^`]*`/g, ' ');
    const hit = CANDIDATE_IN_PROSE_RE.exec(prose);
    if (hit) problems.push({ line, token: hit[0].trim(), reason: 'citation outside code span' });
  });
  return { cites, problems, external };
}

/** Extract strict citations only: [{ path, start, end, line }]. */
export function extractCitations(text) {
  return scanText(text).cites;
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
  const root = realpathSync(resolve(pr71Root));
  const report = { checked: 0, external: 0, broken: [] };
  const cache = new Map();
  for (const file of listMarkdown(docsDir)) {
    const text = readFileSync(file, 'utf8');
    const { cites, problems, external } = scanText(text);
    report.external += external;
    for (const p of problems) {
      report.broken.push({ file, line: p.line, cite: p.token, reason: p.reason });
    }
    for (const c of cites) {
      report.checked += 1;
      const label = `${c.path}:${c.start}${c.end === c.start ? '' : `-${c.end}`}`;
      const broken = (reason) => report.broken.push({ file, line: c.line, cite: label, reason });
      const norm = c.path.split('/').filter((seg) => seg !== '.' && seg !== '');
      if (norm.includes('..')) {
        broken('path escapes PR #71 root');
        continue;
      }
      let real;
      try {
        real = realpathSync(join(root, ...norm));
      } catch {
        broken('missing file');
        continue;
      }
      if (real !== root && !real.startsWith(root + sep)) {
        broken('path escapes PR #71 root (symlink target outside checkout)');
        continue;
      }
      let st;
      try {
        st = statSync(real);
      } catch {
        st = null;
      }
      if (!st || !st.isFile()) {
        broken('missing file');
        continue;
      }
      if (!cache.has(real)) cache.set(real, lineCount(readFileSync(real, 'utf8')));
      const n = cache.get(real);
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
  console.log(`external (branch-pinned, not checked): ${r.external}`);
  console.log(`broken: ${r.broken.length}`);
  for (const b of r.broken) console.log(`  ${b.file}:${b.line}: \`${b.cite}\` ${b.reason}`);
  return r.broken.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv);
}
