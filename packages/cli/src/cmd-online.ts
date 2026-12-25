// Thin HTTP adapters: the server remains authoritative for validation, authorization and lifecycle transitions.
import { closeSync, constants, existsSync, fstatSync, openSync, readSync } from 'node:fs';
import { authorKeyId, b64u, unb64u, signRequest } from '@quietvote/board';
import { ed25519Sign, hexToBytes, parseQvJson, sha256, wipe } from '@quietvote/crypto';
import { logOrigin, registrationMessage, rollRoot, validateExtraAuthorKeys } from '@quietvote/protocol';
import { FailError, InputError, UsageError, needFlag, needPositional, parseArgs, type FlagSpec, type Parsed } from './args.ts';
import { PASSPHRASE_FLAGS, isHex, pinnedHash, printJson, readPrivateFile } from './common.ts';
import { reservePrivateOutput, writePrivateFileSync, type PrivateOutput } from './private-files.ts';
import { loadVoterKey } from './cmd-keygen.ts';
import { EXIT, type Io } from './io.ts';
import { checkSubmissionReceipt, MAX_RETURNED_RECEIPT_BYTES, receiptLogKey, submissionBinding, type SubmissionReceiptReport } from './receipt-check.ts';
import { checkReceiptConsistency, checkReceiptProof, receiptProofInput } from './receipt-proof.ts';
import { verifyElectionDownload } from './export-verification.ts';

const BASE = { server: 'value', json: 'bool', 'timeout-ms': 'value' } as const;
export const AUTH = { key: 'value', audience: 'value', ...PASSPHRASE_FLAGS } as const;
const MAX_RESPONSE = 64 * 1024 * 1024;
const MAX_PINNED_ROLL_REQUEST = 1_153_434;

export function args(argv: string[], spec: FlagSpec): Parsed {
  const p = parseArgs(argv, { ...BASE, ...spec });
  needPositional(p, 0, 'online command (options only)');
  return p;
}
function serverUrl(p: Parsed): URL {
  let u: URL;
  try { u = new URL(needFlag(p, 'server')); } catch { throw new UsageError('--server must be an absolute HTTP(S) origin'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) || u.username || u.password || u.search || u.hash || u.pathname !== '/') {
    throw new UsageError('--server must be an HTTPS origin, or HTTP on loopback, without credentials, path, query or fragment');
  }
  return u;
}
export function electionPath(p: Parsed): string {
  const id = needFlag(p, 'id');
  if (!isHex(id, 16)) throw new UsageError('--id must be 32 lower-case hex digits');
  return `/api/v1/elections/${id}`;
}

function readLimited(path: string, limit: number, regular = false): Uint8Array {
  let fd: number | undefined;
  try {
    fd = openSync(path, regular ? constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0) : 'r');
    if (regular) {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > limit) throw new InputError('input must be a bounded regular file');
    }
    const bytes = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < bytes.length) {
      const n = readSync(fd, bytes, size, bytes.length - size, null);
      if (n === 0) return bytes.subarray(0, size);
      size += n;
    }
    throw new InputError('input file exceeds the command size limit');
  } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError('cannot read input file');
  } finally { if (fd !== undefined) closeSync(fd); }
}
function inputJson(path: string, limit: number, regular = false): unknown {
  const bytes = readLimited(path, limit, regular);
  try { return parseQvJson(bytes); } catch { throw new InputError('input is not valid QV-JSON'); }
}

/** Membership input is exact: normalization or sorting would change the signed management request. */
function inputPinnedRoll(path: string): string[] {
  let value: unknown;
  try { value = parseQvJson(readLimited(path, MAX_PINNED_ROLL_REQUEST, true)); }
  catch (e) { if (e instanceof InputError) throw e; throw new InputError('pinned roll must be a JSON array of public keys'); }
  if (!Array.isArray(value) || value.length < 1 || value.length > 100_000 ||
      !value.every((key) => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)) || !rollRoot(value).ok) {
    throw new InputError('pinned roll must contain distinct, strictly ascending canonical Ed25519 public keys');
  }
  return value as string[];
}

