#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Dependency-direction graph for a QuietVote npm-workspaces tree (node >= 22, zero dependencies).
//
// Scope (areas per package): src/, bin/, scripts/ (actual import specifiers and package.json @quietvote/* declarations).
// Not scanned, and disclosed in the output: test/, e2e/, bench/. Third-party specifiers are not recorded.
// Node built-ins (with or without the node: prefix) are recorded with to=null, builtin=true, canonical="node:<name>".
//
// Usage:
//   node protocol/tools/dep-graph.mjs --root <checkout> [--rules <rules.json>] [--out <file>]
// Output: deterministic JSON on stdout (repo-relative paths only, no timestamps, sorted arrays), also written to --out.
// Exit codes (fail closed):
//   0 = scan complete and no rule violation
//   1 = scan complete and at least one rule violation
//   2 = scan INCOMPLETE (unreadable or symlinked input, parse error or warning, file outside packages/) or usage, rules-file
//       or internal error. A status of "incomplete" always exits 2, even when violations were also found.

import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const SCHEMA = 'quietvote.dep-graph/2';
export const RULES_SCHEMA = 'quietvote.dep-rules/1';
const AREAS = ['src', 'bin', 'scripts'];
const SRC_FILE = /\.(?:[cm]?[jt]s|tsx|jsx)$/;
const DEP_SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const WORKSPACE_SCOPE = '@quietvote/';
const BUILTINS = new Set(builtinModules);
const RULE_TYPES = ['forbid-edge', 'allow-only', 'layer', 'forbid-import', 'builtin-allowlist'];

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Path match: a prefix ending in '/' matches a directory; any other entry must equal the file path exactly. */
function pathMatches(file, entry) {
  return entry.endsWith('/') ? file.startsWith(entry) : file === entry;
}

// ---------------------------------------------------------------------------------------------------------------------
// Source masking: blank comments and the CONTENT of string/template/regex literals (quotes and template delimiters stay),
// preserving length and newlines, so that regexes over the masked text cannot match inside comments or strings.
// Template ${...} expressions are code and stay unmasked. Unterminated constructs at EOF are reported as warnings.
// ---------------------------------------------------------------------------------------------------------------------

const REGEX_PREFIX_CHARS = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
const REGEX_PREFIX_WORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

export function maskWithDiagnostics(src) {
  const out = src.split('');
  const n = src.length;
  const warnings = [];
  const blank = (i) => {
    if (out[i] !== '\n') out[i] = ' ';
  };

  function skipQuoted(i) {
    const q = src[i];
    let j = i + 1;
    while (j < n && src[j] !== q && src[j] !== '\n') {
      if (src[j] === '\\' && j + 1 < n) {
        blank(j);
        blank(j + 1);
        j += 2;
        continue;
      }
      blank(j);
      j++;
    }
    if (j < n && src[j] === q) return j + 1;
    warnings.push('UNTERMINATED-STRING');
    return j;
  }

  function skipTemplate(i) {
    let j = i + 1; // keep the opening backtick
    while (j < n) {
      const c = src[j];
      if (c === '\\' && j + 1 < n) {
        blank(j);
        blank(j + 1);
        j += 2;
        continue;
      }
      if (c === '`') return j + 1;
      if (c === '$' && src[j + 1] === '{') {
        j = scanCode(j + 2, true); // expression is code
        continue;
      }
      blank(j);
      j++;
    }
    warnings.push('UNTERMINATED-TEMPLATE');
    return j;
  }

  function skipRegex(i) {
    // Only treat as a regex literal if it closes on the same line; otherwise it is division.
    let j = i + 1;
    let inClass = false;
    while (j < n && src[j] !== '\n') {
      const c = src[j];
      if (c === '\\') {
        j += 2;
        continue;
      }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) {
        for (let k = i + 1; k < j; k++) blank(k);
        return j + 1;
      }
      j++;
    }
    return i + 1;
  }

  // Scan code from start. When untilBrace is set, stop after the '}' that closes the enclosing ${ and return its index + 1.
  function scanCode(start, untilBrace) {
    let i = start;
    let depth = 0;
    let lastSig = '';
    let lastWord = '';
    while (i < n) {
      const c = src[i];
      const d = src[i + 1];
      if (c === '/' && d === '/') {
        while (i < n && src[i] !== '\n') blank(i++);
        continue;
      }
      if (c === '/' && d === '*') {
        blank(i);
        blank(i + 1);
        i += 2;
        while (i < n && !(src[i] === '*' && src[i + 1] === '/')) blank(i++);
        if (i < n) {
          blank(i);
          blank(i + 1);
          i += 2;
        } else warnings.push('UNTERMINATED-COMMENT');
        continue;
      }
      if (c === '"' || c === "'") {
        i = skipQuoted(i);
        lastSig = 'q';
        lastWord = '';
        continue;
      }
      if (c === '`') {
        i = skipTemplate(i);
        lastSig = 'q';
        lastWord = '';
        continue;
      }
      if (c === '/') {
        const regexOk = REGEX_PREFIX_CHARS.has(lastSig) || (lastSig === 'a' && REGEX_PREFIX_WORDS.has(lastWord));
        if (regexOk) {
          const end = skipRegex(i);
          if (end !== i + 1) {
            i = end;
            lastSig = 'q';
            lastWord = '';
            continue;
          }
        }
        lastSig = '/';
        lastWord = '';
        i++;
        continue;
      }
      if (c === '{') {
        depth++;
        lastSig = '{';
        i++;
        continue;
      }
      if (c === '}') {
        if (untilBrace && depth === 0) return i + 1;
        depth--;
        lastSig = '}';
        i++;
        continue;
      }
      if (/[A-Za-z_$]/.test(c)) {
        let j = i;
        while (j < n && /[\w$]/.test(src[j])) j++;
        lastSig = 'a';
        lastWord = src.slice(i, j);
        i = j;
        continue;
      }
      if (/[0-9]/.test(c)) {
        lastSig = '0';
        lastWord = '';
        i++;
        continue;
      }
      if (!/\s/.test(c)) {
        lastSig = c;
        lastWord = '';
      }
      i++;
    }
    return i;
  }

  scanCode(0, false);
  return { masked: out.join(''), warnings };
}

