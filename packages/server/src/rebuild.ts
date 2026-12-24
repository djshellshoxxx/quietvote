// QV-28-REQ-017: rebuild projection tables from log_entry and compare them with the live tables. Check only: nothing in
// the data directory is written (see NOTES.md for why there is no repair mode).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { MerkleTree, b64u, bodyDigest, decodeHeader, hashLeaf, type EntryType } from '@quietvote/board';
import { bytesToHex, jcs, parseQvJson } from '@quietvote/crypto';
import { rollRoot } from '@quietvote/protocol';
import { MIGRATIONS as CONTROL_MIGRATIONS } from './controldb.ts';
import { lockDataDirectory } from './data-lock.ts';
import { all, closeDb, openDb, run } from './db.ts';
import { ElectionDb } from './electiondb.ts';
import { SERVER_VERSION } from './election.ts';
import { lifecycleEventForEntry, transition } from './lifecycle.ts';
import { readLauncherConfig } from './launcher-config.ts';
import type { ElectionStateName } from './controldb.ts';

export type RebuildStatus = 'match' | 'mismatch' | 'unverifiable';
export interface RebuildElection {
  election_id: string;
  status: RebuildStatus;
  /** Names of differing tables only; row contents are never reported. */
  tables: string[];
  /** Stable reason when the log itself (or its schema) prevents a rebuild. */
  code?: 'SCHEMA_NOT_CURRENT' | 'LOG_INVALID' | 'LOG_NOT_REPLAYABLE';
}
export interface RebuildReport { mode: 'check'; ok: boolean; elections: RebuildElection[] }

class Unverifiable extends Error {
  readonly code: NonNullable<RebuildElection['code']>;
  constructor(code: NonNullable<RebuildElection['code']>) { super(code); this.code = code; }
}
const unverifiable = (code: NonNullable<RebuildElection['code']>): never => { throw new Unverifiable(code); };

/** Every projection table this implementation has. `projection_state` is unused today, so any row in it is a difference. */
const TABLES = ['election', 'voter', 'ballot_ref', 'ballot_index', 'redaction', 'projection_state'] as const;
const QUERIES: Record<(typeof TABLES)[number], string> = {
  election: 'SELECT election_id,state,phase_seq,tree_size,title FROM election ORDER BY election_id',
  voter: 'SELECT voter_kid,pk,alg,status,registered_at,roll_index,weight FROM voter ORDER BY voter_kid',
  ballot_ref: 'SELECT seq,voter_kid,kind,leaf_hash FROM ballot_ref ORDER BY seq',
  ballot_index: 'SELECT voter_kid,first_seq,latest_seq,ballot_count FROM ballot_index ORDER BY voter_kid',
  redaction: 'SELECT seq FROM redaction ORDER BY seq',
  projection_state: 'SELECT key,value,as_of_seq FROM projection_state ORDER BY key',
};

/** Canonical deterministic dump of one table: fixed column and row order, blobs as hex, phase_seq with sorted keys. */
function dump(db: DatabaseSync, table: (typeof TABLES)[number]): string {
  return db.prepare(QUERIES[table]).all().map((row) => JSON.stringify(Object.entries(row).map(([name, value]) => {
    if (value instanceof Uint8Array) return bytesToHex(value);
    if (name === 'phase_seq') {
      try { return new TextDecoder().decode(jcs(JSON.parse(value as string))); } catch { return value; }
    }
    return value;
  }))).join('\n');
}

interface LogRow {
  seq: number; type: string; author: string; header: Uint8Array; body: Uint8Array | null;
  leaf_hash: Uint8Array; redacted_at: number | null;
}
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

/**
 * Derives the projections from the log into `scratch`, using the same writers as the append path. Invitations,
 * registrations and the draft title are operator data that the log does not contain: they are copied from `live`.
 */