function pinnedRollBody<T>(body: T): T {
  if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_PINNED_ROLL_REQUEST) throw new InputError('pinned roll request exceeds the 1,153,434-byte limit');
  return body;
}

export type ManagementKey = Awaited<ReturnType<typeof loadVoterKey>>;

/** One unlock per multi-request command, including stdin passphrases. Never retained between commands. */
export async function withManagementKey(p: Parsed, io: Io, work: (key: ManagementKey) => Promise<number>): Promise<number> {
  serverUrl(p);
  const key = await loadVoterKey(needFlag(p, 'key'), p, io);
  try { return await work(key); } finally { wipe(key.seed); }
}

function timeoutMs(p: Parsed): number {
  const timeout = p.get('timeout-ms') ?? '20000';
  if (!/^\d+$/.test(timeout) || !Number.isSafeInteger(Number(timeout)) || Number(timeout) < 1 || Number(timeout) > 120000) throw new UsageError('--timeout-ms must be an integer from 1 to 120000');
  return Number(timeout);
}

/** Validate transport options before preparing a multi-request mutation. */
export function validateOnlineRequest(p: Parsed): void { serverUrl(p); timeoutMs(p); }

export interface HttpReply { status: number; bytes: Uint8Array }
export class RequestError extends FailError {
  readonly outcome: 'rejected' | 'unknown';
  readonly status: number | null;
  readonly serverCode: string | null;
  constructor(message: string, outcome: 'rejected' | 'unknown', status: number | null = null, serverCode: string | null = null) {
    super(message);
    this.outcome = outcome;
    this.status = status;
    this.serverCode = serverCode;
  }
}

async function requestBytes(p: Parsed, io: Io, method: string, path: string, bytes: Uint8Array, signed: boolean | ManagementKey, responseLimit: number, beforeSend?: () => void | Promise<void>): Promise<HttpReply> {
  const base = serverUrl(p), timeout = timeoutMs(p);
  // One connection per request. Key unlocking and private-file work can block this process for longer than a server keeps
  // an idle connection; a request that then reuses it fails, and for a mutation the outcome would be unknown.
  const headers: Record<string, string> = { accept: 'application/json', connection: 'close' };
  if (bytes.length) headers['content-type'] = 'application/json';
  if (p.has('read-key-file')) {
    const key = new TextDecoder().decode(await readPrivateFile(needFlag(p, 'read-key-file'), 128)).trim();
    if (!/^[A-Za-z0-9_-]{22}$/.test(key)) throw new InputError('read-key file must contain one base64url read key');
    headers['qv-read-key'] = key;
  }
  if (p.has('idempotency-key')) {
    const key = needFlag(p, 'idempotency-key');
    if (!/^[\x21-\x7e]{8,128}$/.test(key)) throw new UsageError('--idempotency-key must be 8..128 printable non-space characters');
    headers['idempotency-key'] = key;
  }
  if (signed) {
    const audience = needFlag(p, 'audience');
    if (!/^qv:[^\s@]+@https?:\/\/[^\s]+$/.test(audience)) throw new UsageError('--audience must be the configured qv:INSTANCE_ID@PUBLIC_URL');
    const key = signed === true ? await loadVoterKey(needFlag(p, 'key'), p, io) : signed;
    try {
      // Reuse the same pure signed-request framing as the server.
      headers['authorization'] = signRequest(key.seed, key.publicKey, method, path, audience, bytes, Math.floor(Date.now() / 1000), io.rng.bytes(16));
    } finally { if (signed === true) wipe(key.seed); }
  }
  // A mutation's local reservation can change while credentials are unlocked.
  // Run the caller's check after every await above and before sending any bytes.
  await beforeSend?.();
  try {
    const response = await fetch(new URL(path, base), {
      method, headers, redirect: 'error', signal: AbortSignal.timeout(timeout),
      ...(bytes.length ? { body: Buffer.from(bytes) } : {}),
    });
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (response.body) {
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > responseLimit) { await reader.cancel(); throw new RequestError(method === 'GET' ? (responseLimit === MAX_RESPONSE ? 'server response exceeds the 64 MiB limit' : 'server response exceeds the configured limit') : 'server response exceeds the limit; submission may have been accepted; inspect server state', 'unknown', response.status); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
    }
    const result = Buffer.concat(chunks);
    if (!response.ok) {
      let code = 'HTTP_ERROR';
      try {
        const j = JSON.parse(result.toString('utf8')) as { code?: unknown };
        if (typeof j.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(j.code)) code = j.code;
      } catch { /* no server-supplied text or secrets are echoed */ }
      throw new RequestError(method !== 'GET' && response.status >= 500
        ? `submission outcome unknown: HTTP ${response.status} ${code}; inspect server state before retrying`
        : `server rejected request: HTTP ${response.status} ${code}`, response.status >= 500 ? 'unknown' : 'rejected', response.status, code);
    }
    return { status: response.status, bytes: result };
  } catch (e) {
    if (e instanceof FailError) throw e;
    // A network failure after sending is ambiguous: never automatically retry a mutation.
    throw new RequestError(method === 'GET' ? 'server request failed or timed out' : 'submission outcome unknown after a network failure; inspect server state before retrying', 'unknown');
  }
}

