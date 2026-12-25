import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Plugin } from 'esbuild';
import { plain, spell, type CompactNode } from '../i18n/compiled-runtime.ts';
import { parse, type Node } from '../i18n/icu.ts';

type MessageTable = Readonly<Record<string, string>>;
type CatalogModule = Record<string, unknown>;

const i18nDir = fileURLToPath(new URL('../i18n/', import.meta.url));
const i18nIndexPath = fileURLToPath(new URL('../i18n/index.ts', import.meta.url));
const catalogNames = ['es', 'fr', 'de', 'pt-BR', 'ar'] as const;
const catalogExports = { es: 'ES', fr: 'FR', de: 'DE', 'pt-BR': 'PT_BR', ar: 'AR' } as const;

async function loadModule(path: string, source: string): Promise<CatalogModule> {
  const digest = createHash('sha256').update(source).digest('hex');
  return await import(`${pathToFileURL(path).href}?build=${digest}`) as CatalogModule;
}

function stringTable(value: unknown, name: string): MessageTable {
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || Object.values(value).some((entry) => typeof entry !== 'string')) {
    throw new Error(`${name} is not a string message table`);
  }
  return value as MessageTable;
}

/** Parse a catalog during the build and return immutable ASTs keyed by message key. */
export function compileCatalog(messages: MessageTable): Readonly<Record<string, readonly Node[]>> {
  return Object.fromEntries(Object.entries(messages).map(([key, source]) => [key, parse(source)]));
}

/** Compact encoding read by compiled-runtime expand(): text -> string; arg 0; num 1; date 2; list 3; hash 4; plural 5; select 6. */
type Compact = CompactNode;
function compact(nodes: readonly Node[]): Compact[] {
  const cases = (c: Record<string, Node[]>): Record<string, Compact[]> => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, compact(v)]));
  return nodes.map((n): Compact => {
    switch (n.k) {
      case 'text': return n.v;
      case 'arg': return [0, n.name];
      case 'num': return [1, n.name, n.style];
      case 'date': return [2, n.name, n.kind, n.style];
      case 'list': return [3, n.name];
      case 'hash': return [4];
      case 'plural': return [5, n.name, n.ordinal ? 1 : 0, n.offset, cases(n.cases)];
      case 'select': return [6, n.name, cases(n.cases)];
    }
  });
}

/** True when the runtime can rebuild this message's AST from its text alone. */
const isPlain = (message: string): boolean => JSON.stringify(compact(parse(message))) === JSON.stringify(plain(message));

function registration(tableName: string, messages: MessageTable): string {
  const asts = compileCatalog(messages);
  const formatters = Object.entries(asts)
    .flatMap(([key, ast], index) => {
      if (isPlain(messages[key]!)) return [];
      if (spell(compact(ast)) === messages[key]) return [];
      return [`[MESSAGE_KEYS[${index}]]: compactFormatter(${JSON.stringify(compact(ast))})`];
    })
    .join(',');
  // The source catalog has already been parsed here. Omitted entries are exact one-node text literals.
  return `registerCompiledMessages(${tableName}, {${formatters}}, true);`;
}

/** The one key order shared by the emitted source table and every emitted catalog's value list: guarantee copy last, so the
 *  table states its sensitivity with one number, and sorted within each group, which compresses best. */
const tableKeys = (table: Record<string, unknown>): string[] => {
  const last = (key: string): number => ((table[key] as { sensitivity: string }).sensitivity === 'guarantee' ? 1 : 0);
  return Object.keys(table).sort().sort((a, b) => last(a) - last(b));
};

async function validateCatalog(name: typeof catalogNames[number]): Promise<void> {
  const path = `${i18nDir}catalogs/${name}.ts`;
  const source = await readFile(path, 'utf8');
  const mod = await loadModule(path, source);
  const tableName = catalogExports[name];
  const messages = stringTable(mod[tableName], tableName);
  compileCatalog(messages);
}

async function sourceModule(): Promise<string> {
  const enPath = `${i18nDir}en.ts`;
  const enSource = await readFile(enPath, 'utf8');
  const en = await loadModule(enPath, enSource);
  const raw = en.EN;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('missing EN catalog export');
  const messages: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'object' || value === null || !('message' in value) || typeof value.message !== 'string') {
      throw new Error(`invalid EN catalog entry ${key}`);
    }
    messages[key] = value.message;
  }
  const reg = registration('EN', messages);
  return `
import type { Args } from './icu.ts';
import { compactFormatter, formatCompiled, registerCompiledMessages } from './compiled-runtime.ts';
import { EN, MESSAGE_KEYS, type MessageKey } from './en.ts';
import { SOURCE_ONLY, dirOf, type LocaleDef } from './locales-core.ts';
export { EN, MESSAGE_KEYS, type MessageKey } from './en.ts';
export { offeredLocales, negotiateLocale, gate, dirOf, SOURCE_ONLY, type LocaleDef } from './locales-core.ts';
export type { Args } from './icu.ts';
export interface Translator { readonly locale: string; readonly dir: 'ltr' | 'rtl'; t(key: MessageKey, args?: Args): string; has(key: MessageKey): boolean; }
export interface TranslatorOptions { timeZone?: string; defs?: readonly LocaleDef[]; }
${reg}
export function createTranslator(locale: string, o: TranslatorOptions = {}): Translator {
  const defs = o.defs ?? SOURCE_ONLY;
  const def = defs.find((d) => d.tag === locale);
  const lang = locale.split('-')[0]!;
  const base = defs.find((d) => d.tag === lang);
  const fo = { locale, ...(o.timeZone === undefined ? {} : { timeZone: o.timeZone }) };
  const lookup = (key: MessageKey): string => {
    const entry = EN[key];
    const own = def?.messages[key] ?? (entry.sensitivity === 'guarantee' ? undefined : base?.messages[key]);
    if (own !== undefined) return own;
    if (locale !== 'en' && entry.sensitivity === 'guarantee' && def?.tier !== 'source') throw new Error(\`guarantee string \${key} is not available in \${locale}\`);
    return entry.message;
  };
  return { locale, dir: dirOf(locale, defs), t(key: MessageKey, args: Args = {}) { return formatCompiled(lookup(key), args, fo); }, has(key: MessageKey) { return key in EN; } };
}
export function format(src: string, args: Args, options: { locale: string; isolate?: boolean; timeZone?: string }): string { return formatCompiled(src, args, options); }
`;
}

