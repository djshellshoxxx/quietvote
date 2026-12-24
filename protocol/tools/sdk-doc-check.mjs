#!/usr/bin/env node
// Checks `path:line` citations in docs/sdk/*.md against a PR #71 checkout (QV_PR71_ROOT).
// QV_PR71_ROOT defaults to the repository root (two directories above this script).
//
// Grammar (strict). A citation is a backtick code span whose whole content is:
//   PATH:N | PATH:N-M | PATH:N–M | PATH:LN | PATH#LN | PATH#LN-LM (and dash variants)
// PATH is a relative path (no leading slash, no `..` segment after resolution) with a file extension.
// Branch sources use a prefix (`b2a:`, `b3:`, `b5:`, `b6:`, `main:`) and are counted as external, not checked,
// unless --forbid-external is given: then each prefixed citation is reported broken (exit 1).
//
// Fail closed: any citation-like text that does not match the grammar is reported broken:
//   - a backtick span that looks like a citation but does not parse (e.g. `PATH:1,3`, `docs/34 §9.2`);
//   - a citation-like token outside a backtick span;
//   - an absolute path.
// Symlinks are resolved; a target outside the real PR #71 root is reported broken.
// Usage: node protocol/tools/sdk-doc-check.mjs [--forbid-external] [docsDir]
//   QV_PR71_ROOT unset: the repository root is checked. QV_PR71_ROOT= (empty): check skipped (exit 0).
// No dependencies.

import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PATH_RE = '(?:[A-Za-z0-9_.-]+\\/)*[A-Za-z0-9_.-]+\\.[A-Za-z0-9]+';
const DASH = '[-–—−]';
const STRICT_RE = new RegExp(
  `^(${PATH_RE})(?::L?(\\d+)(?:${DASH}L?(\\d+))?|#L(\\d+)(?:${DASH}L?(\\d+))?)$`,
);
// Branch prefix: a label (letters, digits, - _ / .) followed by ':' and a path-like target.
// Windows drive letters ('C:\\...') do not match because the target must be a relative path.
const BRANCH_PREFIX_RE = new RegExp(`^[A-Za-z0-9][A-Za-z0-9_\\-/.]*:(?=${PATH_RE}(?:[:#]|$))`);
const BRANCH_PREFIX_PROSE_RE = new RegExp(`(?:^|[\\s(\\[,])[A-Za-z0-9][A-Za-z0-9_\\-/.]*:(?=${PATH_RE})`);
// Line-numbered target without a file extension, e.g. `Makefile:1`, `docs/sdk:1`.
const NOEXT_RE = new RegExp(`^[A-Za-z0-9_.][A-Za-z0-9_./-]*(?::L?\\d+(?:${DASH}L?\\d+)?|#L\\d+(?:${DASH}L?\\d+)?)$`);
// A path cite split across two code spans: `path`:`10`.
const SPLIT_RE = new RegExp(`\`(${PATH_RE})\`:\`(L?\\d+(?:${DASH}L?\\d+)?)\``, 'g');
// Bare line span with no path: `:N`, `:N-M`, `:LN`.
const BARE_SPAN_RE = new RegExp(`^:L?(\\d+)(?:${DASH}L?(\\d+))?$`);
const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PR71_ROOT = resolve(HERE, '..', '..');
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

/**
 * Parse backtick spans. Returns { cites, problems, external, externalCites }.
 * A bare line span (`:N`, `:N-M`) is resolved against the nearest full-path citation
 * earlier in the same table row or prose paragraph; unresolved bare spans are problems.
 */