function rebuild(live: ElectionDb, scratch: ElectionDb): void {
  const row = live.row();
  const out = scratch.db;
  out.exec('PRAGMA foreign_keys=OFF'); // scratch holds projections only, not the log they reference
  run(out, `INSERT INTO election(election_id,origin,state,log_pk,srv_pk,access,title,org_id,created_at,imported)
    VALUES (?,?,'DRAFT',?,?,?,?,?,?,?)`, row.election_id, row.origin, row.log_pk, row.srv_pk, row.access, row.title, row.org_id, row.created_at, row.imported);
  for (const v of all<{ voter_kid: string; pk: Uint8Array; alg: string; status: string; registered_at: number; weight: number }>(
    live.db, 'SELECT voter_kid,pk,alg,status,registered_at,weight FROM voter')) {
    run(out, 'INSERT INTO voter(voter_kid,pk,alg,status,registered_at,weight) VALUES (?,?,?,?,?,?)',
      v.voter_kid, v.pk, v.alg, v.status === 'pending' ? 'pending' : 'approved', v.registered_at, v.weight);
  }

  let state: ElectionStateName = 'DRAFT';
  const phaseSeq: Record<string, number> = {};
  const tree = new MerkleTree();
  const checkpoint = live.store.latestCheckpoint();
  let title = row.title;
  let committed = false;
  let seq = 0;
  for (const r of live.db.prepare('SELECT seq,type,author,header,body,leaf_hash,redacted_at FROM log_entry ORDER BY seq').iterate() as Iterable<unknown> as Iterable<LogRow>) {
    const decoded = decodeHeader(new Uint8Array(r.header));
    if (!decoded.ok) unverifiable('LOG_INVALID');
    const h = (decoded as Extract<typeof decoded, { ok: true }>).value;
    const leaf = hashLeaf(new Uint8Array(r.header));
    if (r.seq !== seq || h.origin !== row.origin || h.type !== r.type || b64u(h.author) !== r.author || !same(leaf, r.leaf_hash) ||
        (r.body !== null && !same(bodyDigest(new Uint8Array(r.body)), h.bodyDigest))) unverifiable('LOG_INVALID');
    tree.appendLeafHash(leaf);
    seq++;
    if (r.redacted_at !== null) run(out, "INSERT INTO redaction(seq,redacted_at,reason) VALUES (?,?,'operator')", r.seq, r.redacted_at);
    const type: EntryType = h.type;
    if (type === 'ballot' || type === 'ballot_audit') scratch.recordBallot(r.seq, r.author, type === 'ballot' ? 'cast' : 'spoil', leaf);
    let record: unknown;
    if (type === 'manifest' || type === 'notice' || type === 'roll_commit') {
      if (r.body === null) unverifiable('LOG_NOT_REPLAYABLE');
      try { record = parseQvJson(new Uint8Array(r.body!)); } catch { unverifiable('LOG_INVALID'); }
    }
    if (type === 'manifest') title = (record as { body: { title: string } }).body.title;
    const event = lifecycleEventForEntry(type, record);
    if (event !== undefined) {
      const next = transition(state, event);
      if (next === undefined) unverifiable('LOG_INVALID');
      state = next!;
      phaseSeq[event === 'election_open' ? 'open' : event === 'election_close' ? 'close' : event] = r.seq;
    }
    if (type === 'roll_commit') {
      // The log binds membership only by its root. A pinned list or the committed rows must reproduce it.
      const keys = live.pinnedRoll()?.keys ?? (row.imported === 1
        ? all<{ pk: Uint8Array }>(live.db, 'SELECT pk FROM voter').map((v) => bytesToHex(v.pk)).sort() : live.committedKeysHex());
      const body = (record as { body: { root: string; size: number } }).body;
      const root = rollRoot([...keys]);
      // An unreproducible root means the membership rows changed: leave them uncommitted so the voter table differs.
      if (root.ok && bytesToHex(root.value) === body.root && keys.length === body.size) {
        scratch.commitRoll([...keys]);
        committed = true;
      } else run(out, "UPDATE voter SET status='rejected'");
    }
  }
  if (checkpoint === undefined ? seq !== 0 : checkpoint.size !== seq || !same(checkpoint.root, tree.root())) unverifiable('LOG_INVALID');
  // Imported mirrors store the bundle's roll as committed even when the log stops before roll_commit.
  if (!committed && row.imported === 1) {
    scratch.commitRoll(all<{ pk: Uint8Array }>(out, 'SELECT pk FROM voter').map((v) => bytesToHex(v.pk)).sort());
  }
  scratch.setState(row.imported === 1 ? 'IMPORTED' : state, phaseSeq, seq);
  scratch.setTitle(title);
}

