// QV-12-REQ-002 (export half only): one organization's public election exports with a file/hash manifest.
// Uses the existing recorded-export APIs; nothing is acknowledged, noticed or purged, and only allowlisted public
// organization fields are written. A matching hash is not election verification (run `qv verify`).
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bytesToHex, parseQvJson, sha256, wipe } from '@quietvote/crypto';
import { FailError, InputError, UsageError, needFlag, type Parsed } from './args.ts';
import { checkArtifact, exportRecord, retainedBytes, type ExportRecord } from './cmd-online-exports.ts';
import { AUTH, RequestError, args, request, withManagementKey, type ManagementKey } from './cmd-online.ts';
import { isHex, printJson, readBounded } from './common.ts';
import { EXIT, type Io } from './io.ts';
import { writePrivateFileSync } from './private-files.ts';

export const ORG_EXPORT_FORMAT = 'qv-org-export/draft-1';
const ID = /^[a-z2-7]{26}$/;
const MAX_JSON = 1024 * 1024;
const MAX_ARCHIVE = 64 * 1024 * 1024;
const MAX_ELECTIONS = 10_000;

interface FileEntry { path: string; bytes: number; sha256: string }
interface ElectionRow { election_id: string; state: string; status: 'exported' | 'not_exportable'; tree_size?: number; root_hash?: string }

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const badServer = (): never => { throw new FailError('server returned malformed organization export data'); };

function decode(bytes: Uint8Array): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return badServer(); }
  return isObj(value) ? value : badServer();
}

/** Exclusive publication: an existing file is never replaced. */
function save(dir: string, path: string, data: Uint8Array | string, files: FileEntry[]): void {
  const bytes = typeof data === 'string' ? Buffer.from(data) : data;
  try { writePrivateFileSync(join(dir, path), bytes); }
  catch { throw new InputError(`cannot create ${path}; existing files are never overwritten`); }
  files.push({ path, bytes: bytes.length, sha256: bytesToHex(sha256(bytes)) });
}

function keep(dir: string, path: string, max: number, files: FileEntry[]): Uint8Array {
  const bytes = readBounded(join(dir, path), max, path);
  files.push({ path, bytes: bytes.length, sha256: bytesToHex(sha256(bytes)) });
  return bytes;
}

/** A finished directory is only re-hashed; no server is contacted and nothing is written. */
function checkFinished(dir: string, orgId: string, io: Io): number {
  let manifest: unknown;
  try { manifest = parseQvJson(readBounded(join(dir, 'manifest.json'), MAX_JSON * 8, 'manifest.json')); }
  catch { throw new InputError('manifest.json is not a readable organization export manifest'); }
  if (!isObj(manifest) || manifest['format'] !== ORG_EXPORT_FORMAT || manifest['org_id'] !== orgId ||
      !Array.isArray(manifest['files']) || typeof manifest['complete'] !== 'boolean') {
    throw new InputError('manifest.json belongs to another organization or format; use a new --out directory');
  }
  for (const f of manifest['files'] as unknown[]) {
    if (!isObj(f) || typeof f['path'] !== 'string' || !/^(org\.json|elections\/[0-9a-f]{32}\.(qvb|json))$/.test(f['path'])) {
      throw new InputError('manifest.json lists an unexpected path');
    }
    const bytes = readBounded(join(dir, f['path']), MAX_ARCHIVE, f['path']);
    if (bytes.length !== f['bytes'] || bytesToHex(sha256(bytes)) !== f['sha256']) throw new FailError(`${f['path']} differs from manifest.json`);
  }
  printJson(io, { directory: dir, already_exported: true, complete: manifest['complete'], files_match_manifest: true, verified: false });
  return manifest['complete'] ? EXIT.ok : EXIT.incomplete;
}

const get = async (p: Parsed, io: Io, key: ManagementKey, path: string, limit = MAX_JSON): Promise<Record<string, unknown>> =>
  decode(await request(p, io, 'GET', path, undefined, key, limit));

