// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..', '..');

// Packages audited for CSPRNG compliance in production code.
// Note: packages/web/src is owned by a parallel workstream and intentionally omitted here.
const PRODUCTION_SRC_PACKAGES = [
  'crypto',
  'protocol',
  'board',
  'server',
  'trustee',
  'cli',
  'verifier',
];

const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.ps1']);

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFiles(full));
    } else if (st.isFile() && SOURCE_EXTENSIONS.has(extname(entry))) {
      out.push(full);
    }
  }
  return out.sort();
}

function stripTsComments(src: string): string {
  let out = '';
  let i = 0;
  let prevNonSpace = '';
  let prevWord = '';

  const regexCanFollow = (): boolean =>
    prevNonSpace === '' ||
    '([{:;,=!?&|^~+-*%<>'.includes(prevNonSpace) ||
    ['return', 'throw', 'case', 'yield', 'await', 'else', 'do', 'of', 'in'].includes(prevWord);

  while (i < src.length) {
    const ch = src[i]!;
    const next = src[i + 1];

    // String literals
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < src.length) {
        const c = src[i]!;
        out += c;
        if (c === '\\' && i + 1 < src.length) {
          out += src[i + 1]!;
          i += 2;
          continue;
        }
        if (c === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      prevNonSpace = quote;
      prevWord = '';
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }

    // Regex literal
    if (ch === '/' && regexCanFollow()) {
      out += ch;
      i += 1;
      let inClass = false;
      while (i < src.length) {
        const c = src[i]!;
        out += c;
        if (c === '\\' && i + 1 < src.length) {
          out += src[i + 1]!;
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i += 1;
          break;
        } else if (c === '\n') {
          i += 1;
          break;
        }
        i += 1;
      }
      prevNonSpace = '/';
      prevWord = '';
      continue;
    }

    out += ch;
    if (!/\s/.test(ch)) {
      prevNonSpace = ch;
      if (/[A-Za-z0-9_$]/.test(ch)) {
        const start = i;
        while (i + 1 < src.length && /[A-Za-z0-9_$]/.test(src[i + 1]!)) {
          i += 1;
          out += src[i]!;
        }
        prevWord = src.slice(start, i + 1);
        prevNonSpace = src[i]!;
      } else {
        prevWord = '';
      }
    }
    i += 1;
  }
  return out;
}

function stripPs1Comments(src: string): string {
  // PowerShell block comments <# ... #> and line comments # ...
  return src
    .replace(/<#[\s\S]*?#>/g, '')
    .replace(/^\s*#.*$/gm, '');
}

function stripComments(filePath: string, src: string): string {
  return extname(filePath) === '.ps1' ? stripPs1Comments(src) : stripTsComments(src);
}

describe('CSPRNG static enforcement (QV-07-REQ-018, QV-30 S7)', () => {
  it('contains zero Math.random or Get-Random calls in production package sources', () => {
    const violations: string[] = [];
    let scannedCount = 0;

    for (const pkg of PRODUCTION_SRC_PACKAGES) {
      const srcDir = join(REPO_ROOT, 'packages', pkg, 'src');
      const files = collectFiles(srcDir);
      assert.ok(files.length > 0, `expected source files in ${srcDir}`);

      for (const file of files) {
        scannedCount += 1;
        const raw = readFileSync(file, 'utf8');
        const stripped = stripComments(file, raw);
        const rel = relative(REPO_ROOT, file);

        if (/\bMath\s*\.\s*random\b/.test(stripped) || /\bMath\s*\[\s*['"]random['"]\s*\]/.test(stripped)) {
          violations.push(`${rel}: forbidden Math.random usage`);
        }
        if (/\bGet-Random\b/i.test(stripped)) {
          violations.push(`${rel}: forbidden Get-Random usage`);
        }
      }
    }

    assert.ok(scannedCount >= 40, `expected to scan >= 40 source files, scanned ${scannedCount}`);
    assert.deepEqual(violations, []);
  });

  it('does not import or reference deterministic test RNGs in downstream production packages', () => {
    const violations: string[] = [];
    for (const pkg of PRODUCTION_SRC_PACKAGES) {
      if (pkg === 'crypto') continue;
      const srcDir = join(REPO_ROOT, 'packages', pkg, 'src');
      for (const file of collectFiles(srcDir)) {
        const stripped = stripComments(file, readFileSync(file, 'utf8'));
        const rel = relative(REPO_ROOT, file);
        if (/\b(streamRng|constantRng|vecrng)\b/.test(stripped)) {
          violations.push(`${rel}: forbidden deterministic test RNG reference`);
        }
      }
    }
    assert.deepEqual(violations, []);
  });
});
