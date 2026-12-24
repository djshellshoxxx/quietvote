// QV-28-REQ-007 and QV-08-REQ-005: every real column has a QV-28 privacy class, and none is shaped to hold what the
// server must never store. Marker-based content checks live in privacy-markers.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ControlDb } from '../src/controldb.ts';
import { ElectionDb } from '../src/electiondb.ts';

interface Registry { tables: Record<string, Record<string, string>>; derived: string[] }
const root = fileURLToPath(new URL('../../../', import.meta.url));
const registry = JSON.parse(readFileSync(join(root, 'schema/columns.json'), 'utf8')) as Registry;
const defined = new Set([...readFileSync(join(root, 'docs/28-data-model-storage.md'), 'utf8').matchAll(/^\| \*\*(P\d)\*\* /gm)].map((m) => m[1]!));

function actualColumns(): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'qv-columns-'));
  const control = new ControlDb(dir, () => 0, 'columns-test');
  const election = new ElectionDb(join(dir, 'election.sqlite'), 'columns-test');
  try {
    return Object.entries({ control: control.db, election: election.db }).flatMap(([id, db]) =>
      db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().flatMap((t) =>
        db.prepare('SELECT name FROM pragma_table_xinfo(?)').all(String(t['name'])).map((c) => `${id}.${String(t['name'])}.${String(c['name'])}`))).sort();
  } finally {
    election.close();
    control.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
function problems(columns: string[], reg: Registry): string[] {
  const listed = new Map<string, string>(Object.entries(reg.tables).flatMap(([table, cols]) => Object.entries(cols).map(([c, cls]) => [`${table}.${c}`, cls] as const)));
  const out = [
    ...columns.filter((c) => !listed.has(c)).map((c) => `unclassified ${c}`),
    ...[...listed.keys()].filter((c) => !columns.includes(c)).map((c) => `removed ${c}`),
    ...reg.derived.filter((c) => !listed.has(c)).map((c) => `removed ${c}`),
  ];
  for (const [field, cls] of listed) {
    if (!cls.split('/').every((p) => defined.has(p.replace(/-hash$/, '')))) out.push(`unknown class ${field}`);
    // Section 6: confidential and secret values are stored only encrypted, wrapped or hashed.
    if (/P[23]/.test(cls) && !/_(enc|hash|wrapped)$/.test(field)) out.push(`cleartext ${field}`);
  }
  // Addresses, user agents, contacts in clear, choices, randomness and secrets have no column at all.
  const never = /^(ip|ips|ip_.*|.*_ip|.*_ip_.*|addr|.*_addr|.*address.*|user_agent|ua|.*choice.*|.*selection.*|.*plaintext.*|.*random.*|.*seed.*|.*password.*|.*private.*)$/;
  const sealedOnly = /(contact|email|phone|secret|token|label_|(^|_)sk($|_)|(^|_)dek($|_))/;
  for (const field of columns) {
    const name = field.split('.')[2]!;
    if (never.test(name) || (sealedOnly.test(name) && !/_(enc|hash|wrapped)$/.test(name))) out.push(`forbidden ${field}`);
  }
  return out;
}

test('every control and election column is classified and none is forbidden', () => {
  assert.deepEqual([...defined], ['P0', 'P1', 'P2', 'P3', 'P4']);
  assert.deepEqual(problems(actualColumns(), registry), []);
});

test('unclassified, removed, forbidden and cleartext-confidential columns each fail', () => {
  const columns = actualColumns();
  for (const name of ['ip', 'client_ip', 'ip_address', 'user_agent', 'contact', 'email', 'choice', 'selections', 'ballot_randomness', 'voter_seed', 'log_sk', 'webhook_secret']) {
    const field = `election.voter.${name}`;
    const found = problems([...columns, field], registry);
    assert.ok(found.includes(`unclassified ${field}`) && found.includes(`forbidden ${field}`), name);
  }
  assert.ok(problems(columns.filter((c) => c !== 'election.voter.pk'), registry).includes('removed election.voter.pk'));
  const loose = structuredClone(registry);
  loose.tables['election.voter']!['pk'] = 'P2';
  loose.tables['election.voter']!['alg'] = 'P9';
  const found = problems(columns, loose);
  assert.ok(found.includes('cleartext election.voter.pk') && found.includes('unknown class election.voter.alg'));
});
