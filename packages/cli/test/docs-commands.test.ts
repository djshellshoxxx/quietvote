// Drift check between the `qv` commands the documents name (in code spans and blocks) and the commands that exist.
// The documents are not edited here: every existing difference is listed below, and both a new one and a stale entry fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { commandNames } from '../src/main.ts';
import { ROOT } from './helpers.ts';

/** Named by a document, not provided by `qv`. There is no `quietvote` executable; the server has `qv-server doctor`. */
const NAMED_NOT_PROVIDED = [
  'quietvote doctor', 'quietvote export', 'quietvote backup', 'quietvote restore', 'quietvote purge', 'quietvote verify',
  'quietvote rotate-sth-key', 'quietvote import', 'quietvote serve', 'quietvote show', 'quietvote support-bundle',
  'quietvote verify-self', 'quietvote verify-spoiled',
  'qv audit', 'qv audit-schema', 'qv ceremony', 'qv check-updates', 'qv export-org', 'qv import', 'qv init', 'qv kek',
  'qv mirror-sync', 'qv rebuild-projections', 'qv restore-check', 'qv self-audit', 'qv verify-client', 'qv verify-db', 'qv witness',
];
/** Provided by `qv`, named by none of the documents read here (the built-in help does list them). */
const PROVIDED_NOT_NAMED: string[] = [
  'ballot audit', 'ballot status', 'election check-tally', 'election export-entry',
  'election sign-record', 'health', 'missing-ballot verify', 'online admin-status',
  'online election-create', 'online election-draft', 'online election-export', 'online election-inspect',
  'online election-pinned-roll', 'online election-submit', 'online election-tally-draft', 'online enroll',
  'online export-acknowledge', 'online export-create', 'online export-deletion-notice', 'online export-download',
  'online export-inspect', 'online export-list', 'online instance', 'online invites-create',
  'online org-create', 'online org-inspect', 'online receipt-check', 'online registration-preview',
  'policy-draft validate',
];

function documents(): string {
  const docs = readdirSync(join(ROOT, 'docs')).filter((f) => /^\d{2}-.*\.md$/.test(f)).map((f) => `docs/${f}`);
  return [...docs, 'docs/GOVERNANCE-CLI.md', 'docs/OFFLINE-BACKUP-RESTORE.md', 'README.md', 'packages/cli/NOTES.md']
    .map((f) => readFileSync(join(ROOT, f), 'utf8')).join('\n');
}

/** `qv …` and `quietvote …` invocations inside code; `a|b|c` lists count as each command. */
export function mentioned(text: string): string[] {
  const fences = text.match(/```[\s\S]*?```/g) ?? [];
  const spans = text.replace(/```[\s\S]*?```/g, '').match(/`[^`\n]+`/g) ?? [];
  return [...fences, ...spans].flatMap((code) => [...code.matchAll(/(?:^|[\s`(;|&$])(qv|quietvote)[ \t]+([a-z][a-z|-]*)(?:[ \t]+([a-z][a-z-]*))?/gm)]
    .flatMap(([, bin, names, sub]) => names!.split('|').filter(Boolean).map((name) => [bin, name, sub].filter(Boolean).join(' '))));
}

export function drift(text: string, commands: readonly string[]): { notProvided: string[]; notNamed: string[] } {
  const leaves = new Set([...commands, 'help', 'version']);
  const groups = new Set(commands.filter((c) => c.includes(' ')).map((c) => c.split(' ')[0]!));
  const notProvided = new Set<string>();
  const named = new Set<string>();
  for (const m of mentioned(text)) {
    const [bin, name, sub] = m.split(' ') as [string, string, string?];
    if (bin === 'quietvote') { notProvided.add(`quietvote ${name}`); continue; }
    if (leaves.has(name)) { named.add(name); continue; }
    if (!groups.has(name)) { notProvided.add(`qv ${name}`); continue; }
    if (sub === undefined) continue;
    if (leaves.has(`${name} ${sub}`)) named.add(`${name} ${sub}`);
    else notProvided.add(`qv ${name} ${sub}`);
  }
  return { notProvided: [...notProvided].sort(), notNamed: commands.filter((c) => !named.has(c)).sort() };
}

test('documented and existing qv commands differ only by the listed cases', () => {
  const result = drift(documents(), commandNames());
  assert.deepEqual(result.notProvided, [...NAMED_NOT_PROVIDED].sort());
  assert.deepEqual(result.notNamed, [...PROVIDED_NOT_NAMED].sort());
});

test('a made-up command and an undocumented one are both reported', () => {
  const result = drift('run `qv frobnicate` or\n```\nqv ballot shred --x\nqv keygen --out k\n```', ['keygen', 'ballot encrypt']);
  assert.deepEqual(result, { notProvided: ['qv ballot shred', 'qv frobnicate'], notNamed: ['ballot encrypt'] });
});
