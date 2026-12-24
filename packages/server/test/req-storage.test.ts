// @verifies QV-28-REQ-001 QV-28-REQ-002
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { fullElection } from './helpers/full.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const sources = (): [string, string][] => readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(ts|mjs)$/.test(f)).map((f) => [f, readFileSync(join(SRC, f), 'utf8')]);

/** Every dynamic piece of SQL text in the server, reviewed: none of these can carry request data. */
const REVIEWED: Record<string, string[]> = {
  'archive-preservation.ts': ['projection', 'ident(table.name)', 'where', "table.order.map(ident).join(',')", 'ident(name)'],
  'controldb.ts': ["ids.map(() => '?').join(',')", 'col'],
  'db.ts': ['sp', 'o.synchronous', 'o.applicationId', 'migration.version'],
  'migration-invariants.ts': ['ident(table)', 'projection', "KEYS[table].map(ident).join(',')"],
};
const SQL = /^\s*(SELECT |INSERT |UPDATE |DELETE FROM |CREATE |ALTER |DROP |PRAGMA |ATTACH |VACUUM|WITH |SAVEPOINT |RELEASE |ROLLBACK)/;

/** A literal, or a choice or concatenation of literals: fixed at authoring time. */
const constant = (n: ts.Expression): boolean => ts.isStringLiteralLike(n) ||
  (ts.isParenthesizedExpression(n) && constant(n.expression)) ||
  (ts.isConditionalExpression(n) && constant(n.whenTrue) && constant(n.whenFalse)) ||
  (ts.isBinaryExpression(n) && constant(n.left) && constant(n.right));

/** Template substitutions and concatenated operands in any string that starts like SQL, wherever it is written. */
function dynamicSql(file: string, text: string): string[] {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node) && SQL.test(node.head.text)) found.push(...node.templateSpans.filter((s) => !constant(s.expression)).map((s) => s.expression.getText(tree)));
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      let left: ts.Expression = node.left;
      while (ts.isBinaryExpression(left)) left = left.left;
      const sql = (ts.isStringLiteralLike(left) && SQL.test(left.text)) || (ts.isTemplateExpression(left) && SQL.test(left.head.text));
      if (sql && !constant(node)) found.push(node.getText(tree));
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

test('SQL text is never built from unreviewed values, and only node:sqlite opens databases', () => {
  for (const [file, text] of sources()) {
    for (const piece of dynamicSql(file, text)) assert.ok(REVIEWED[file]?.includes(piece), `${file}: SQL built from ${piece}`);
    for (const [, from] of text.matchAll(/\bfrom '([^']+)'/g)) assert.doesNotMatch(from!, /sqlite3|better-sqlite|libsql|knex|prisma|drizzle|typeorm|sequelize|kysely/, file);
  }
  const bad = "db.prepare(`SELECT * FROM t WHERE id=${id}`); db.exec('DELETE FROM t WHERE n=' + name); const q = 'UPDATE t SET a=' + a + ' WHERE 1';";
  assert.deepEqual(dynamicSql('bad.ts', bad), ['id', "'DELETE FROM t WHERE n=' + name", "'UPDATE t SET a=' + a + ' WHERE 1'", "'UPDATE t SET a=' + a"]);
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies?: Record<string, string> };
  for (const name of Object.keys(manifest.dependencies ?? {})) assert.doesNotMatch(name, /sqlite|knex|prisma|drizzle|typeorm|sequelize|kysely/);
});

test('every table in real databases is STRICT, no file is attached, and one election never answers for another', { timeout: 120_000 }, async () => {
  const w = await fullElection('storage-rules', { stopAt: 'OPEN' });
  try {
    const first = w.electionId;
    const made = await w.signed('POST', `/api/v1/orgs/${w.orgId}/elections`, { title: 'Second' }, w.owner, w.idemKey());
    assert.equal(made.status, 201);
    const second = made.json.election_id as string;
    const invite = await w.signed('POST', `/api/v1/elections/${second}/invites`, { count: 1 }, w.owner, w.idemKey());
    const inviteId = invite.json.invites[0].invite_id as string;
    const crossed = await w.signed('DELETE', `/api/v1/elections/${first}/invites/${inviteId}`);
    assert.equal(crossed.status, 404, crossed.text);
    const leaf = (await w.get(`/api/v1/elections/${first}/log/entries?from=0&limit=1`)).json.entries[0].leaf_hash as string;
    assert.equal((await w.get(`/api/v1/elections/${first}/log/entries/by-leaf/${leaf}`)).status, 200);
    assert.equal((await w.get(`/api/v1/elections/${second}/log/entries/by-leaf/${leaf}`)).status, 404);
    assert.equal((await w.get(`/api/v1/elections/${second}/log/entries/0`)).status, 404);
    await w.server.stop();

    const files = readdirSync(w.dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.sqlite')).sort();
    assert.deepEqual(files, ['control.sqlite', ...[first, second].map((id) => join('elections', id.slice(0, 2), `${id}.sqlite`))].sort());
    for (const file of files) {
      const db = new DatabaseSync(join(w.dir, file), { readOnly: true });
      const tables = db.prepare('PRAGMA table_list').all().filter((t) => t['schema'] === 'main' && t['type'] === 'table' && !String(t['name']).startsWith('sqlite_'));
      assert.ok(tables.length > 5, file);
      for (const t of tables) assert.equal(t['strict'], 1, `${relative(w.dir, file)}: ${String(t['name'])} is not STRICT`);
      if (file !== 'control.sqlite') assert.deepEqual(db.prepare('SELECT election_id FROM election').all().map((r) => r['election_id']), [file.slice(-39, -7)]);
      db.close();
    }
    for (const [file, text] of sources()) assert.doesNotMatch(text, /\bATTACH\s+(DATABASE\s+)?['"`?$:]/i, `${file} attaches a second database`);
  } finally { await w.stop(); }
});