/** Compares one election database with its rebuild. Opens the database read-only; the caller owns exclusivity. */
export function checkElectionProjections(path: string, electionId: string): RebuildElection {
  let live: ElectionDb | undefined;
  let scratch: ElectionDb | undefined;
  try {
    try { live = new ElectionDb(path, SERVER_VERSION, { readOnly: true }); }
    catch { return { election_id: electionId, status: 'unverifiable', tables: [], code: 'SCHEMA_NOT_CURRENT' }; }
    scratch = new ElectionDb(':memory:', SERVER_VERSION);
    live.db.exec('BEGIN'); // one consistent snapshot for the log and every table
    try {
      if (live.row().election_id !== electionId) unverifiable('LOG_INVALID');
      rebuild(live, scratch);
      const tables = TABLES.filter((t) => dump(live!.db, t) !== dump(scratch!.db, t));
      return { election_id: electionId, status: tables.length === 0 ? 'match' : 'mismatch', tables };
    } finally { live.db.exec('COMMIT'); }
  } catch (error) {
    return { election_id: electionId, status: 'unverifiable', tables: [], code: error instanceof Unverifiable ? error.code : 'LOG_INVALID' };
  } finally {
    live?.close();
    scratch?.close();
  }
}

/** Checks every registered, non-deleted election under the existing exclusive data lock (the server must be stopped). */
export function checkProjections(dataDir: string): RebuildReport {
  if (!existsSync(join(dataDir, 'control.sqlite'))) throw new Error('no QuietVote data directory');
  const lock = lockDataDirectory(dataDir);
  try {
    const control = openDb({ path: join(lock.dataDir, 'control.sqlite'), applicationId: 0x51564343, synchronous: 'FULL',
      migrations: CONTROL_MIGRATIONS, appVersion: SERVER_VERSION, readOnly: true });
    let registry: { election_id: string }[];
    try { registry = all(control, "SELECT election_id FROM election_registry WHERE state<>'DELETED' ORDER BY election_id"); }
    finally { closeDb(control); }
    const elections = registry.map(({ election_id: id }) => {
      // The path is derived from the validated id, never taken from stored text.
      if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('invalid election registry');
      const path = join(lock.dataDir, 'elections', id.slice(0, 2), `${id}.sqlite`);
      return checkElectionProjections(path, id);
    });
    return { mode: 'check', ok: elections.every((e) => e.status === 'match'), elections };
  } finally { lock.release(); }
}

export const REBUILD_USAGE = 'Usage: qv-server rebuild-projections --config FILE\n';
/** Check only. Exit 0: every election matches; 1: mismatch or unverifiable; 2: usage or configuration. */
export function rebuildMain(args: string[], out: (text: string) => void, err: (text: string) => void): number {
  if (args.length !== 2 || args[0] !== '--config') { err(REBUILD_USAGE); return 2; }
  let dataDir: string;
  try { dataDir = readLauncherConfig(args[1]!).dataDir; }
  catch { err('qv-server: CONFIG_INVALID\n'); return 2; }
  try {
    const report = checkProjections(dataDir);
    out(JSON.stringify(report) + '\n');
    return report.ok ? 0 : 1;
  } catch {
    err('qv-server: REBUILD_UNAVAILABLE (stop the server and check the data directory)\n');
    return 1;
  }
}
