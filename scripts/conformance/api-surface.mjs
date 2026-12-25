#!/usr/bin/env node
// Pins the exported names (values and types) of the library entry points, so an export change is reviewed.
// Check: node scripts/conformance/api-surface.mjs    Update: node scripts/conformance/api-surface.mjs --update
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { isMain } from '../lib/is-main.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LOCK = fileURLToPath(new URL('./api-surface.json', import.meta.url));
const PACKAGES = ['crypto', 'board', 'protocol', 'verifier'];

export function surface() {
  const entries = PACKAGES.map((p) => `${ROOT}packages/${p}/src/index.ts`);
  const config = ts.getParsedCommandLineOfConfigFile(`${ROOT}tsconfig.json`, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
  if (config === undefined) throw new Error('cannot read tsconfig.json');
  const program = ts.createProgram(entries, config.options);
  const checker = program.getTypeChecker();
  return Object.fromEntries(PACKAGES.map((name, i) => {
    const module = checker.getSymbolAtLocation(program.getSourceFile(entries[i]));
    if (module === undefined) throw new Error(`${name}: entry point not loaded`);
    const values = [];
    const types = [];
    for (const symbol of checker.getExportsOfModule(module)) {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      (target.flags & ts.SymbolFlags.Value ? values : types).push(symbol.name);
    }
    const exportsMap = JSON.parse(readFileSync(`${ROOT}packages/${name}/package.json`, 'utf8')).exports;
    return [`@quietvote/${name}`, { entryPoints: Object.keys(exportsMap).sort(), values: values.sort(), types: types.sort() }];
  }));
}

/** Human-readable differences between the checked-in list and the current one. */
export function differences(locked, current) {
  const out = [];
  for (const pkg of new Set([...Object.keys(locked), ...Object.keys(current)])) {
    for (const kind of ['entryPoints', 'values', 'types']) {
      const was = new Set(locked[pkg]?.[kind]);
      const is = new Set(current[pkg]?.[kind]);
      for (const n of is) if (!was.has(n)) out.push(`${pkg} ${kind}: added ${n}`);
      for (const n of was) if (!is.has(n)) out.push(`${pkg} ${kind}: removed ${n}`);
    }
  }
  return out;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--update')) {
    process.stderr.write('Usage: node scripts/conformance/api-surface.mjs [--update]\n');
    process.exit(2);
  }
  const current = surface();
  if (args[0] === '--update') writeFileSync(LOCK, `${JSON.stringify(current, null, 2)}\n`);
  else {
    const found = differences(JSON.parse(readFileSync(LOCK, 'utf8')), current);
    for (const d of found) process.stderr.write(`${d}\n`);
    if (found.length > 0) {
      process.stderr.write('API surface changed. After review: node scripts/conformance/api-surface.mjs --update\n');
      process.exitCode = 1;
    } else process.stdout.write('api-surface: unchanged\n');
  }
}