async function organization(p: Parsed, io: Io, key: ManagementKey, org: string): Promise<string> {
  const base = `/api/v1/orgs/${org}`;
  const info = await get(p, io, key, base), keys = await get(p, io, key, `${base}/keys`);
  if (info['org_id'] !== org || typeof info['name'] !== 'string' || typeof info['created_at'] !== 'string' || !Array.isArray(keys['items'])) badServer();
  const items = (keys['items'] as unknown[]).map((k) => {
    if (!isObj(k) || typeof k['key_id'] !== 'string' || typeof k['role'] !== 'string') return badServer();
    return { key_id: k['key_id'], role: k['role'], ...(typeof k['label'] === 'string' ? { label: k['label'] } : {}) };
  });
  return JSON.stringify({ format: ORG_EXPORT_FORMAT, org_id: org, name: info['name'], created_at: info['created_at'], keys: items }, null, 2) + '\n';
}

async function elections(p: Parsed, io: Io, key: ManagementKey, org: string): Promise<{ id: string; state: string }[]> {
  const out: { id: string; state: string }[] = [];
  let cursor: string | undefined;
  do {
    const page = await get(p, io, key, `/api/v1/orgs/${org}/elections?limit=500${cursor === undefined ? '' : `&cursor=${cursor}`}`);
    if (!Array.isArray(page['items'])) badServer();
    for (const e of page['items'] as unknown[]) {
      // The id becomes a file name, so it is validated before any use.
      if (!isObj(e) || !isHex(e['election_id'], 16) || typeof e['state'] !== 'string' || (out.length > 0 && e['election_id'] <= out.at(-1)!.id)) badServer();
      const row = e as { election_id: string; state: string };
      out.push({ id: row.election_id, state: row.state });
    }
    const next = page['next_cursor'];
    if (next !== null && (!isHex(next, 16) || next !== out.at(-1)?.id)) badServer();
    cursor = next === null ? undefined : next as string;
  } while (cursor !== undefined && out.length <= MAX_ELECTIONS);
  if (out.length > MAX_ELECTIONS) throw new FailError('organization exceeds the 10000 election export limit');
  return out;
}

/** Creates one recorded export and waits for its job; undefined when the election has nothing to export yet. */
async function newExport(p: Parsed, io: Io, key: ManagementKey, election: string): Promise<ExportRecord | undefined> {
  const idempotency = `org-export-${bytesToHex(io.rng.bytes(16))}`;
  const post: Parsed = { ...p, has: (n) => n === 'idempotency-key' || p.has(n), get: (n) => (n === 'idempotency-key' ? idempotency : p.get(n)) };
  const base = `/api/v1/elections/${election}/exports`;
  let job: Record<string, unknown>;
  try { job = decode(await request(post, io, 'POST', base, { kind: 'public' }, key, MAX_JSON)); }
  catch (e) {
    if (e instanceof RequestError && e.serverCode === 'WRONG_PHASE') return undefined;
    throw e;
  }
  const jobId = job['job_id'];
  if (typeof jobId !== 'string' || !ID.test(jobId)) badServer();
  for (let attempt = 0; job['state'] !== 'done'; attempt++) {
    if (job['state'] === 'failed' || job['state'] === 'expired' || attempt >= 120) {
      throw new FailError('an export job did not finish; rerun this command to resume');
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(50 * (attempt + 1), 1000)));
    job = await get(p, io, key, `/api/v1/jobs/${jobId as string}`);
  }
  const id = isObj(job['result']) ? job['result']['export_id'] : undefined;
  if (typeof id !== 'string' || !ID.test(id)) return badServer();
  return exportRecord(await get(p, io, key, `${base}/${id}`), id);
}

