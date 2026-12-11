// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-28-REQ-003, QV-28-REQ-010, QV-28-REQ-015
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { assertArchiveSchema, assertControlSchema } from '../src/archive-preservation.ts';
import { MIGRATIONS as CONTROL_MIGRATIONS } from '../src/controldb.ts';
import { openDb, type Migration, type OpenOpts } from '../src/db.ts';
import { MIGRATIONS as ELECTION_MIGRATIONS } from '../src/electiondb.ts';

const first: Migration = { version: 1, name: 'initial', sql: `
CREATE TABLE schema_migration (version INTEGER PRIMARY KEY, name TEXT NOT NULL, sha256 BLOB NOT NULL, applied_at INTEGER NOT NULL, app_version TEXT NOT NULL) STRICT;
CREATE TABLE item (id INTEGER PRIMARY KEY, value TEXT NOT NULL) STRICT;
INSERT INTO item VALUES (1, 'retained');` };
const second: Migration = { version: 2, name: 'second', sql: 'CREATE TABLE added (id INTEGER PRIMARY KEY) STRICT;' };
const applicationId = 0x51565054; // Generic migration fixture, not an incomplete election/control schema.
const options = { applicationId, synchronous: 'FULL', migrations: [first], appVersion: 'pragma-test' } as const;

function fixture(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'qv-db-pragmas-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'store.sqlite');
}

interface PragmaFault {
  label: string;
  sql: string;
  degraded: string;
  pragma: string;
  column: string;
  value: string | number;
  synchronous?: 'FULL' | 'NORMAL';
  connectionLocal?: boolean;
}
const faults: readonly PragmaFault[] = [
  { label: 'foreign keys disabled', sql: 'PRAGMA foreign_keys=ON', degraded: 'PRAGMA foreign_keys=OFF', pragma: 'foreign_keys', column: 'foreign_keys', value: 0, connectionLocal: true },
  { label: 'trusted schema enabled', sql: 'PRAGMA trusted_schema=OFF', degraded: 'PRAGMA trusted_schema=ON', pragma: 'trusted_schema', column: 'trusted_schema', value: 1, connectionLocal: true },
  { label: 'cell checks disabled', sql: 'PRAGMA cell_size_check=ON', degraded: 'PRAGMA cell_size_check=OFF', pragma: 'cell_size_check', column: 'cell_size_check', value: 0, connectionLocal: true },
  { label: 'busy timeout ignored', sql: 'PRAGMA busy_timeout=5000', degraded: 'PRAGMA busy_timeout=0', pragma: 'busy_timeout', column: 'timeout', value: 0, connectionLocal: true },
  { label: 'file journal left in DELETE', sql: 'PRAGMA journal_mode=WAL', degraded: 'PRAGMA journal_mode=DELETE', pragma: 'journal_mode', column: 'journal_mode', value: 'delete' },
  { label: 'file journal left in MEMORY', sql: 'PRAGMA journal_mode=WAL', degraded: 'PRAGMA journal_mode=MEMORY', pragma: 'journal_mode', column: 'journal_mode', value: 'memory' },
  { label: 'FULL durability reduced to NORMAL', sql: 'PRAGMA synchronous=FULL', degraded: 'PRAGMA synchronous=NORMAL', pragma: 'synchronous', column: 'synchronous', value: 1 },
  { label: 'NORMAL option ignored', sql: 'PRAGMA synchronous=NORMAL', degraded: 'PRAGMA synchronous=FULL', pragma: 'synchronous', column: 'synchronous', value: 2, synchronous: 'NORMAL' },
  { label: 'secure deletion disabled', sql: 'PRAGMA secure_delete=ON', degraded: 'PRAGMA secure_delete=OFF', pragma: 'secure_delete', column: 'secure_delete', value: 0 },
  { label: 'secure deletion left in FAST', sql: 'PRAGMA secure_delete=ON', degraded: 'PRAGMA secure_delete=FAST', pragma: 'secure_delete', column: 'secure_delete', value: 2 },
];

/** Suppress one intended SET and establish a real, measured SQLite mismatch. */
function refuseFault(t: TestContext, settings: OpenOpts, fault: PragmaFault): void {
  const exec = DatabaseSync.prototype.exec;
  let connection: DatabaseSync | undefined, accepted: DatabaseSync | undefined, reached = 0;
  const injected = t.mock.method(DatabaseSync.prototype, 'exec', function(this: DatabaseSync, sql: string): void {
    if (sql === fault.sql) {
      connection = this; reached++;
      exec.call(this, fault.degraded);
      assert.equal(this.prepare(`PRAGMA ${fault.pragma}`).get()?.[fault.column], fault.value, 'fault changes real SQLite state');
      return;
    }
    exec.call(this, sql);
  });
  try { assert.throws(() => { accepted = openDb(settings); }, /sqlite pragma self-test failed/); }
  finally { injected.mock.restore(); accepted?.close(); }
  assert.equal(reached, 1, 'configuration fault was exercised');
  assert.ok(connection);
  assert.equal(connection.isOpen, false, 'failed initialization closes its native handle');
}

for (const fault of faults) test(`startup refuses ${fault.label} before claiming or initializing a database`, (t) => {
  const path = fixture(t);
  refuseFault(t, { ...options, path, synchronous: fault.synchronous ?? 'FULL' }, fault);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA application_id').get()?.['application_id'], 0);
    assert.equal(db.prepare('PRAGMA user_version').get()?.['user_version'], 0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM sqlite_schema').get()?.['n'], 0);
  } finally { db.close(); }
});

