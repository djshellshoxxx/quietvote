// QV-28-REQ-006: `qv-server audit-schema` - a read-only look at the column names of every database in a data directory,
// against the QV-28-REQ-007 registry (schema/columns.json). It reads SQLite schema metadata only, never a cell.
// It judges names and classification: it cannot tell what an allowed column actually holds (the log/DB scan tests do).
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const REGISTRY = fileURLToPath(new URL('../../../schema/columns.json', import.meta.url));
const MAX_DATABASES = 100_000;

// Addresses, user agents, clear contacts, choices, randomness and secrets have no column at all (QV-28-REQ-006).
const NEVER = /^(ip|ips|ip_.*|.*_ip|.*_ip_.*|addr|.*_addr|.*address.*|user_agent|ua|fingerprint_device|.*device.*|.*choice.*|.*selection.*|.*plaintext.*|.*random.*|.*seed.*|.*password.*|.*passphrase.*|.*private.*|.*_share_secret)$/;
/** Allowed only when stored encrypted, wrapped or hashed (QV-28 section 6). */
const SEALED_ONLY = /(contact|email|phone|secret|token|label_|(^|_)sk($|_)|(^|_)dek($|_))/;

export type SchemaProblem = 'forbidden_name' | 'unclassified_column' | 'cleartext_confidential' | 'unreadable_database' | 'not_a_regular_file';
export interface SchemaReport { ok: boolean; databases: number; columns: number; findings: { database: 'control' | 'election'; column: string; problem: SchemaProblem; databases: number }[] }

function registryColumns(path: string): Map<string, string> {
  const value = JSON.parse(readFileSync(path, 'utf8')) as { format?: unknown; tables?: Record<string, Record<string, string>> };
  if (value.format !== 'qv-columns/v1' || typeof value.tables !== 'object' || value.tables === null) throw new Error('not a column registry');
  return new Map(Object.entries(value.tables).flatMap(([table, cols]) => Object.entries(cols).map(([c, cls]) => [`${table}.${c}`, cls] as const)));
}

/** `table.column` for every column of every table and view. */
function columnsOf(path: string): string[] {
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false, timeout: 5000 });
  try {
    return db.prepare("SELECT m.name AS t, c.name AS c FROM sqlite_schema AS m, pragma_table_xinfo(m.name) AS c WHERE m.type IN ('table','view')").all()
      .map((r) => `${String(r['t'])}.${String(r['c'])}`);
  } finally { db.close(); }
}

/** Control first, then every election file on disk, registered or not: a stray database is inspected too. */
function databaseFiles(dataDir: string): { kind: 'control' | 'election'; path: string }[] {
  const out: { kind: 'control' | 'election'; path: string }[] = [{ kind: 'control', path: join(dataDir, 'control.sqlite') }];
  const root = join(dataDir, 'elections');
  for (const shard of existsSync(root) ? readdirSync(root, { withFileTypes: true }) : []) {
    if (!shard.isDirectory()) continue;
    for (const name of readdirSync(join(root, shard.name))) {
      if (name.endsWith('.sqlite')) out.push({ kind: 'election', path: join(root, shard.name, name) });
      if (out.length > MAX_DATABASES) throw new Error('too many databases');
    }
  }
  return out;
}

export function auditSchema(dataDir: string, registryPath = REGISTRY): SchemaReport {
  const registry = registryColumns(registryPath);
  if (!existsSync(join(dataDir, 'control.sqlite'))) throw new Error('no QuietVote data directory');
  const found = new Map<string, SchemaReport['findings'][number]>();
  const add = (database: 'control' | 'election', column: string, problem: SchemaProblem): void => {
    const key = `${database}\0${column}\0${problem}`;
    const seen = found.get(key);
    if (seen) seen.databases++;
    else found.set(key, { database, column, problem, databases: 1 });
  };
  let columns = 0;
  const files = databaseFiles(dataDir);
  for (const { kind, path } of files) {
    let names: string[];
    try {
      if (!lstatSync(path).isFile()) { add(kind, '', 'not_a_regular_file'); continue; }
      names = columnsOf(path);
    } catch { add(kind, '', 'unreadable_database'); continue; }
    for (const full of names) {
      columns++;
      // Schema names come from the file: print only identifier characters.
      const shown = full.replace(/[^A-Za-z0-9_.]/g, '?').slice(0, 128);
      const name = full.slice(full.indexOf('.') + 1).toLowerCase();
      const cls = registry.get(`${kind}.${full}`);
      if (cls === undefined) add(kind, shown, 'unclassified_column');
      if (NEVER.test(name) || (SEALED_ONLY.test(name) && !/_(enc|hash|wrapped)$/.test(name))) add(kind, shown, 'forbidden_name');
      else if (cls !== undefined && /P[23]/.test(cls) && !/_(enc|hash|wrapped)$/.test(name)) add(kind, shown, 'cleartext_confidential');
    }
  }
  const findings = [...found.values()].sort((a, b) => `${a.database}.${a.column}.${a.problem}`.localeCompare(`${b.database}.${b.column}.${b.problem}`));
  return { ok: findings.length === 0, databases: files.length, columns, findings };
}

/** Exit codes: 0 no finding, 1 findings, 2 usage or unreadable input. */
export function auditSchemaMain(args: string[], out: (s: string) => void, err: (s: string) => void): number {
  let dataDir: string | undefined;
  let registry: string | undefined;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const value = args[i + 1] !== undefined && !args[i + 1]!.startsWith('-') ? args[i + 1] : undefined;
    if (args[i] === '--data-dir' && dataDir === undefined && value) { dataDir = value; i++; }
    else if (args[i] === '--registry' && registry === undefined && value) { registry = value; i++; }
    else if (args[i] === '--json') json = true;
    else { err('Usage: qv-server audit-schema --data-dir DIR [--registry FILE] [--json]\n'); return 2; }
  }
  if (dataDir === undefined) { err('Usage: qv-server audit-schema --data-dir DIR [--registry FILE] [--json]\n'); return 2; }
  let report: SchemaReport;
  try { report = auditSchema(dataDir, registry); }
  catch { err('audit-schema: cannot read the data directory or the column registry\n'); return 2; }
  if (json) out(`${JSON.stringify(report)}\n`);
  else {
    for (const f of report.findings) out(`${f.problem}: ${f.database}${f.column ? ` ${f.column}` : ''} (${f.databases} database(s))\n`);
    out(`databases: ${report.databases}, columns: ${report.columns}, findings: ${report.findings.length}; names only, no cell was read\n`);
  }
  return report.ok ? 0 : 1;
}