export async function request(p: Parsed, io: Io, method: string, path: string, body?: unknown, signed: boolean | ManagementKey = false, responseLimit = MAX_RESPONSE, beforeSend?: () => void | Promise<void>): Promise<Uint8Array> {
  const bytes = body === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(body));
  return (await requestBytes(p, io, method, path, bytes, signed, responseLimit, beforeSend)).bytes;
}

/** Relay an already validated signed JSON body without changing any byte. */
export async function requestRawJson(p: Parsed, io: Io, path: string, bytes: Uint8Array, responseLimit: number): Promise<HttpReply> {
  return requestBytes(p, io, 'POST', path, bytes, false, responseLimit);
}
export async function jsonRequest(p: Parsed, io: Io, method: string, path: string, body?: unknown, signed = false): Promise<number> {
  const bytes = await request(p, io, method, path, body, signed);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
  } catch {
    throw new FailError(method === 'GET' ? 'server returned malformed JSON' : 'server returned HTTP success but malformed JSON; submission may have been accepted; inspect server state');
  }
  // These are server responses, never independent election-verification verdicts.
  printJson(io, value);
  return EXIT.ok;
}

export async function cmdOnlineInstance(argv: string[], io: Io): Promise<number> {
  return jsonRequest(args(argv, {}), io, 'GET', '/api/v1/instance');
}
export async function cmdOnlineAdminStatus(argv: string[], io: Io): Promise<number> {
  return jsonRequest(args(argv, AUTH), io, 'GET', '/api/v1/admin/status', undefined, true);
}
export async function cmdOnlineElectionInspect(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { id: 'value', 'read-key-file': 'value' });
  return jsonRequest(p, io, 'GET', electionPath(p));
}
export async function cmdOnlineEnroll(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { id: 'value', key: 'value', 'invite-file': 'value', 'read-key-file': 'value', ...PASSPHRASE_FLAGS });
  const path = electionPath(p), id = needFlag(p, 'id');
  // Refuse missing/unknown/legacy schemes before loading the invite or private key.
  let election: Record<string, unknown>;
  try { election = parseQvJson(await request(p, io, 'GET', path)) as Record<string, unknown>; }
  catch (e) { if (e instanceof FailError) throw e; throw new FailError('invalid election metadata'); }
  if (!election || election['election_id'] !== id || election['origin'] !== logOrigin({ election_id: id }) || election['registration_scheme'] !== 'hashed-pop-v1') {
    throw new FailError('election does not support hashed-pop-v1 enrollment; inspect registration migration status');
  }
  const inviteFile = needFlag(p, 'invite-file');
  let code: string;
  try { code = new TextDecoder('utf-8', { fatal: true }).decode(await readPrivateFile(inviteFile, 128)).trim(); }
  catch (e) { if (e instanceof InputError) throw e; throw new InputError('invite file must be UTF-8 text'); }
  const token = unb64u(code);
  if (!token || token.length !== 16 || b64u(token) !== code) throw new InputError('invite file must contain one canonical 16-byte base64url token');
  const hash = sha256(token);
  try {
    const key = await loadVoterKey(needFlag(p, 'key'), p, io);
    try {
      const body = { invite_code: b64u(hash), pk: b64u(key.publicKey), alg: 'ed25519',
        pop: b64u(ed25519Sign(key.seed, registrationMessage(id, hash, key.publicKey))) };
      const response = await request(p, io, 'POST', `${path}/registrations`, body);
      let result: Record<string, unknown>;
      try { result = parseQvJson(response) as Record<string, unknown>; }
      catch { throw new FailError('enrollment response is invalid; outcome unknown; inspect server state'); }
      if (!result || result['voter_kid'] !== b64u(authorKeyId('ed25519', key.publicKey)) || (result['status'] !== 'approved' && result['status'] !== 'pending')) {
        throw new FailError('enrollment response does not identify this voter; outcome unknown; inspect server state');
      }
      printJson(io, { voter_kid: result['voter_kid'], status: result['status'] });
      return EXIT.ok;
    } finally { wipe(key.seed); }
  } finally { wipe(token); wipe(hash); }
}
export async function cmdOnlineRegistrationPreview(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { id: 'value', ...AUTH });
  return jsonRequest(p, io, 'GET', `${electionPath(p)}/registration-migration`, undefined, true);
}

