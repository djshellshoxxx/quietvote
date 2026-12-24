// QV-08-REQ-025 (partial): pull one election's log, recompute its tree and refuse anything that is not append-only growth
// of the last saved tree head. No server-supplied proof is used. It verifies tree growth and body digests only, not
// entry authority, ballots or witnesses, and it does not exchange tree heads with other monitors.
// The saved head is an ordinary private file, NOT durable checkpoint custody (QV-18-REQ-026, owner-gated): deleting or
// restoring the directory resets or rolls back what this command remembers.
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { MerkleTree, b64u, bodyDigest, decodeHeader, hashLeaf, parseCheckpoint, unb64u, verifyLogSignature, type Checkpoint } from '@quietvote/board';
import { bytesToHex, parseQvJson, sha256 } from '@quietvote/crypto';
import { logOrigin } from '@quietvote/protocol';
import { FailError, InputError, UsageError, needFlag, type Parsed } from './args.ts';
import { args, request } from './cmd-online.ts';
import { isHex, printJson } from './common.ts';
import { EXIT, type Io } from './io.ts';
import { readPrivateFileSync, writePrivateFileSync } from './private-files.ts';
import { receiptLogKey } from './receipt-check.ts';

interface Anchors { origin: string; logKey: Uint8Array }


const MAX_PAGE = 32 * 1024 * 1024;
const MAX_HEAD_RESPONSE = 256 * 1024;
const MAX_RUN_BYTES = 1024 * 1024 * 1024;
const PAGE_ENTRIES = 500;

type Reason = 'fork' | 'rollback' | 'not_an_extension' | 'entry_body_mismatch';
interface StoredEntry { seq: number; header_b64u: string; body_b64u?: string }

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function json(bytes: Uint8Array): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { value = undefined; }
  if (!isObj(value)) throw new FailError('server returned malformed JSON');
  return value;
}

/** Entry header of this log whose signed body digest matches the body served (a redacted body cannot be checked). */
function checkEntryBytes(e: StoredEntry, origin: string): { leaf: Uint8Array; bodyOk: boolean } | undefined {
  const header = unb64u(e.header_b64u);
  if (!header) return undefined;
  const h = decodeHeader(header);
  if (!h.ok || h.value.origin !== origin) return undefined;
  const body = e.body_b64u === undefined ? null : unb64u(e.body_b64u);
  if (body === undefined) return undefined;
  const bodyOk = body === null || (body.length === h.value.bodyLen && bytesToHex(bodyDigest(body)) === bytesToHex(h.value.bodyDigest));
  return { leaf: hashLeaf(header), bodyOk };
}

const signedHead = (note: unknown, a: Anchors): Checkpoint | undefined => {
  if (typeof note !== 'string') return undefined;
  const p = parseCheckpoint(note);
  return p.ok && p.value.origin === a.origin && verifyLogSignature(p.value, a.logKey) ? p.value : undefined;
};

/** The saved entries must reproduce the saved head; nothing is fetched on top of a damaged copy. */
function loadStore(dir: string, anchors: Anchors, head: Checkpoint | undefined): MerkleTree {
  const tree = new MerkleTree();
  const names = readdirSync(join(dir, 'entries')).sort();
  const damaged = (why: string): never => { throw new FailError(`the saved mirror is damaged (${why}); keep it and use a new --dir`); };
  if (!head) return names.length === 0 ? tree : damaged('entries without a saved head');
  for (const name of names) {
    if (!/^[0-9]{12}\.json$/.test(name)) damaged('unexpected file in entries/');
    // Files at or beyond the saved head are leftovers of an interrupted run that never committed.
    if (Number(name.slice(0, 12)) >= head.size) { unlinkSync(join(dir, 'entries', name)); continue; }
    let value: unknown;
    try { value = parseQvJson(readPrivateFileSync(join(dir, 'entries', name))); } catch { damaged(`unreadable ${name}`); }
    const list = isObj(value) && Array.isArray(value['entries']) ? value['entries'] as StoredEntry[] : damaged(`malformed ${name}`);
    for (const e of list) {
      const checked = isObj(e) && e.seq === tree.size && typeof e.header_b64u === 'string' ? checkEntryBytes(e, anchors.origin) : undefined;
      if (!checked || !checked.bodyOk) damaged(`bad entry in ${name}`);
      tree.appendLeafHash(checked!.leaf);
    }
  }
  if (tree.size !== head.size || b64u(tree.root()) !== b64u(head.root)) damaged('entries do not reproduce the saved head');
  return tree;
}