/** esbuild-only substitution. Do not attach this plugin to the standalone verifier build. */
export function precompileI18nPlugin(): Plugin {
  let compiledIndex: string | undefined;
  return {
    name: 'quietvote-precompile-i18n',
    setup(build) {
      build.onStart(async () => {
        // Parsing every source table here makes malformed ICU a build error.
        compiledIndex = await sourceModule();
        for (const name of catalogNames) await validateCatalog(name);
      });
      build.onResolve({ filter: /(?:^|[\\/])i18n[\\/]index\.ts$/ }, () => ({ path: i18nIndexPath, namespace: 'quietvote-compiled-i18n' }));
      build.onLoad({ filter: /.*/, namespace: 'quietvote-compiled-i18n' }, async () => ({
        contents: compiledIndex ?? await sourceModule(),
        loader: 'ts',
        resolveDir: i18nDir,
      }));
      // Translator notes (`description`) are tooling metadata read by the lint/extract scripts only; the shipped client needs just
      // `message` and `sensitivity` (+ `maxLength`, unused at runtime). Emit the table without them.
      build.onLoad({ filter: /[\\/]i18n[\\/]en\.ts$/ }, async (args) => {
        const source = await readFile(args.path, 'utf8');
        const raw = (await loadModule(args.path, source)).EN as Record<string, { message: string; sensitivity: string }>;
        // A message that its own AST spells out is shipped as the AST only.
        const text = (message: string): string => {
          if (isPlain(message)) return JSON.stringify(message);
          const nodes = compact(parse(message));
          return spell(nodes) === message ? `spelled(${JSON.stringify(nodes)})` : JSON.stringify(message);
        };
        const keys = tableKeys(raw);
        // Keys and messages are stored apart, and each sorted key only as what differs from the one before it: both
        // compress far better than one `key: value` row per message.
        let previous = '';
        const coded = keys.map((key) => {
          let shared = 0;
          while (shared < 35 && shared < previous.length && previous[shared] === key[shared]) shared++;
          previous = key;
          return shared.toString(36) + key.slice(shared);
        }).join(' ');
        const firstGuarantee = keys.findIndex((key) => raw[key]!.sensitivity === 'guarantee');
        return {
          resolveDir: i18nDir,
          contents: `import { spelled } from './compiled-runtime.ts';
export type Sensitivity = 'guarantee' | 'normal';
export interface CatalogEntry { message: string; sensitivity: Sensitivity }
let previous = '';
export type MessageKey = string;
export const MESSAGE_KEYS: MessageKey[] = ${JSON.stringify(coded)}.split(' ').map((part) => (previous = previous.slice(0, parseInt(part[0]!, 36)) + part.slice(1)));
const messages: string[] = [${keys.map((key) => text(raw[key]!.message)).join(',\n')}];
export const EN: Record<string, CatalogEntry> = Object.fromEntries(MESSAGE_KEYS.map((key, i) => [key, { message: messages[i]!, sensitivity: i >= ${firstGuarantee} ? 'guarantee' : 'normal' }]));
`,
          loader: 'ts',
        };
      });
      build.onLoad({ filter: /[\\/]i18n[\\/]catalogs[\\/](?:es|fr|de|pt-BR|ar)\.ts$/ }, async (args) => {
        const normalizedPath = args.path.replace(/\\/g, '/');
        const name = /\/catalogs\/([^/]+)\.ts$/.exec(normalizedPath)?.[1] as typeof catalogNames[number] | undefined;
        if (name === undefined || !catalogNames.includes(name)) return;
        const source = await readFile(args.path, 'utf8');
        const mod = await loadModule(args.path, source);
        const tableName = catalogExports[name];
        const messages = stringTable(mod[tableName], tableName);
        // Catalogs share the source key dictionary. Keep source/AST pairs together so their repeated text stays within
        // the compressor window. Exact text-only messages need no AST; null slots preserve absent translations.
        const enPath = `${i18nDir}en.ts`;
        const enSource = await readFile(enPath, 'utf8');
        const keys = tableKeys((await loadModule(enPath, enSource)).EN as Record<string, unknown>);
        const known = new Set(keys);
        if (Object.keys(messages).some((key) => !known.has(key))) throw new Error(`${name} catalog contains unknown source keys`);
        const asts = compileCatalog(messages);
        const values = keys.map((key) => {
          const message = messages[key];
          if (message === undefined) return null;
          const ast = asts[key]!;
          if (isPlain(message)) return message;
          const nodes = compact(ast);
          return spell(nodes) === message ? { c: nodes } : [message, nodes];
        });
        return {
          contents: `import { MESSAGE_KEYS } from '../en.ts';
import { registerCompiledCatalog } from '../compiled-runtime.ts';
export const ${tableName}: Record<string, string> = registerCompiledCatalog(MESSAGE_KEYS, ${JSON.stringify(values)});\n`,
          loader: 'ts',
          resolveDir: dirname(args.path),
        };
      });
    },
  };
}