async function election(p: Parsed, io: Io, key: ManagementKey, dir: string, e: { id: string; state: string }, files: FileEntry[]): Promise<ElectionRow> {
  const archive = `elections/${e.id}.qvb`, sidecar = `elections/${e.id}.json`;
  const haveArchive = existsSync(join(dir, archive)), haveSidecar = existsSync(join(dir, sidecar));
  let record: ExportRecord;
  if (haveArchive) {
    const local = retainedBytes(join(dir, archive));
    if (haveSidecar) {
      let value: unknown;
      try { value = JSON.parse(new TextDecoder().decode(keep(dir, sidecar, MAX_JSON, files))); } catch { value = undefined; }
      const id = isObj(value) && typeof value['export_id'] === 'string' ? value['export_id'] : '';
      record = exportRecord(value, id);
    } else {
      // Interrupted between the two files: accept the archive only if the server still records these exact bytes.
      const listed = await get(p, io, key, `/api/v1/elections/${e.id}/exports`);
      const digest = bytesToHex(sha256(local));
      const found = (Array.isArray(listed['items']) ? listed['items'] as unknown[] : []).find((r) => isObj(r) && r['sha256'] === digest);
      if (!isObj(found) || typeof found['export_id'] !== 'string') {
        throw new FailError(`${archive} has no record here or on the server; move it aside and rerun`);
      }
      record = exportRecord(found, found['export_id']);
    }
    checkArtifact(local, record, e.id);
    files.push({ path: archive, bytes: local.length, sha256: record.sha256 });
    if (!haveSidecar) save(dir, sidecar, sidecarText(record), files);
  } else {
    if (haveSidecar) throw new FailError(`${sidecar} exists without its archive; move it aside and rerun`);
    const made = await newExport(p, io, key, e.id);
    if (made === undefined) return { election_id: e.id, state: e.state, status: 'not_exportable' };
    record = made;
    const bytes = await request(p, io, 'GET', `/api/v1/elections/${e.id}/exports/${record.export_id}/download`, undefined, key, record.byte_length);
    checkArtifact(bytes, record, e.id);
    save(dir, archive, bytes, files);
    save(dir, sidecar, sidecarText(record), files);
  }
  return { election_id: e.id, state: e.state, status: 'exported', tree_size: record.tree_size, root_hash: record.root_hash };
}

const sidecarText = (r: ExportRecord): string => JSON.stringify({ export_id: r.export_id, kind: r.kind, tree_size: r.tree_size,
  root_hash: r.root_hash, sha256: r.sha256, byte_length: r.byte_length }) + '\n';

export async function cmdOnlineOrgExport(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { ...AUTH, org: 'value', out: 'value' });
  const org = needFlag(p, 'org'), dir = needFlag(p, 'out');
  if (!ID.test(org)) throw new UsageError('--org must be a 26-character lowercase base32 identifier');
  if (existsSync(join(dir, 'manifest.json'))) return checkFinished(dir, org, io);
  try { mkdirSync(join(dir, 'elections'), { recursive: true, mode: 0o700 }); }
  catch { throw new InputError('cannot create the --out directory'); }
  return withManagementKey(p, io, async (key) => {
    try {
      const files: FileEntry[] = [];
      const meta = await organization(p, io, key, org);
      if (existsSync(join(dir, 'org.json'))) {
        const saved = decode(keep(dir, 'org.json', MAX_JSON, files));
        if (saved['org_id'] !== org) throw new InputError('--out holds another organization; use a new directory');
      } else save(dir, 'org.json', meta, files);
      const rows: ElectionRow[] = [];
      for (const e of await elections(p, io, key, org)) rows.push(await election(p, io, key, dir, e, files));
      const complete = rows.every((r) => r.status === 'exported');
      save(dir, 'manifest.json', JSON.stringify({ format: ORG_EXPORT_FORMAT, org_id: org, complete, elections: rows, files: [...files] }, null, 2) + '\n', []);
      printJson(io, { directory: dir, complete, exported: rows.filter((r) => r.status === 'exported').length,
        not_exportable: rows.filter((r) => r.status === 'not_exportable').map((r) => r.election_id), verified: false, acknowledged: false });
      return complete ? EXIT.ok : EXIT.incomplete;
    } finally { wipe(key.seed); }
  });
}