/** Evidence is content-addressed and never replaced. */
function keepEvidence(dir: string, reason: Reason, value: unknown): string {
  const data = JSON.stringify(value) + '\n';
  const path = join(dir, 'evidence', `${reason}-${bytesToHex(sha256(Buffer.from(data))).slice(0, 32)}.json`);
  if (!existsSync(path)) writePrivateFileSync(path, data);
  return path;
}

function refuse(p: Parsed, io: Io, dir: string, reason: Reason, evidence: unknown): number {
  const path = keepEvidence(dir, reason, evidence);
  if (p.has('json')) printJson(io, { status: 'refused', reason, evidence: path, saved_head_changed: false });
  else io.out(`MIRROR REFUSED: ${reason}\nevidence kept: ${path}\nthe saved head was not changed\n`);
  return EXIT.fail;
}

async function mirrorOnce(p: Parsed, io: Io, dir: string, anchors: Anchors, base: string, maxEntries: number): Promise<number> {
  const headPath = join(dir, 'head.note');
  let saved: { note: string; checkpoint: Checkpoint } | undefined;
  if (existsSync(headPath)) {
    const note = new TextDecoder().decode(readPrivateFileSync(headPath, MAX_HEAD_RESPONSE));
    const checkpoint = signedHead(note, anchors);
    if (!checkpoint) throw new FailError('the saved head does not verify for this election and log key');
    saved = { note, checkpoint };
  }
  const tree = loadStore(dir, anchors, saved?.checkpoint);
  const note = json(await request(p, io, 'GET', `${base}/log/checkpoint`, undefined, false, MAX_HEAD_RESPONSE))['note'];
  const next = signedHead(note, anchors);
  if (typeof note !== 'string' || !next) throw new FailError('server tree head is not signed by the pinned log key for this election');
  const report = (status: string, fetched: number): number => {
    const out = { status, tree_size: next.size, previous_size: saved?.checkpoint.size ?? null, entries_fetched: fetched,
      scope: 'append-only tree growth and body digests only; no entry authority, ballot, witness or freshness verdict' };
    if (p.has('json')) printJson(io, out);
    else io.out(`MIRROR ${status.toUpperCase()}: ${next.size} entries (${fetched} new)\n${out.scope}\n`);
    return EXIT.ok;
  };
  if (saved) {
    const old = saved.checkpoint;
    if (next.size < old.size) {
      return refuse(p, io, dir, 'rollback', { format: 'qv-mirror-evidence/draft-1', reason: 'rollback', saved_note: saved.note, offered_note: note });
    }
    if (next.size === old.size) {
      if (b64u(next.root) === b64u(old.root)) return report('unchanged', 0);
      // Two signed roots for one size: this file is checkable by `qv equivocation verify`.
      return refuse(p, io, dir, 'fork', { format: 'qv-equivocation/v1', kind: 'fork', notes: [saved.note, note] });
    }
  }
  if (next.size > maxEntries) throw new FailError(`the log has ${next.size} entries, above --max-entries ${maxEntries}`);

  const incoming = join(dir, 'incoming');
  rmSync(incoming, { recursive: true, force: true });
  mkdirSync(incoming, { mode: 0o700 });
  const start = tree.size;
  const pages: string[] = [];
  let total = 0;
  while (tree.size < next.size) {
    const want = Math.min(PAGE_ENTRIES, next.size - tree.size);
    const bytes = await request(p, io, 'GET', `${base}/log/entries?from=${tree.size}&limit=${want}`, undefined, false, MAX_PAGE);
    total += bytes.length;
    if (total > MAX_RUN_BYTES) throw new FailError('log download exceeds 1 GiB');
    const list = json(bytes)['entries'];
    if (!Array.isArray(list) || list.length < 1 || list.length > want) throw new FailError('server returned an empty or oversized entry page');
    const name = `${String(tree.size).padStart(12, '0')}.json`;
    const stored: StoredEntry[] = [];
    let mismatch = false;
    for (const raw of list as unknown[]) {
      if (!isObj(raw) || raw['seq'] !== tree.size || typeof raw['header_b64u'] !== 'string' ||
          (raw['body_b64u'] !== null && typeof raw['body_b64u'] !== 'string')) throw new FailError('server returned a malformed or out-of-order entry');
      const e: StoredEntry = { seq: tree.size, header_b64u: raw['header_b64u'],
        ...(raw['body_b64u'] === null ? {} : { body_b64u: raw['body_b64u'] as string }) };
      const checked = checkEntryBytes(e, anchors.origin);
      if (!checked) throw new FailError('server returned an entry header that is malformed or for another log');
      mismatch ||= !checked.bodyOk;
      stored.push(e);
      tree.appendLeafHash(checked.leaf);
    }
    if (mismatch) {
      return refuse(p, io, dir, 'entry_body_mismatch', { format: 'qv-mirror-evidence/draft-1', reason: 'entry_body_mismatch', offered_note: note, served_entries: stored });
    }
    writePrivateFileSync(join(incoming, name), JSON.stringify({ entries: stored }) + '\n');
    pages.push(name);
  }
  if (b64u(tree.root(next.size)) !== b64u(next.root) || (saved && b64u(tree.root(saved.checkpoint.size)) !== b64u(saved.checkpoint.root))) {
    // The served pages can be large, so they are moved beside the evidence file instead of being copied into it.
    const served = `served-${bytesToHex(sha256(Buffer.from(note))).slice(0, 32)}`;
    if (!existsSync(join(dir, 'evidence', served))) renameSync(incoming, join(dir, 'evidence', served));
    return refuse(p, io, dir, 'not_an_extension', { format: 'qv-mirror-evidence/draft-1', reason: 'not_an_extension',
      ...(saved ? { saved_note: saved.note } : {}), offered_note: note, served_entries_directory: served });
  }
  for (const name of pages) renameSync(join(incoming, name), join(dir, 'entries', name));
  rmSync(incoming, { recursive: true, force: true });
  writePrivateFileSync(headPath, note, true);
  return report(saved ? 'advanced' : 'initialised', next.size - start);
}

export async function cmdMirror(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { id: 'value', 'log-key': 'value', dir: 'value', 'read-key-file': 'value', 'max-entries': 'value' });
  const id = needFlag(p, 'id'), dir = needFlag(p, 'dir');
  if (!isHex(id, 16)) throw new UsageError('--id must be 32 lower-case hex digits');
  const max = p.get('max-entries') ?? '100000';
  if (!/^[1-9][0-9]{0,6}$/.test(max)) throw new UsageError('--max-entries must be an integer from 1 to 9999999');
  const logKey = receiptLogKey(needFlag(p, 'log-key'));
  const anchors = { origin: logOrigin({ election_id: id }), logKey };
  try {
    for (const sub of ['entries', 'evidence']) mkdirSync(join(dir, sub), { recursive: true, mode: 0o700 });
  } catch { throw new InputError('cannot create the --dir directory'); }
  const lock = join(dir, 'lock');
  try { closeSync(openSync(lock, 'wx', 0o600)); }
  catch { throw new InputError('another mirror run holds the lock file in --dir (remove it only if no run is active)'); }
  try { return await mirrorOnce(p, io, dir, anchors, `/api/v1/elections/${id}`, Number(max)); }
  finally { unlinkSync(lock); }
}