for (const fault of faults.filter((value) => value.connectionLocal)) {
  test(`startup refuses ${fault.label} before a pending migration or its backup`, (t) => {
    const path = fixture(t);
    openDb({ ...options, path }).close();
    refuseFault(t, { ...options, path, migrations: [first, second] }, fault);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(db.prepare('PRAGMA user_version').get()?.['user_version'], 1);
      assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migration').get()?.['n'], 1);
      assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='added'").get(), undefined);
      assert.equal(db.prepare('SELECT value FROM item WHERE id=1').get()?.['value'], 'retained');
    } finally { db.close(); }
    assert.equal(existsSync(path + '.pre-migrations'), false);
  });

  test(`read-only startup refuses ${fault.label} without modifying stored bytes`, (t) => {
    const path = fixture(t);
    openDb({ ...options, path }).close();
    const before = readFileSync(path);
    refuseFault(t, { ...options, path, readOnly: true }, fault);
    assert.deepEqual(readFileSync(path), before);
  });
}

for (const fault of faults.filter((value) => value.pragma === 'foreign_keys' || value.pragma === 'trusted_schema')) {
  test(`the post-migration check still refuses ${fault.label} and closes its handle`, (t) => {
    const path = fixture(t), exec = DatabaseSync.prototype.exec;
    let connection: DatabaseSync | undefined, accepted: DatabaseSync | undefined, reached = 0;
    const injected = t.mock.method(DatabaseSync.prototype, 'exec', function(this: DatabaseSync, sql: string): void {
      exec.call(this, sql);
      if (sql === 'COMMIT') {
        connection = this; reached++;
        exec.call(this, fault.degraded);
        assert.equal(this.prepare(`PRAGMA ${fault.pragma}`).get()?.[fault.column], fault.value);
      }
    });
    try { assert.throws(() => { accepted = openDb({ ...options, path }); }, /sqlite pragma self-test failed/); }
    finally { injected.mock.restore(); accepted?.close(); }
    assert.equal(reached, 1, 'fault follows a real migration commit');
    assert.ok(connection);
    assert.equal(connection.isOpen, false);
  });
}

for (const synchronous of ['FULL', 'NORMAL'] as const) test(`file-backed startup retains ${synchronous} and all configured protections`, (t) => {
  const path = fixture(t), db = openDb({ ...options, path, synchronous });
  try {
    for (const [pragma, column, expected] of [
      ['foreign_keys', 'foreign_keys', 1], ['trusted_schema', 'trusted_schema', 0],
      ['cell_size_check', 'cell_size_check', 1], ['busy_timeout', 'timeout', 5000],
      ['journal_mode', 'journal_mode', 'wal'], ['synchronous', 'synchronous', synchronous === 'FULL' ? 2 : 1],
      ['secure_delete', 'secure_delete', 1],
    ] as const) assert.equal(db.prepare(`PRAGMA ${pragma}`).get()?.[column], expected, pragma);
    assert.equal(db.prepare('SELECT value FROM item WHERE id=1').get()?.['value'], 'retained');
  } finally { db.close(); }
});

test('the explicit in-memory database remains usable with its native memory journal', () => {
  const db = openDb({ ...options, path: ':memory:' });
  try {
    assert.equal(db.prepare('PRAGMA journal_mode').get()?.['journal_mode'], 'memory');
    assert.equal(db.prepare('SELECT value FROM item WHERE id=1').get()?.['value'], 'retained');
  } finally { db.close(); }
});

test('archive preservation still constructs both expected schemas in memory', () => {
  for (const [migrations, applicationId, check] of [
    [ELECTION_MIGRATIONS, 0x51564442, assertArchiveSchema],
    [CONTROL_MIGRATIONS, 0x51564343, assertControlSchema],
  ] as const) {
    const db = openDb({ ...options, path: ':memory:', migrations, applicationId });
    try { check(db, migrations.length); } finally { db.close(); }
  }
});

test('a read-only DELETE archive keeps its bytes and receives only connection-local settings', (t) => {
  const path = fixture(t);
  openDb({ ...options, path }).close();
  const writer = new DatabaseSync(path);
  try { writer.exec('PRAGMA journal_mode=DELETE'); } finally { writer.close(); }
  const before = readFileSync(path), exec = DatabaseSync.prototype.exec;
  const configured: string[] = [];
  const observed = t.mock.method(DatabaseSync.prototype, 'exec', function(this: DatabaseSync, sql: string): void {
    configured.push(sql); exec.call(this, sql);
    // These writer-only settings may differ on an existing read-only archive.
    if (sql === 'PRAGMA trusted_schema=OFF') exec.call(this, 'PRAGMA synchronous=NORMAL; PRAGMA secure_delete=OFF');
  });
  try {
    const db = openDb({ ...options, path, readOnly: true });
    try {
      assert.equal(db.prepare('PRAGMA journal_mode').get()?.['journal_mode'], 'delete');
      assert.equal(db.prepare('PRAGMA synchronous').get()?.['synchronous'], 1);
      assert.equal(db.prepare('PRAGMA secure_delete').get()?.['secure_delete'], 0);
      assert.equal(db.prepare('SELECT value FROM item WHERE id=1').get()?.['value'], 'retained');
      assert.throws(() => db.exec("UPDATE item SET value='forbidden'"), /readonly/i);
    } finally { db.close(); }
  } finally { observed.mock.restore(); }
  assert.equal(configured.some((sql) => /^PRAGMA (journal_mode|synchronous|secure_delete|application_id|user_version)=/.test(sql)), false);
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(readdirSync(join(path, '..')), ['store.sqlite']);
});
