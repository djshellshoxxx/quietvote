#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// QV-30-REQ-028: the error-code and server-configuration references in deploy/REFERENCE.md, read from the source with
// the TypeScript parser. There is no list of codes or keys in this file: a construct it cannot read is an error.
//   node scripts/reference.mjs --write | --check
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { isMain } from './lib/is-main.mjs';

export const OUTPUT = 'deploy/REFERENCE.md';
const ROOT = resolve(import.meta.dirname, '..');
const UNIONS = [
  ['Protocol verification (also the `reason` of `ENTRY_INVALID`)', 'packages/protocol/src/types.ts', 'ErrorCode'],
  ['Signed group rules', 'packages/protocol/src/governance.ts', 'GovernanceErrorCode'],
  ['Bulletin board', 'packages/board/src/errors.ts', 'BoardErrorCode'],
  ['Cryptographic primitives', 'packages/crypto/src/errors.ts', 'CryptoErrorCode'],
  ['Web key storage', 'packages/web/src/key/keystore.ts', 'KeyErrorCode'],
];

const parse = (root, file) => ts.createSourceFile(file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
function* nodes(node) {
  yield node;
  const children = [];
  ts.forEachChild(node, (c) => { children.push(c); });
  for (const c of children) yield* nodes(c);
}
const find = (source, test, what) => {
  for (const n of nodes(source)) if (test(n)) return n;
  throw new Error(`${source.fileName}: ${what} not found`);
};
const variable = (source, name) => {
  let value = find(source, (n) => ts.isVariableDeclaration(n) && n.name.getText() === name, name).initializer;
  while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value)) value = value.expression;
  return value;
};
const strings = (node) => [...nodes(node)].filter(ts.isStringLiteral).map((n) => n.text);
const properties = (object) => new Map(object.properties.map((p) => [p.name.getText(), p.initializer]));
/** Markdown table cell: one line, pipes escaped. */
const cell = (s) => String(s).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
const code = (s) => (s === '' ? '' : `\`${cell(s)}\``);
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

/** code -> HTTP statuses, from every `new ApiError(status, code)` and the helpers that fix a status. */
function httpStatuses(root) {
  const dir = 'packages/server/src';
  const files = readdirSync(join(root, dir), { recursive: true }).filter((f) => f.endsWith('.ts')).map((f) => `${dir}/${f.replaceAll('\\', '/')}`);
  const sources = files.sort().map((f) => parse(root, f));
  const found = new Map();
  const add = (name, status) => found.set(name, (found.get(name) ?? new Set()).add(status));
  const helpers = new Map();
  for (const source of sources) {
    for (const n of nodes(source)) {
      if (!ts.isVariableDeclaration(n) || !n.initializer || !ts.isArrowFunction(n.initializer)) continue;
      const body = n.initializer.body;
      if (!ts.isNewExpression(body) || body.expression.getText() !== 'ApiError') continue;
      const [status, name] = body.arguments;
      const parameter = n.initializer.parameters.findIndex((p) => p.name.getText() === name.getText());
      const fallback = parameter < 0 ? name : n.initializer.parameters[parameter].initializer;
      helpers.set(n.name.getText(), { status: status.getText(), parameter, fallback: fallback?.text });
    }
  }
  for (const source of sources) {
    for (const n of nodes(source)) {
      if (ts.isNewExpression(n) && n.expression.getText() === 'ApiError') {
        const [status, name] = n.arguments;
        for (const literal of strings(name)) add(literal, ts.isNumericLiteral(status) ? status.text : 'varies');
      } else if (ts.isCallExpression(n) && helpers.has(n.expression.getText())) {
        const h = helpers.get(n.expression.getText());
        const given = h.parameter < 0 ? undefined : n.arguments[h.parameter];
        const name = given === undefined ? h.fallback : given.text;
        if (name !== undefined) add(name, h.status);
      }
    }
  }
  return found;
}

function errorCodes(root) {
  const problem = parse(root, 'packages/server/src/problem.ts');
  const titles = properties(variable(problem, 'TITLES'));
  const retryable = new Set(strings(variable(problem, 'RETRYABLE')));
  const statuses = httpStatuses(root);
  // A code raised without a title is listed with the 'Error' the server then sends, so that it shows.
  const names = [...titles.keys(), ...[...statuses.keys()].filter((c) => !titles.has(c)).sort()];
  const out = ['## HTTP problem codes', '',
    'The `code` member of an error response. The status is the one written where the server raises the code; a blank',
    'means the code is not raised with a literal there (it is passed on from another layer, or is reserved). The title',
    '`Error` means `problem.ts` has no title for the code.', '',
    table(['Code', 'Title', 'HTTP status', 'Retryable by default'],
      names.map((name) => [code(name), cell(titles.get(name)?.text ?? 'Error'), [...(statuses.get(name) ?? [])].sort().join(', '), retryable.has(name) ? 'yes' : 'no']))];
  for (const [heading, file, name] of UNIONS) {
    const alias = find(parse(root, file), (n) => ts.isTypeAliasDeclaration(n) && n.name.text === name, name);
    const members = strings(alias.type);
    if (members.length === 0) throw new Error(`${file}: ${name} has no literal members`);
    out.push('', `## ${heading}`, '', `\`${name}\` in \`${file}\`.`, '', members.map(code).join(', ') + '.');
  }
  return out.join('\n');
}