function scanText(text) {
  const cites = [];
  const problems = [];
  const externalCites = [];
  const externalProse = [];
  let external = 0;
  let paraAnchor = null; // last full-path cite in the current prose paragraph
  text.split('\n').forEach((docLine, i) => {
    const line = i + 1;
    const isTable = docLine.trimStart().startsWith('|');
    const blank = docLine.trim() === '';
    if (blank) paraAnchor = null;
    // Table rows resolve only within the row; prose resolves within its paragraph.
    let anchor = isTable ? null : paraAnchor;
    const spans = [...docLine.matchAll(/`([^`]*)`/g)];
    for (const s of spans) {
      const content = s[1];
      if (BRANCH_PREFIX_RE.test(content)) {
        external += 1;
        externalCites.push({ line, token: content });
        continue;
      }
      const parsed = parseSpan(content);
      if (parsed) {
        cites.push({ ...parsed, line });
        anchor = parsed.path;
        continue;
      }
      if (NOEXT_RE.test(content)) {
        problems.push({ line, token: content, reason: 'target has no file extension' });
        continue;
      }
      const bare = BARE_SPAN_RE.exec(content);
      if (bare) {
        if (anchor) {
          cites.push({ path: anchor, start: Number(bare[1]), end: Number(bare[2] ?? bare[1]), line });
        } else {
          problems.push({ line, token: content, reason: 'bare line reference: no full-path citation earlier in the same row or paragraph' });
        }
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
    const branchHit = BRANCH_PREFIX_PROSE_RE.exec(prose);
    if (branchHit) externalProse.push({ line, token: branchHit[0].trim() });
    for (const m of docLine.matchAll(SPLIT_RE)) {
      problems.push({ line, token: m[0], reason: 'cite split across two code spans' });
    }
    if (!blank && !isTable) paraAnchor = anchor;
  });
  return { cites, problems, external, externalCites, externalProse };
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
  const out = [];
  const entries = readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listMarkdown(full));
    else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

/** Check every citation in every *.md under docsDir against pr71Root. */
export function checkCitations({ docsDir, pr71Root, forbidExternal = false }) {
  const root = realpathSync(resolve(pr71Root));
  const report = { checked: 0, external: 0, broken: [] };
  const cache = new Map();
  for (const file of listMarkdown(docsDir)) {
    const text = readFileSync(file, 'utf8');
    const { cites, problems, external, externalCites, externalProse } = scanText(text);
    report.external += external;
    for (const p of problems) {
      report.broken.push({ file, line: p.line, cite: p.token, reason: p.reason });
    }
    if (forbidExternal) {
      for (const e of externalProse) {
        report.broken.push({ file, line: e.line, cite: e.token, reason: 'external (branch-prefixed) citation outside code span not allowed' });
      }
      for (const e of externalCites) {
        report.broken.push({ file, line: e.line, cite: e.token, reason: 'external (branch-prefixed) citation not allowed' });
      }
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
  const flags = argv.slice(2).filter((a) => a.startsWith('--'));
  const positional = argv.slice(2).filter((a) => !a.startsWith('--'));
  const unknown = flags.filter((f) => f !== '--forbid-external');
  if (unknown.length > 0) {
    console.log(`error: unknown flag: ${unknown[0]}`);
    return 2;
  }
  const forbidExternal = flags.includes('--forbid-external');
  const pr71Root = process.env.QV_PR71_ROOT === undefined ? DEFAULT_PR71_ROOT : process.env.QV_PR71_ROOT;
  if (!pr71Root) {
    console.log('SKIP: QV_PR71_ROOT not set; PR #71 citation check not run');
    return 0;
  }
  const docsDir = positional[0] ? resolve(positional[0]) : resolve(HERE, '..', '..', 'docs', 'sdk');
  try {
    if (!statSync(pr71Root).isDirectory()) throw new Error('not a directory');
  } catch {
    console.log(`error: QV_PR71_ROOT is not a directory: ${pr71Root}`);
    return 2;
  }
  const r = checkCitations({ docsDir, pr71Root, forbidExternal });
  console.log(`citations checked: ${r.checked}`);
  console.log(`external (branch-pinned${forbidExternal ? ', forbidden' : ', not checked'}): ${r.external}`);
  console.log(`broken: ${r.broken.length}`);
  for (const b of r.broken) console.log(`  ${b.file}:${b.line}: \`${b.cite}\` ${b.reason}`);
  return r.broken.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv);
}