/** One explicit count-only issuance. A reserved private file is the only destination
 * for bearer codes. Keep any received successful bytes even when their schema is
 * invalid; a redacted replay cannot recover those credentials after a response loss. */
export async function cmdOnlineInvitesCreate(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { ...AUTH, id: 'value', count: 'value', out: 'value', 'idempotency-key': 'value', 'read-key-file': 'value' });
  const path = electionPath(p), id = needFlag(p, 'id'), out = needFlag(p, 'out');
  const countText = needFlag(p, 'count'), idem = needFlag(p, 'idempotency-key');
  if (!/^[1-9][0-9]{0,3}$/.test(countText) || Number(countText) > 1000) throw new UsageError('--count must be an integer from 1 to 1000');
  if (!/^[\x21-\x7e]{8,128}$/.test(idem)) throw new UsageError('--idempotency-key must be 8..128 printable non-space characters');
  if (existsSync(out)) throw new InputError('invitation output exists; existing files are never overwritten');
  const count = Number(countText);
  let election: Record<string, unknown>;
  try { election = parseQvJson(await request(p, io, 'GET', path, undefined, false, 262144)) as Record<string, unknown>; }
  catch (e) { if (e instanceof FailError) throw e; throw new FailError('invalid election metadata'); }
  if (!election || election['election_id'] !== id || election['origin'] !== logOrigin({ election_id: id }) || election['registration_scheme'] !== 'hashed-pop-v1') {
    throw new FailError('election does not support hashed-pop-v1 invitation issuance; inspect registration migration status');
  }
  let output: PrivateOutput;
  try { output = await reservePrivateOutput(out, 262144); }
  catch { throw new InputError('cannot reserve invitation output; no invitations were requested'); }
  try {
    try { await output.save(new TextEncoder().encode(JSON.stringify({ format: 'qv-invite-issuance/pending', election_id: id, idempotency_key: idem, count }) + '\n')); }
    catch { throw new InputError('cannot initialize invitation output; no invitations were requested'); }
    let response: Uint8Array;
    try { response = await request(p, io, 'POST', `${path}/invites`, { count }, true, 262144, async () => {
      if (!await output.bound()) throw new InputError('reserved invitation output changed; no invitations were requested');
    }); }
    catch (e) {
      // Server error bodies are untrusted and could echo a newly issued bearer
      // even in an error-code field. Never copy those fields to terminal output.
      if (e instanceof FailError) throw new FailError('invitation issuance was not confirmed; keep the reserved output and inspect server state before any retry');
      throw e;
    }
    try { await output.save(response); }
    catch { wipe(response); throw new FailError('invitation issuance may have succeeded but its response could not be fully saved; inspect the reserved private file and server state; do not blindly retry'); }
    if (!await output.bound()) {
      wipe(response);
      throw new FailError('invitation output binding lost after issuance; do not trust the requested pathname or blindly retry; inspect the original private file and server state');
    }
    let ids: string[];
    try {
      const result = parseQvJson(response) as { invites?: unknown };
      if (result === null || typeof result !== 'object' || Array.isArray(result) || Object.keys(result).join(',') !== 'invites' || !Array.isArray(result.invites) || result.invites.length !== count) throw new Error('shape');
      const codes = new Set<string>(); ids = [];
      for (const row of result.invites) {
        if (row === null || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).sort().join(',') !== 'code,invite_id') throw new Error('row');
        const invite = row as { invite_id: unknown; code: unknown };
        if (typeof invite.invite_id !== 'string' || !/^[a-z2-7]{26}$/.test(invite.invite_id) || ids.includes(invite.invite_id) || typeof invite.code !== 'string') throw new Error('identity');
        const token = unb64u(invite.code);
        const valid = token !== undefined && token.length === 16 && b64u(token) === invite.code && !codes.has(invite.code);
        if (token) wipe(token);
        if (!valid) throw new Error('token');
        ids.push(invite.invite_id); codes.add(invite.code);
      }
    } catch {
      throw new FailError('invitation issuance returned an invalid or redacted response; its bytes are saved only in the private output file; inspect server state before retrying');
    } finally { wipe(response); }
    if (!await output.bound()) throw new FailError('invitation output binding lost after issuance; inspect server state and do not blindly retry');
    printJson(io, { file: out, election_id: id, count, invite_ids: ids });
    return EXIT.ok;
  } finally { await output.close(); }
}
export async function cmdOnlineElectionCreate(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { ...AUTH, org: 'value', title: 'value', access: 'value', 'idempotency-key': 'value', 'pinned-roll': 'value' });
  needFlag(p, 'idempotency-key');
  const org = needFlag(p, 'org');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(org)) throw new UsageError('--org contains invalid characters');
  const title = needFlag(p, 'title');
  if (title.length > 200) throw new UsageError('--title must contain at most 200 characters');
  const access = needFlag(p, 'access');
  if (access !== 'public' && access !== 'link') throw new UsageError('--access must be public or link');
  const body = pinnedRollBody({ title, access, ...(p.has('pinned-roll') ? { pinned_roll: inputPinnedRoll(needFlag(p, 'pinned-roll')) } : {}) });
  return jsonRequest(p, io, 'POST', `/api/v1/orgs/${org}/elections`, body, true);
}
export async function cmdOnlineElectionPinnedRoll(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { ...AUTH, id: 'value', 'pinned-roll': 'value', 'idempotency-key': 'value' });
  const path = `${electionPath(p)}/pinned-roll`;
  needFlag(p, 'idempotency-key');
  const body = pinnedRollBody({ pinned_roll: inputPinnedRoll(needFlag(p, 'pinned-roll')) });
  return jsonRequest(p, io, 'PUT', path, body, true);
}
export async function cmdOnlineElectionDraft(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { ...AUTH, id: 'value', file: 'value' });
  const path = electionPath(p);
  const draft = inputJson(needFlag(p, 'file'), 262144);
  if (draft === null || typeof draft !== 'object' || Array.isArray(draft)) throw new InputError('draft must be a JSON object');
  return jsonRequest(p, io, 'PUT', `${path}/draft`, draft, true);
}
export async function cmdOnlineElectionSubmit(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { id: 'value', file: 'value', 'log-key': 'value' });
  const path = electionPath(p);
  const logKey = p.has('log-key') ? receiptLogKey(needFlag(p, 'log-key')) : undefined;
  // Wire packet already carries its protocol/board signatures; the server performs full admission checks.
  const packet = inputJson(needFlag(p, 'file'), 1153434, logKey !== undefined);
  if (packet === null || typeof packet !== 'object' || Array.isArray(packet)) throw new InputError('entry packet must be an object');
  const v = packet as Record<string, unknown>;
  if (Object.keys(v).length !== 2 || typeof v['header'] !== 'string' || typeof v['body'] !== 'string' ||
      !/^[A-Za-z0-9_-]{1,2800}$/.test(v['header']) || !/^[A-Za-z0-9_-]{0,1400000}$/.test(v['body'])) throw new InputError('entry packet must contain only base64url header and body');
  if (logKey === undefined) return jsonRequest(p, io, 'POST', `${path}/log/entries`, packet);
  const expected = submissionBinding({ header: v['header'], body: v['body'] }, needFlag(p, 'id'), logKey);
  const response = await request(p, io, 'POST', `${path}/log/entries`, packet, false, MAX_RETURNED_RECEIPT_BYTES);
  let checked: SubmissionReceiptReport;
  // Transport JSON permits additive fields outside the protocol artifact's QV-JSON profile.
  try {
    const receipt = checkSubmissionReceipt(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response)), expected);
    if (!receipt.ok) throw new Error('receipt verification refused');
    checked = receipt.value;
  }
  catch { throw new FailError('returned receipt did not verify; submission may have been accepted; retain the exact packet and inspect server state before retrying'); }
  printJson(io, checked);
  return checked.verification.inclusion === 'VERIFIED' ? EXIT.ok : EXIT.incomplete;
}
export async function cmdOnlineReceiptCheck(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { id: 'value', file: 'value', 'log-key': 'value', 'leaf-hash': 'value', 'tree-size': 'value', 'read-key-file': 'value' });
  const path = electionPath(p), logKey = receiptLogKey(needFlag(p, 'log-key'));
  const leaf = needFlag(p, 'leaf-hash'), size = needFlag(p, 'tree-size');
  if (!isHex(leaf, 32)) throw new UsageError('--leaf-hash must be 64 lower-case hex digits');
  if (!/^[1-9][0-9]*$/.test(size) || !Number.isSafeInteger(Number(size)) || Number(size) > 2 ** 40) {
    throw new UsageError('--tree-size must be an integer from 1 to 1099511627776');
  }
  const saved = receiptProofInput(inputJson(needFlag(p, 'file'), MAX_RETURNED_RECEIPT_BYTES, true),
    { origin: logOrigin({ election_id: needFlag(p, 'id') }), leafHash: hexToBytes(leaf), logKey }, Number(size));
  if (!saved.ok) throw new InputError('saved receipt or requested snapshot does not match the independent anchors and bounds');
  const getProof = async (query: string): Promise<unknown> => {
    const bytes = await request(p, io, 'GET', `${path}/log/proof/${query}`, undefined, false, MAX_RETURNED_RECEIPT_BYTES);
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw new FailError('server returned malformed proof JSON; saved receipt is unchanged'); }
  };
  const checked = checkReceiptProof(await getProof(`inclusion?seq=${saved.value.receipt.seq}&tree_size=${size}`), saved.value);
  if (!checked.ok) throw new FailError('requested receipt proof did not verify; saved receipt is unchanged');
  let report = checked.value.report;
  const { previous, checkpoint } = checked.value;
  if (previous && checkpoint && checkpoint.size > previous.size) {
    const consistency = checkReceiptConsistency(await getProof(`consistency?old=${previous.size}&new=${checkpoint.size}`), checked.value);
    if (!consistency.ok) throw new FailError('consistency with the supplied receipt did not verify; saved receipt is unchanged');
    report = consistency.value;
  }
  printJson(io, report);
  if (report.status === 'promise_broken') return EXIT.fail;
  return report.verification.inclusion === 'VERIFIED' ? EXIT.ok : EXIT.incomplete;
}
export async function cmdOnlineElectionExport(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { id: 'value', out: 'value', format: 'value', 'read-key-file': 'value',
    verify: 'bool', 'manifest-hash': 'value', 'extra-author-key': 'multi' });
  const path = electionPath(p);
  const out = needFlag(p, 'out');
  if (existsSync(out)) throw new InputError('export file exists; existing files are never overwritten');
  const format = p.get('format') ?? 'qvb';
  if (format !== 'qvb' && format !== 'json') throw new UsageError('--format must be qvb or json');
  const verify = p.has('verify'), pin = pinnedHash(p);
  if (verify && pin === undefined) throw new UsageError('--verify requires an independently obtained --manifest-hash');
  if (!verify && (pin !== undefined || p.has('extra-author-key'))) throw new UsageError('--manifest-hash and --extra-author-key require --verify');
  if (format !== 'json' && p.has('extra-author-key')) throw new UsageError('--extra-author-key is supported only with --format json --verify');
  let extraAuthorKeys: string[];
  try { extraAuthorKeys = validateExtraAuthorKeys(p.all('extra-author-key')); }
  catch (e) { throw new UsageError(e instanceof Error ? e.message : 'invalid public signing key'); }
  const bytes = await request(p, io, 'GET', `${path}/export.${format}${verify && format === 'json' ? '?board=1' : ''}`);
  try { writePrivateFileSync(out, bytes); }
  catch { throw new InputError('cannot create export file; existing files are never overwritten'); }
  if (!verify) {
    printJson(io, { file: out, bytes: bytes.length, format, verified: false });
    return EXIT.ok;
  }
  const verification = await verifyElectionDownload(bytes, { format, pin: pin!, electionId: needFlag(p, 'id'), extraAuthorKeys });
  printJson(io, { file: out, bytes: bytes.length, format, verified: verification.verdict === 'PASS', verification });
  return verification.verdict === 'PASS' ? EXIT.ok : verification.verdict === 'FAIL' ? EXIT.fail : EXIT.incomplete;
}