function configuration(root) {
  const config = parse(root, 'packages/server/src/config.ts');
  const launcher = parse(root, 'packages/server/src/launcher-config.ts');
  const listed = strings(variable(launcher, 'ALLOWED'));
  const groups = new Map(['STRINGS', 'ARRAYS', 'NUMBERS'].map((g) => [g, strings(variable(launcher, g))]));
  const keys = [...groups.values()].flat().concat(listed);
  const options = find(config, (n) => ts.isInterfaceDeclaration(n) && n.name.text === 'ServerOptions', 'ServerOptions');
  const members = new Map(options.members.map((m) => [m.name.getText(), m]));
  const hard = properties(variable(config, 'HARD'));
  const limit = (node) => {
    if (node === undefined) return '';
    const text = node.getText();
    const key = /^HARD\.(\w+)$/.exec(text)?.[1];
    return key === undefined ? text : hard.get(key).getText();
  };
  const resolver = find(config, (n) => ts.isFunctionDeclaration(n) && n.name?.text === 'resolveConfig', 'resolveConfig');
  const returned = properties(find(resolver, (n) => ts.isReturnStatement(n) && n.expression && ts.isObjectLiteralExpression(n.expression), 'the returned object').expression);
  const rows = keys.map((key) => {
    const member = members.get(key);
    if (member === undefined) throw new Error(`launcher key ${key} is not a ServerOptions member`);
    const value = returned.get(key);
    let fallback = value, max, min;
    if (value && ts.isCallExpression(value) && value.expression.getText() === 'bound') {
      [, fallback, max, min] = value.arguments;
      min ??= { getText: () => '1' };
    }
    // The default is the right side of `o.key ?? default`, which may be wrapped, as in `(o.key ?? []).map(...)`.
    const nullish = fallback && [...nodes(fallback)].find((n) => ts.isBinaryExpression(n)
      && n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && n.left.getText() === `o.${key}`);
    const doc = (member.jsDoc ?? []).map((d) => ts.getTextOfJSDocComment(d.comment) ?? '').join(' ');
    return [code(key), code(member.type.getText()), code(nullish ? limit(nullish.right) : ''), code(limit(min)), code(limit(max)), cell(doc)];
  });
  const rates = [...properties(variable(config, 'DEFAULT_RATE'))].map(([name, spec]) => {
    const p = properties(spec);
    return [code(name), code(p.get('limit').getText()), code(p.get('windowSec').getText()), code(p.get('burst')?.getText() ?? '')];
  });
  return ['## Server configuration file', '',
    'The keys `qv-server --config` accepts; any other key is refused. Defaults and bounds are the expressions in',
    '`packages/server/src/config.ts` (`MIN` is 60). `dataDir`, `publicUrl` and `registrationMode` must be written out:',
    'the file reader requires them whatever default the library has.', '',
    table(['Key', 'Type', 'Default', 'Min', 'Max', 'Note'], rows), '',
    '### `rate` classes', '', table(['Class', 'limit', 'windowSec', 'burst'], rates)].join('\n');
}

export function render(root = ROOT) {
  return ['# Server reference', '',
    'Generated by `node scripts/reference.mjs --write` from the source. Do not edit. Experimental and unaudited.', '',
    errorCodes(root), '', configuration(root), ''].join('\n');
}

export function main(argv, root = ROOT) {
  if (argv.length !== 1 || !['--write', '--check'].includes(argv[0])) {
    process.stderr.write('Usage: node scripts/reference.mjs --write | --check\n');
    return 2;
  }
  const text = render(root);
  if (argv[0] === '--write') { writeFileSync(join(root, OUTPUT), text); return 0; }
  // A Windows checkout may hold the file with CRLF; that is not drift.
  if (readFileSync(join(root, OUTPUT), 'utf8').replaceAll('\r\n', '\n') === text) return 0;
  process.stderr.write(`${OUTPUT} is out of date: run node scripts/reference.mjs --write\n`);
  return 1;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
