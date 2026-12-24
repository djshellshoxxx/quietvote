// Preload that makes this process report an old SQLite, as an outdated runtime would.
import { DatabaseSync } from 'node:sqlite';

const prepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function (sql: string) {
  const statement = prepare.call(this, sql);
  if (sql === 'SELECT sqlite_version() AS v') statement.get = () => ({ v: process.env['QV_TEST_SQLITE_VERSION'] ?? '3.36.0' });
  return statement;
};