/** Fetch the server's existing public tally proposal for offline coordinator signing. */
export async function cmdOnlineElectionTallyDraft(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { id: 'value', decrypters: 'value', out: 'value', 'read-key-file': 'value' });
  const path = electionPath(p), out = needFlag(p, 'out');
  const decrypters = needFlag(p, 'decrypters');
  const ids = decrypters.split(',').map(Number);
  if (!/^[1-9]\d?(,[1-9]\d?)*$/.test(decrypters) || ids.some((v) => v > 32) || new Set(ids).size !== ids.length) throw new UsageError('--decrypters must be distinct comma-separated trustee indices from 1 to 32');
  if (existsSync(out)) throw new InputError('draft file exists; existing files are never overwritten');
  const bytes = await request(p, io, 'GET', `${path}/tally/draft?decrypters=${decrypters}`);
  let body: unknown;
  try {
    const value = parseQvJson(bytes) as { body?: { type?: unknown } };
    if (value?.body?.type !== 'tally') throw new Error('missing tally body');
    body = value.body;
  } catch { throw new FailError('server returned a malformed tally draft'); }
  try { writePrivateFileSync(out, JSON.stringify(body) + '\n'); }
  catch { throw new InputError('cannot create draft file; existing files are never overwritten'); }
  printJson(io, { file: out, verified: false });
  return EXIT.ok;
}
