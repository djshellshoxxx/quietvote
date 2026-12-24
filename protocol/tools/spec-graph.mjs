#!/usr/bin/env node
// spec-graph.mjs: parse the "Specification map" tables of two QuietVote SPEC-INDEX
// files, build dependency graphs, detect cycles and missing nodes, and compare the
// two trees. Plain Node 22, no dependencies. Read-only.
//
// Usage:
//   node protocol/tools/spec-graph.mjs                  # JSON, main vs PR #71 (both pinned git objects)
//   node protocol/tools/spec-graph.mjs --main-file <SPEC-INDEX.md>
//   node protocol/tools/spec-graph.mjs --pr71-file <SPEC-INDEX.md>
//   node protocol/tools/spec-graph.mjs --mermaid main   # Mermaid graph of one tree
//   node protocol/tools/spec-graph.mjs --strict         # exit 1 on any cycle or missing node
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// PR #71 head, hard-coded so the default run is reproducible. Override with --pr71-ref.
export const PR71_HEAD = '891092bf3f4d3443f6e97ef4cdfe022d3211876c';
// main at the base of the protocol branches, pinned the same way. The checked-out tree is NOT used as
// "main": a tree stacked on PR #71 carries PR #71's docs/SPEC-INDEX.md. Override with --main-ref or --main-file.
export const MAIN_BASE = '0bce3a64e8ca35a274cbbfa9f96645cbe2f43a7f';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const pad = (n) => String(n).padStart(2, '0');

// Parse one "Depends on" cell. Returns explicit ids, whether it is the wildcard "All",
// and any tokens that were not understood (reported, never silently dropped).
export function parseDeps(text) {
  const t = String(text).trim();
  const out = { ids: [], wildcard: false, unparsed: [] };
  if (t === '' || t === '—' || t === '-') return out;
  if (/^all$/i.test(t)) {
    out.wildcard = true;
    return out;
  }
  for (const raw of t.split(',')) {
    const part = raw.trim();
    const range = part.match(/^QV-(\d+)\s*[–-]\s*QV-(\d+)$/);
    const single = part.match(/^QV-(\d+)$/);
    if (range) {
      const lo = Number(range[1]);
      const hi = Number(range[2]);
      if (lo > hi) {
        out.unparsed.push(part);
        continue;
      }
      for (let i = lo; i <= hi; i++) out.ids.push(`QV-${pad(i)}`);
    } else if (single) {
      out.ids.push(`QV-${pad(Number(single[1]))}`);
    } else {
      out.unparsed.push(part);
    }
  }
  return out;
}

// Parse the rows of the "## Specification map" table: | QV-NN | [Title](file) | scope | deps | status |.
// Only that section is read. Duplicate ids, malformed rows and a missing section are errors, never silent.
export function parseSpecIndex(markdown) {
  const rows = [];
  let inMap = false;
  let sawMap = false;
  const lines = String(markdown).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{1,6}\s/.test(line)) {
      inMap = /^#{1,6}\s+Specification map\s*$/.test(line);
      if (inMap) sawMap = true;
      continue;
    }
    if (!inMap || !/^\|\s*QV-\d+\s*\|/.test(line)) continue;
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.length < 5) {
      throw new Error(`malformed Specification map row ${cells[0] ?? '(unknown)'} at line ${i + 1}: expected at least 5 cells, got ${cells.length}`);
    }
    const [id, docCell, scope, depsRaw, status] = cells;
    const link = docCell.match(/\]\(([^)]+)\)/);
    const doc = link ? link[1].replace(/^\.\.?\//, '').split('#')[0] : docCell;
    rows.push({ id, doc, scope, depsRaw, status });
  }
  if (!sawMap) throw new Error('no "## Specification map" section found');
  const seen = new Set();
  for (const r of rows) {
    if (seen.has(r.id)) throw new Error(`duplicate id ${r.id} in Specification map`);
    seen.add(r.id);
  }
  return rows;
}