export function maskSource(src) {
  return maskWithDiagnostics(src).masked;
}

// ---------------------------------------------------------------------------------------------------------------------
// Import scanning on the masked text. The clause length is bounded so that many `import` tokens stay linear.
// ---------------------------------------------------------------------------------------------------------------------

// The clause may not contain another `import` token, so a run of `import` words is linear, and it is bounded at 16384 chars.
const RE_IMPORT_FROM = /(?<![.\w$])import(?![\w$])(\s*type(?![\w$]))?\s*((?:(?!import(?![\w$]))[^;'"`()]){0,16384}?)\s*from\s*(['"])/g;
const RE_SIDE_EFFECT = /(?<![.\w$])import\s*(['"])/g;
const RE_REEXPORT = /(?<![.\w$])export(?![\w$])\s*(type(?![\w$])\s*)?(\*(?:\s*as\s*[\w$]+)?|\{[^}]*\})\s*from\s*(['"])/g;
const RE_DYNAMIC = /(?<![.\w$])import\s*\(\s*(['"])/g;
const RE_DYNAMIC_UNRESOLVED = /(?<![.\w$])import\s*\(\s*(?![\s'"])/g;

function lineIndex(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  return (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** Scan one source file. Returns { specifiers, dynamicUnresolved: [line], warnings: [code] }. */
export function scanImports(src) {
  const { masked, warnings } = maskWithDiagnostics(src);
  const lineOf = lineIndex(src);
  const specifiers = [];
  const dynamicUnresolved = [];
  const specAt = (quoteIndex, quote) => {
    const close = masked.indexOf(quote, quoteIndex + 1);
    if (close < 0) return null;
    const text = src.slice(quoteIndex + 1, close);
    return text.includes('\n') ? null : text;
  };
  const add = (re, kindFor) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(masked)) !== null) {
      const quoteIndex = m.index + m[0].length - 1;
      const quote = src[quoteIndex];
      const specifier = specAt(quoteIndex, quote);
      if (specifier === null) continue;
      specifiers.push({ kind: kindFor(m), specifier, line: lineOf(m.index) });
    }
  };
  add(RE_IMPORT_FROM, (m) => (m[1] ? 'type' : 'static'));
  add(RE_SIDE_EFFECT, () => 'side-effect');
  add(RE_REEXPORT, (m) => (m[1] ? 'type' : 'reexport'));
  add(RE_DYNAMIC, () => 'dynamic');
  RE_DYNAMIC_UNRESOLVED.lastIndex = 0;
  let u;
  while ((u = RE_DYNAMIC_UNRESOLVED.exec(masked)) !== null) dynamicUnresolved.push(lineOf(u.index));
  specifiers.sort((a, b) => cmp(a.line, b.line) || cmp(a.specifier, b.specifier) || cmp(a.kind, b.kind));
  return { specifiers, dynamicUnresolved: dynamicUnresolved.sort((a, b) => a - b), warnings: [...new Set(warnings)].sort(cmp) };
}

/** Canonical node: name for a built-in specifier, or null when the specifier is not a Node built-in. */
function canonicalBuiltin(spec) {
  if (spec.startsWith('node:')) return spec;
  return BUILTINS.has(spec) ? `node:${spec}` : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Graph construction.
// ---------------------------------------------------------------------------------------------------------------------

function listDir(root, rel, unreadable) {
  try {
    return readdirSync(join(root, rel), { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name));
  } catch (err) {
    unreadable.push({ path: rel, reason: err.code ?? 'READDIR' });
    return [];
  }
}

function walkDir(root, rel, unreadable, files) {
  for (const entry of listDir(root, rel, unreadable)) {
    const child = `${rel}/${entry.name}`;
    if (entry.isSymbolicLink()) unreadable.push({ path: child, reason: 'SYMLINK-SKIPPED' });
    else if (entry.isDirectory()) walkDir(root, child, unreadable, files);
    else if (entry.isFile() && SRC_FILE.test(entry.name)) files.push(child);
  }
}

function lineOfText(text, needle) {
  const i = text.indexOf(needle);
  if (i < 0) return 0;
  return text.slice(0, i).split('\n').length;
}

/**
 * Build the dependency graph of the workspace rooted at `root`. Returns a JSON-serialisable object with repo-relative
 * paths only. Pure function of the tree contents (no timestamps, sorted arrays). `status` is "incomplete" whenever any
 * input could not be read or classified; `incompleteReasons` names the categories.
 */
export function buildGraph(root) {
  const unreadable = [];
  const packages = [];
  const declaredEdges = [];
  const imports = [];
  const dynamicUnresolved = [];
  const outsideWorkspace = [];
  const parseErrors = [];
  const parseWarnings = [];
  const filesByArea = Object.fromEntries(AREAS.map((a) => [a, 0]));

  for (const dirent of listDir(root, 'packages', unreadable)) {
    const id = dirent.name;
    const pkgRel = `packages/${id}`;
    if (dirent.isSymbolicLink()) {
      unreadable.push({ path: pkgRel, reason: 'SYMLINK-SKIPPED' });
      continue;
    }
    if (!dirent.isDirectory()) continue;
    const manifestRel = `${pkgRel}/package.json`;
    if (!existsSync(join(root, manifestRel))) continue;
    let text;
    let json;
    try {
      text = readFileSync(join(root, manifestRel), 'utf8');
      json = JSON.parse(text);
    } catch (err) {
      unreadable.push({ path: manifestRel, reason: err.code ?? 'PARSE' });
      continue;
    }
    packages.push({ id, name: typeof json.name === 'string' ? json.name : null, manifest: manifestRel, srcFiles: 0 });
    for (const section of DEP_SECTIONS) {
      const deps = json[section] && typeof json[section] === 'object' ? json[section] : {};
      for (const depName of Object.keys(deps).sort(cmp)) {
        if (!depName.startsWith(WORKSPACE_SCOPE)) continue;
        declaredEdges.push({
          from: id,
          to: depName.slice(WORKSPACE_SCOPE.length),
          section,
          file: manifestRel,
          line: lineOfText(text, `"${depName}"`),
        });
      }
    }
  }
  const packageIds = new Set(packages.map((p) => p.id));

  for (const pkgInfo of packages) {
    const id = pkgInfo.id;
    for (const area of AREAS) {
      const areaRel = `packages/${id}/${area}`;
      if (!existsSync(join(root, areaRel))) continue;
      const files = [];
      walkDir(root, areaRel, unreadable, files);
      for (const file of files) {
        let src;
        try {
          src = readFileSync(join(root, file), 'utf8');
        } catch (err) {
          unreadable.push({ path: file, reason: err.code ?? 'READ' });
          continue;
        }
        pkgInfo.srcFiles++;
        filesByArea[area]++;
        let scanned;
        try {
          scanned = scanImports(src);
        } catch (err) {
          parseErrors.push({ file, reason: 'PARSE-ERROR', detail: err.name ?? 'Error' });
          continue;
        }
        for (const w of scanned.warnings) parseWarnings.push({ file, reason: w });
        for (const s of scanned.dynamicUnresolved) dynamicUnresolved.push({ from: id, area, file, line: s });
        for (const { kind, specifier, line } of scanned.specifiers) {
          const base = { from: id, area, kind, specifier, file, line };
          if (specifier.startsWith(WORKSPACE_SCOPE)) {
            const parts = specifier.split('/');
            imports.push({ ...base, to: parts[1], relative: false, deep: parts.length > 2 });
          } else if (specifier.startsWith('./') || specifier.startsWith('../') || specifier === '.' || specifier === '..') {
            const target = posix.normalize(posix.join(posix.dirname(file), specifier));
            const parts = target.split('/');
            if (target.startsWith('..') || parts[0] !== 'packages' || parts.length < 2) {
              outsideWorkspace.push({ from: id, area, kind, specifier, file, line });
            } else if (parts[1] !== id) {
              imports.push({ ...base, to: parts[1], relative: true, deep: false });
            }
          } else {
            const canonical = canonicalBuiltin(specifier);
            if (canonical !== null) imports.push({ ...base, to: null, relative: false, deep: false, builtin: true, canonical });
          }
        }
      }
    }
  }

  imports.sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.specifier, b.specifier) || cmp(a.kind, b.kind));
  declaredEdges.sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.section, b.section));

  // Aggregate actual workspace edges (builtins excluded).
  const agg = new Map();
  for (const i of imports) {
    if (i.to === null) continue;
    const key = `${i.from}\u0000${i.to}`;
    if (!agg.has(key)) agg.set(key, { from: i.from, to: i.to, count: 0, kinds: new Set(), example: `${i.file}:${i.line}` });
    const e = agg.get(key);
    e.count++;
    e.kinds.add(i.kind);
  }
  const actualEdges = [...agg.values()]
    .map((e) => ({ from: e.from, to: e.to, count: e.count, kinds: [...e.kinds].sort(cmp), example: e.example }))
    .sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to));

  const declaredKeys = new Set(declaredEdges.map((e) => `${e.from}\u0000${e.to}`));
  const actualKeys = new Set(actualEdges.map((e) => `${e.from}\u0000${e.to}`));
  const undeclaredEdges = actualEdges
    .filter((e) => !declaredKeys.has(`${e.from}\u0000${e.to}`))
    .map((e) => ({ from: e.from, to: e.to, count: e.count, kinds: e.kinds, example: e.example }));
  const declaredUnused = declaredEdges
    .filter((e) => !actualKeys.has(`${e.from}\u0000${e.to}`))
    .map((e) => ({ from: e.from, to: e.to, section: e.section, file: e.file, line: e.line }));
  const unknownWorkspace = [...new Set(imports.filter((i) => i.to !== null && !packageIds.has(i.to)).map((i) => i.to))].sort(cmp);

  unreadable.sort((a, b) => cmp(a.path, b.path) || cmp(a.reason, b.reason));
  outsideWorkspace.sort((a, b) => cmp(a.file, b.file) || a.line - b.line);
  parseErrors.sort((a, b) => cmp(a.file, b.file));
  parseWarnings.sort((a, b) => cmp(a.file, b.file) || cmp(a.reason, b.reason));

  const incompleteReasons = [];
  if (unreadable.length) incompleteReasons.push('unreadable-or-symlink');
  if (outsideWorkspace.length) incompleteReasons.push('relative-import-outside-packages');
  if (parseErrors.length) incompleteReasons.push('parse-error');
  if (parseWarnings.length) incompleteReasons.push('parse-warning');

  const scannedFiles = Object.values(filesByArea).reduce((a, b) => a + b, 0);
  return {
    schema: SCHEMA,
    tool: 'protocol/tools/dep-graph.mjs',
    status: incompleteReasons.length ? 'incomplete' : 'complete',
    incompleteReasons,
    scope: {
      manifests: 'packages/*/package.json',
      areas: AREAS.map((a) => `packages/*/${a}/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`),
      notScanned: ['packages/*/test', 'packages/*/e2e', 'packages/*/bench', 'third-party specifiers', 'require()'],
    },
    summary: {
      packages: packages.length,
      files: scannedFiles,
      filesByArea,
      workspaceImportSites: imports.filter((i) => i.to !== null).length,
      builtinImportSites: imports.filter((i) => i.builtin).length,
      actualEdges: actualEdges.length,
      declaredEdges: declaredEdges.length,
      undeclaredEdges: undeclaredEdges.length,
      declaredUnused: declaredUnused.length,
      unreadable: unreadable.length,
      parseErrors: parseErrors.length,
      parseWarnings: parseWarnings.length,
      outsideWorkspace: outsideWorkspace.length,
    },
    packages: packages.sort((a, b) => cmp(a.id, b.id)),
    declaredEdges,
    actualEdges,
    undeclaredEdges,
    declaredUnused,
    unknownWorkspace,
    imports,
    dynamicUnresolved: dynamicUnresolved.sort((a, b) => cmp(a.file, b.file) || a.line - b.line),
    outsideWorkspace,
    parseErrors,
    parseWarnings,
    unreadable,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Rules. Each rule is evaluated over the actual import sites (basis "actual") and declared package.json edges
// (basis "declared"). Violations are per site, so each one carries a file:line.
// Rule types:
//   forbid-edge       { from: [pkg], to: [pkg] }             any edge from a listed importer to a listed target
//   allow-only        { from: pkg, to: [pkg] }               workspace targets of `from` must be in `to` (self excluded)
//   layer             { order: [[pkg..], [pkg..]], exceptions: [{from,to,ref}] }
//                                                            every package must be in the order; an edge must go to a strictly
//                                                            lower layer (index) unless excepted; builtin sites are checked too
//   forbid-import    { from: [pkg], specifiers: [prefix], excludePathPrefixes?: [path] }
//                                                            canonical specifier equal to, or under, a listed prefix
//   builtin-allowlist { specifiers: [prefix], allowed: [{from, reason, paths?: [path]}] }
//                                                            every canonical built-in matching a prefix must come from an
//                                                            allowed package (and, when `paths` is given, under one of them).
//                                                            Any other package is a violation, including packages not yet known.
// Path entries: a trailing '/' matches a directory prefix; any other entry must equal the file path exactly.
// ---------------------------------------------------------------------------------------------------------------------

function specMatches(spec, prefix) {
  if (spec === prefix) return true;
  if (prefix.endsWith(':')) return spec.startsWith(prefix);
  return spec.startsWith(prefix + '/');
}

/** Evaluate a rules object against a graph from buildGraph. Returns { ruleResults, violations } (deterministic order). */
export function evaluateRules(graph, rules) {
  const violations = [];
  const results = [];
  const sites = [
    ...graph.imports.map((i) => ({ basis: 'actual', from: i.from, to: i.to, file: i.file, line: i.line, specifier: i.canonical ?? i.specifier })),
    ...graph.declaredEdges.map((e) => ({ basis: 'declared', from: e.from, to: e.to, file: e.file, line: e.line, specifier: `@quietvote/${e.to}` })),
  ];
  for (const rule of rules.rules) {
    const before = violations.length;
    const push = (site, extra = {}) => violations.push({ rule: rule.id, ...site, ...extra });
    if (rule.type === 'forbid-edge') {
      for (const s of sites) if (s.to !== null && rule.from.includes(s.from) && rule.to.includes(s.to)) push(s);
    } else if (rule.type === 'allow-only') {
      for (const s of sites) if (s.to !== null && s.from === rule.from && s.to !== s.from && !rule.to.includes(s.to)) push(s);
    } else if (rule.type === 'layer') {
      const layerOf = new Map();
      rule.order.forEach((names, idx) => names.forEach((name) => layerOf.set(name, idx)));
      for (const pkg of graph.packages) {
        if (!layerOf.has(pkg.id)) {
          violations.push({ rule: rule.id, basis: 'config', from: pkg.id, to: null, file: pkg.manifest, line: 1, specifier: null, reason: 'package not in layer order' });
        }
      }
      const excepted = new Set((rule.exceptions ?? []).map((e) => `${e.from}\u0000${e.to}`));
      for (const s of sites) {
        if (s.to === null) {
          if (!layerOf.has(s.from)) push(s, { reason: 'package not in layer order' });
          continue;
        }
        if (s.to === s.from) continue;
        if (excepted.has(`${s.from}\u0000${s.to}`)) continue;
        if (!layerOf.has(s.from) || !layerOf.has(s.to)) {
          push(s, { reason: 'package not in layer order' });
        } else if (layerOf.get(s.from) <= layerOf.get(s.to)) {
          push(s, { reason: 'edge is not strictly downward' });
        }
      }
    } else if (rule.type === 'forbid-import') {
      const excluded = rule.excludePathPrefixes ?? [];
      for (const i of graph.imports) {
        if (!rule.from.includes(i.from)) continue;
        if (excluded.some((p) => pathMatches(i.file, p))) continue;
        const spec = i.canonical ?? i.specifier;
        if (rule.specifiers.some((p) => specMatches(spec, p))) {
          violations.push({ rule: rule.id, basis: 'actual', from: i.from, to: i.to, file: i.file, line: i.line, specifier: spec });
        }
      }
    } else if (rule.type === 'builtin-allowlist') {
      for (const i of graph.imports) {
        if (!i.builtin) continue;
        const spec = i.canonical;
        if (!rule.specifiers.some((p) => specMatches(spec, p))) continue;
        const permitted = rule.allowed.some((a) => a.from === i.from && (!a.paths || a.paths.some((p) => pathMatches(i.file, p))));
        if (!permitted) {
          violations.push({ rule: rule.id, basis: 'actual', from: i.from, to: null, file: i.file, line: i.line, specifier: spec });
        }
      }
    } else {
      throw new Error(`unknown rule type: ${rule.type}`);
    }
    const count = violations.length - before;
    results.push({ id: rule.id, type: rule.type, text: rule.text ?? '', status: count ? 'CURRENTLY-VIOLATED' : 'CURRENTLY-HOLDS', violations: count });
  }
  violations.sort((a, b) => cmp(a.rule, b.rule) || cmp(a.file, b.file) || a.line - b.line || cmp(a.basis, b.basis));
  return { ruleResults: results, violations };
}

function validateRules(rules) {
  if (!rules || rules.schema !== RULES_SCHEMA || !Array.isArray(rules.rules)) throw new Error('rules file: bad schema or rules');
  for (const r of rules.rules) {
    if (typeof r.id !== 'string' || !RULE_TYPES.includes(r.type)) {
      throw new Error(`rules file: bad rule ${JSON.stringify(r.id ?? null)}`);
    }
    if (r.type === 'builtin-allowlist') {
      if (!Array.isArray(r.specifiers) || !Array.isArray(r.allowed)) throw new Error(`rules file: ${r.id} needs specifiers and allowed`);
      for (const a of r.allowed) {
        if (typeof a.from !== 'string' || typeof a.reason !== 'string' || a.reason.trim() === '') {
          throw new Error(`rules file: ${r.id} every allowed entry needs from and a reason`);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------------------------------------------------

function main(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { root: { type: 'string' }, rules: { type: 'string' }, out: { type: 'string' } },
      strict: true,
    }));
  } catch (err) {
    process.stderr.write(`dep-graph: ${err.message}\nusage: dep-graph.mjs --root <dir> [--rules <file>] [--out <file>]\n`);
    return 2;
  }
  if (!values.root) {
    process.stderr.write('dep-graph: --root is required\n');
    return 2;
  }
  try {
    const root = resolve(values.root);
    const graph = buildGraph(root);
    let violationCount = 0;
    if (values.rules) {
      let rules;
      try {
        rules = JSON.parse(readFileSync(resolve(values.rules), 'utf8'));
        validateRules(rules);
      } catch (err) {
        process.stderr.write(`dep-graph: cannot load rules: ${err.message}\n`);
        return 2;
      }
      const { ruleResults, violations } = evaluateRules(graph, rules);
      violationCount = violations.length;
      graph.rules = { schema: rules.schema, rules: rules.rules.map((r) => ({ id: r.id, type: r.type, text: r.text ?? '' })) };
      graph.ruleResults = ruleResults;
      graph.violations = violations;
      graph.violationCount = violationCount;
    }
    const text = JSON.stringify(graph, null, 2) + '\n';
    if (values.out) writeFileSync(resolve(values.out), text);
    process.stdout.write(text);
    if (graph.status !== 'complete') {
      process.stderr.write(`dep-graph: scan incomplete (${graph.incompleteReasons.join(', ')}); exit 2\n`);
      return 2;
    }
    return violationCount > 0 ? 1 : 0;
  } catch (err) {
    process.stderr.write(`dep-graph: internal error (${err.name}); exit 2\n`);
    return 2;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main(process.argv.slice(2));
}