// Tarjan's strongly connected components. Returns components that contain a cycle
// (size > 1, or a single node with a self loop), each sorted, list sorted by first member.
export function findSccCycles(adj) {
  let index = 0;
  const stack = [];
  const onStack = new Set();
  const idx = new Map();
  const low = new Map();
  const sccs = [];
  const visit = (v) => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), idx.get(w)));
      }
    }
    if (low.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      sccs.push(comp);
    }
  };
  for (const v of adj.keys()) if (!idx.has(v)) visit(v);
  const cycles = sccs.filter((c) => c.length > 1 || (adj.get(c[0]) ?? []).includes(c[0]));
  return cycles.map((c) => c.sort()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

// Build and check one tree from its parsed rows.
export function analyzeTree(rows) {
  const known = new Set(rows.map((r) => r.id));
  const nodes = [];
  const edges = [];
  const missingNodes = [];
  const wildcardNodes = [];
  const unparsed = [];
  const adj = new Map();
  for (const r of rows) {
    const d = parseDeps(r.depsRaw);
    if (d.wildcard) wildcardNodes.push(r.id);
    for (const u of d.unparsed) unparsed.push({ from: r.id, token: u });
    const deps = [...new Set(d.ids)];
    for (const to of deps) {
      edges.push({ from: r.id, to });
      if (!known.has(to)) missingNodes.push({ from: r.id, to });
    }
    nodes.push({ id: r.id, doc: r.doc, status: r.status, scope: r.scope, deps, wildcard: d.wildcard });
    adj.set(r.id, deps.filter((x) => known.has(x)));
  }
  const cycles = findSccCycles(adj);
  const selfLoops = edges.filter((e) => e.from === e.to).map((e) => e.from);
  return {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    nodes,
    edges,
    missingNodes,
    wildcardNodes,
    unparsed,
    cycles,
    selfLoops,
  };
}

export function compareTrees(a, b) {
  const ai = new Map(a.nodes.map((n) => [n.id, n]));
  const bi = new Map(b.nodes.map((n) => [n.id, n]));
  const sharedIds = [...ai.keys()].filter((id) => bi.has(id)).sort();
  const onlyMain = [...ai.keys()].filter((id) => !bi.has(id)).sort();
  const onlyPr71 = [...bi.keys()].filter((id) => !ai.has(id)).sort();
  const docFileMismatch = [];
  const dependencyDiffs = [];
  for (const id of sharedIds) {
    const x = ai.get(id);
    const y = bi.get(id);
    if (x.doc !== y.doc) docFileMismatch.push({ id, main: x.doc, pr71: y.doc });
    const xs = new Set(x.deps);
    const ys = new Set(y.deps);
    const dOnlyMain = [...xs].filter((d) => !ys.has(d)).sort();
    const dOnlyPr71 = [...ys].filter((d) => !xs.has(d)).sort();
    if (dOnlyMain.length || dOnlyPr71.length) {
      dependencyDiffs.push({ id, onlyMain: dOnlyMain, onlyPr71: dOnlyPr71 });
    }
  }
  return { sharedIds, onlyMain, onlyPr71, docFileMismatch, dependencyDiffs };
}

// Mermaid node ids cannot contain "-", so QV-05 is drawn as QV_05. Cycle members get a class.
const mid = (id) => id.replace('-', '_');
export function toMermaid(tree, label = 'tree') {
  const lines = ['graph LR', `  %% ${label}: edges from "Depends on" (wildcard "All" omitted)`];
  for (const n of tree.nodes) lines.push(`  ${mid(n.id)}["${n.id}"]`);
  for (const e of tree.edges) lines.push(`  ${mid(e.from)} --> ${mid(e.to)}`);
  const inCycle = [...new Set(tree.cycles.flat())].sort();
  if (inCycle.length) {
    lines.push('  classDef cycle fill:#fde2e2,stroke:#b00020');
    lines.push(`  class ${inCycle.map(mid).join(',')} cycle`);
  }
  return lines.join('\n') + '\n';
}

function readIndex(file, ref) {
  if (file) return readFileSync(file, 'utf8');
  return execFileSync('git', ['show', `${ref}:docs/SPEC-INDEX.md`], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
}

// Flags that take a value must have one; unknown flags are errors.
export function parseArgs(argv) {
  const opt = {
    pr71File: null,
    pr71Ref: PR71_HEAD,
    mainFile: null,
    mainRef: MAIN_BASE,
    mermaid: null,
    strict: false,
  };
  const value = (flag, i) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} requires a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pr71-file') opt.pr71File = value(a, i++);
    else if (a === '--pr71-ref') opt.pr71Ref = value(a, i++);
    else if (a === '--main-file') opt.mainFile = value(a, i++);
    else if (a === '--main-ref') opt.mainRef = value(a, i++);
    else if (a === '--mermaid') {
      opt.mermaid = value(a, i++);
      if (!['main', 'pr71'].includes(opt.mermaid)) throw new Error('--mermaid expects main or pr71');
    } else if (a === '--strict') opt.strict = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opt;
}

function main(argv) {
  const opt = parseArgs(argv);
  const trees = {
    main: analyzeTree(parseSpecIndex(readIndex(opt.mainFile, opt.mainRef))),
    pr71: analyzeTree(parseSpecIndex(readIndex(opt.pr71File, opt.pr71Ref))),
  };
  if (opt.mermaid) {
    process.stdout.write(toMermaid(trees[opt.mermaid], opt.mermaid));
    return 0;
  }
  const rel = (p) => (p.startsWith(REPO_ROOT + '/') ? p.slice(REPO_ROOT.length + 1) : p);
  const report = {
    tool: 'protocol/tools/spec-graph.mjs',
    sources: {
      main: opt.mainFile ? rel(opt.mainFile) : `git show ${opt.mainRef}:docs/SPEC-INDEX.md`,
      pr71: opt.pr71File ? rel(opt.pr71File) : `git show ${opt.pr71Ref}:docs/SPEC-INDEX.md`,
    },
    summary: Object.fromEntries(
      Object.entries(trees).map(([k, t]) => [
        k,
        {
          nodes: t.nodeCount,
          edges: t.edgeCount,
          wildcardNodes: t.wildcardNodes.length,
          missingNodeRefs: t.missingNodes.length,
          unparsedTokens: t.unparsed.length,
          cycles: t.cycles.length,
          selfLoops: t.selfLoops.length,
        },
      ]),
    ),
    trees: Object.fromEntries(
      Object.entries(trees).map(([k, t]) => [
        k,
        {
          cycles: t.cycles,
          missingNodes: t.missingNodes,
          wildcardNodes: t.wildcardNodes,
          unparsed: t.unparsed,
          adjacency: Object.fromEntries(t.nodes.map((n) => [n.id, n.deps])),
        },
      ]),
    ),
    comparison: compareTrees(trees.main, trees.pr71),
  };
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  const bad = Object.values(trees).some((t) => t.cycles.length || t.missingNodes.length);
  return opt.strict && bad ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`spec-graph: ${err.message}\n`);
    process.exitCode = 2;
  }
}
