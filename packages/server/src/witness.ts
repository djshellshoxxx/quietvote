// QV-18-REQ-024: a self-hosted witness (`qv witness serve`, run by `qv-server witness serve`), the tlog-witness
// add-checkpoint endpoint of QV-18 §9.2 and the monitoring endpoint of §9.5 step 2. Its one duty (§9.1): never cosign a checkpoint inconsistent with one it has
// cosigned. It checks the log signature and the consistency proof, never election content. No auto-enrolment.
// The new size and root are on disk, flushed, before a cosignature leaves the process. Restoring an OLD copy of the
// state directory cannot be detected here: keep it out of roll-back backups. POSIX only.
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { b64, bytesEqual, cosignLine, emptyRoot, parseCheckpoint, unb64, verifyConsistency, verifyLogSignature } from '@quietvote/board';
import { ed25519Keypair, hexToBytes, sha256, utf8 } from '@quietvote/crypto';
import { lockDataDirectory } from './data-lock.ts';

const STATE_FILE = 'witness-state.json';
const STATE_FORMAT = 'qv-witness-state/v1';
const MAX_BODY = 16 * 1024;
const MAX_PROOF_LINES = 63;
const HEX32 = /^[0-9a-f]{64}$/;
const NAME = /^[^\s+]{1,128}$/;

/** `note` is what this witness last answered for: checkpoint, verified log line, own cosignature. '' before the first. */
interface Head { size: number; root: string; time: number; note: string }
export interface WitnessReply { status: 200 | 400 | 403 | 404 | 409 | 413 | 422 | 500; body: string; type: string }
export interface WitnessOptions {
  configPath: string;
  keyPath: string;
  stateDir: string;
  /** Typed override: these origins have no saved head and start from size 0. */
  startAtZero?: readonly string[];
  /** Typed override: set a damaged state file aside (each origin then also needs startAtZero). */
  discardDamaged?: boolean;
  now?: () => number;
}
export interface Witness {
  name: string;
  publicKey: Uint8Array;
  addCheckpoint(body: Uint8Array): WitnessReply;
  /** `originHash`: lower-case hex SHA-256 of the origin. */
  checkpoint(originHash: string): WitnessReply;
  close(): void;
}

export class WitnessRefusal extends Error {}
const refuse = (why: string): never => { throw new WitnessRefusal(why); };

function readOperatorFile(path: string, secret: boolean, max: number): string {
  let fd: number | undefined;
  try {
    if (!lstatSync(path).isFile()) refuse('not a regular file');
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > max) refuse('not a bounded regular file');
    // The CLI's private-file rule for the key; the configuration must at least not be writable by others.
    if (secret && (st.nlink !== 1 || (st.mode & 0o077) !== 0 || st.uid !== process.geteuid!())) refuse('must be owner-only, without links');
    if (!secret && (st.mode & 0o022) !== 0) refuse('must not be writable by group or others');
    return readFileSync(fd, 'utf8');
  } catch (e) {
    throw new WitnessRefusal(`cannot use ${path}: ${e instanceof WitnessRefusal ? e.message : (e as NodeJS.ErrnoException).code ?? 'unreadable'}`);
  } finally { if (fd !== undefined) closeSync(fd); }
}

function jsonObject(text: string, keys: readonly string[], what: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(text); } catch { refuse(`${what} is not JSON`); }
  if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.keys(value).sort().join() !== [...keys].sort().join()) refuse(`${what} has missing or unknown fields`);
  return value as Record<string, unknown>;
}

function loadConfig(path: string): { name: string; origins: Map<string, Uint8Array> } {
  const c = jsonObject(readOperatorFile(path, false, 256 * 1024), ['name', 'origins'], 'witness configuration');
  if (typeof c['name'] !== 'string' || !NAME.test(c['name'])) refuse('witness name must have no spaces or "+"');
  if (!Array.isArray(c['origins']) || c['origins'].length === 0) refuse('configuration enrolls no origin');
  const origins = new Map<string, Uint8Array>();
  for (const entry of c['origins'] as unknown[]) {
    const { origin, log_key: key } = jsonObject(JSON.stringify(entry), ['origin', 'log_key'], 'origin entry');
    if (typeof origin !== 'string' || origin === '' || origin.includes('\n') || typeof key !== 'string' || !HEX32.test(key)) refuse('origin entry needs an origin and a 64-hex log_key');
    if (origins.has(origin as string)) refuse('an origin is configured twice');
    origins.set(origin as string, hexToBytes(key as string, 32));
  }
  return { name: c['name'] as string, origins };
}

function loadKey(path: string): { secretKey: Uint8Array; publicKey: Uint8Array } {
  const k = jsonObject(readOperatorFile(path, true, 4096), ['format', 'public_key', 'seed'], 'witness key (an unprotected `qv keygen --no-passphrase` key file)');
  if (k['format'] !== 'qv-voter-key/v1' || typeof k['seed'] !== 'string' || !HEX32.test(k['seed'])) refuse('unsupported witness key file');
  const pair = ed25519Keypair(hexToBytes(k['seed'] as string, 32));
  if (Buffer.from(pair.publicKey).toString('hex') !== k['public_key']) refuse('witness key file is inconsistent');
  return { secretKey: pair.secretKey, publicKey: pair.publicKey };
}

const checksum = (origins: Record<string, Head>): string => Buffer.from(sha256(utf8(JSON.stringify(origins)))).toString('hex');

/** undefined: the file is there but cannot be trusted. */
function parseState(text: string): Record<string, Head> | undefined {
  try {
    const s = JSON.parse(text) as { format?: unknown; origins?: Record<string, Head>; checksum?: unknown };
    if (s.format !== STATE_FORMAT || typeof s.origins !== 'object' || s.origins === null || s.checksum !== checksum(s.origins)) return undefined;
    for (const [origin, h] of Object.entries(s.origins)) {
      if (!Number.isSafeInteger(h.size) || h.size < 0 || !Number.isSafeInteger(h.time) || unb64(h.root)?.length !== 32 || typeof h.note !== 'string') return undefined;
      // Never cosigned: nothing to show. Cosigned: the note must say what the head says; it is not rebuilt or guessed.
      if (h.time === 0) { if (h.size !== 0 || h.note !== '') return undefined; continue; }
      const cp = parseCheckpoint(h.note);
      if (!cp.ok || cp.value.origin !== origin || cp.value.size !== h.size || b64(cp.value.root) !== h.root) return undefined;
    }
    return s.origins;
  } catch { return undefined; }
}

/** Temporary file, flush, rename, flush the directory: any failure throws. */
function writeState(dir: string, origins: Record<string, Head>): void {
  const path = join(dir, STATE_FILE);
  const temp = `${path}.new`;
  if (existsSync(temp)) unlinkSync(temp); // a leftover of an interrupted write; the lock keeps other writers out
  const fd = openSync(temp, 'wx', 0o600);
  try {
    const bytes = Buffer.from(JSON.stringify({ format: STATE_FORMAT, origins, checksum: checksum(origins) }) + '\n');
    for (let at = 0; at < bytes.length;) at += writeSync(fd, bytes, at, bytes.length - at);
    fsyncSync(fd);
  } finally { closeSync(fd); }
  renameSync(temp, path);
  const directory = openSync(dir, 'r');
  try { fsyncSync(directory); } finally { closeSync(directory); }
}

const plain = (status: WitnessReply['status'], body: string): WitnessReply => ({ status, body, type: 'text/plain; charset=utf-8' });

export function openWitness(o: WitnessOptions): Witness {
  if (process.platform === 'win32') refuse('the witness is POSIX only: its owner-only file checks are not available on Windows');
  const { name, origins } = loadConfig(o.configPath);
  const key = loadKey(o.keyPath);
  const lock = lockDataDirectory(o.stateDir);
  let heads: Record<string, Head>;
  try {
    const path = join(lock.dataDir, STATE_FILE);
    let saved: Record<string, Head> | undefined = {};
    if (existsSync(path)) {
      saved = lstatSync(path).isFile() ? parseState(readFileSync(path, 'utf8')) : undefined;
      if (saved === undefined) {
        if (!o.discardDamaged) refuse(`${path} is damaged; restore it, or type --discard-damaged-state with --start-at-zero for every origin`);
        renameSync(path, `${path}.damaged-${Date.now()}`);
        saved = {};
      }
    }
    heads = saved!;
    const start = new Set(o.startAtZero ?? []);
    for (const origin of start) {
      if (!origins.has(origin)) refuse(`--start-at-zero names an origin that is not configured: ${origin}`);
      if (heads[origin]) refuse(`--start-at-zero refused, a head is already saved for ${origin}; remove the flag`);
    }
    for (const origin of origins.keys()) {
      if (heads[origin]) continue;
      // Without a saved head this could be a lost file for a log already cosigned, so only a typed origin starts it.
      if (!start.has(origin)) refuse(`no saved head for ${origin}. If this witness has never cosigned it, type: --start-at-zero ${origin}`);
      heads = { ...heads, [origin]: { size: 0, root: b64(emptyRoot()), time: 0, note: '' } };
    }
    if (start.size > 0) writeState(lock.dataDir, heads);
  } catch (e) { lock.release(); throw e; }

  let failed = false;
  // Synchronous from reading the saved head to flushing the new one: two requests can never both extend the same head.
  const addCheckpoint = (body: Uint8Array): WitnessReply => {
    if (failed) return plain(500, 'the state could not be saved; restart the witness\n');
    if (body.length > MAX_BODY) return plain(413, 'request too large\n');
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(body); } catch { return plain(400, 'not UTF-8\n'); }
    const cut = text.indexOf('\n\n');
    const [first = '', ...lines] = cut < 0 ? [] : text.slice(0, cut).split('\n');
    const match = /^old (0|[1-9][0-9]{0,15})$/.exec(first);
    const proof = lines.map((l) => unb64(l));
    const parsed = parseCheckpoint(text.slice(cut + 2));
    if (cut < 0 || !match || proof.length > MAX_PROOF_LINES || !proof.every((p) => p?.length === 32) || !parsed.ok) return plain(400, 'malformed request\n');
    const cp = parsed.value;
    const logKey = origins.get(cp.origin);
    if (!logKey) return plain(404, 'unknown origin\n');
    if (!verifyLogSignature(cp, logKey)) return plain(403, 'no signature from the enrolled log key\n');
    const old = Number(match[1]);
    const head = heads[cp.origin]!;
    if (old > cp.size) return plain(400, 'old size is larger than the checkpoint\n');
    if (old !== head.size) return { status: 409, body: `${head.size}\n`, type: 'text/x.tlog.size' };
    const oldRoot = unb64(head.root)!;
    const consistent = old === cp.size
      ? proof.length === 0 && bytesEqual(oldRoot, cp.root)
      : verifyConsistency(old, cp.size, oldRoot, cp.root, proof as Uint8Array[]);
    if (!consistent) return plain(422, 'the checkpoint is not consistent with the last cosigned one\n');
    const time = Math.max(Math.floor((o.now ?? Date.now)() / 1000), head.time);
    const line = cosignLine(name, key.secretKey, key.publicKey, cp.text, time);
    // Only the log line that verifies is kept with our own cosignature; other lines in the request are dropped.
    const logLine = text.slice(cut + 2 + cp.text.length + 1).split('\n').find((l) => {
      const one = parseCheckpoint(`${cp.text}\n${l}\n`);
      return one.ok && verifyLogSignature(one.value, logKey);
    })!;
    const next = { ...heads, [cp.origin]: { size: cp.size, root: b64(cp.root), time, note: `${cp.text}\n${logLine}\n${line}` } };
    try { writeState(lock.dataDir, next); }
    catch { failed = true; return plain(500, 'the state could not be saved; restart the witness\n'); }
    heads = next;
    return plain(200, line);
  };
  const checkpoint = (originHash: string): WitnessReply => {
    const found = Object.entries(heads).find(([origin]) => Buffer.from(sha256(utf8(origin))).toString('hex') === originHash);
    return found && found[1].note !== '' ? plain(200, found[1].note) : plain(404, 'no cosigned checkpoint for this origin\n');
  };
  return { name, publicKey: key.publicKey, addCheckpoint, checkpoint, close: () => lock.release() };
}

export async function serveWitness(witness: Witness, host: string, port: number): Promise<{ url: string; stop(): Promise<void> }> {
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000, maxHeaderSize: 8192, connectionsCheckingInterval: 1_000 }, (req, res) => {
    const reply = (r: WitnessReply): void => {
      res.writeHead(r.status, { 'content-type': r.type, 'content-length': Buffer.byteLength(r.body), 'cache-control': 'no-store', ...(r.status === 413 ? { connection: 'close' } : {}) });
      res.end(r.body);
    };
    const monitored = req.method === 'GET' ? /^\/([0-9a-f]{64})\/checkpoint$/.exec(req.url ?? '') : null;
    if (monitored) { req.resume(); reply(witness.checkpoint(monitored[1]!)); return; }
    if (req.url !== '/add-checkpoint' || req.method !== 'POST') { req.resume(); reply(plain(404, 'not found\n')); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
      else if (!res.headersSent) { reply(plain(413, 'request too large\n')); req.destroy(); }
    });
    req.on('error', () => res.destroy());
    req.on('end', () => { if (!res.headersSent) reply(witness.addCheckpoint(Buffer.concat(chunks))); });
  });
  server.maxConnections = 64;
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  const at = server.address() as AddressInfo;
  return {
    url: `http://${at.family === 'IPv6' ? `[${at.address}]` : at.address}:${at.port}`,
    stop: () => new Promise<void>((resolve) => { server.close(() => { witness.close(); resolve(); }); server.closeAllConnections(); }),
  };
}

const USAGE = 'Usage: qv-server witness serve --config FILE --key FILE --state-dir DIR [--host 127.0.0.1] [--port 8787]\n' +
  '       [--start-at-zero ORIGIN]... [--discard-damaged-state]\n';

export async function witnessMain(args: string[], out: (s: string) => void, err: (s: string) => void): Promise<number> {
  const values = new Map<string, string>();
  const startAtZero: string[] = [];
  let discardDamaged = false;
  const usage = (): number => { err(USAGE); return 2; };
  if (args[0] !== 'serve') return usage();
  for (let i = 1; i < args.length; i++) {
    const flag = args[i]!;
    if (flag === '--discard-damaged-state') { discardDamaged = true; continue; }
    const value = args[++i];
    if (value === undefined || value.startsWith('-')) return usage();
    if (flag === '--start-at-zero') startAtZero.push(value);
    else if (['--config', '--key', '--state-dir', '--host', '--port'].includes(flag) && !values.has(flag)) values.set(flag, value);
    else return usage();
  }
  const [configPath, keyPath, stateDir] = ['--config', '--key', '--state-dir'].map((f) => values.get(f));
  const port = Number(values.get('--port') ?? '8787');
  if (!configPath || !keyPath || !stateDir || !Number.isInteger(port) || port < 0 || port > 65535) return usage();
  let witness: Witness | undefined;
  try {
    witness = openWitness({ configPath, keyPath, stateDir, startAtZero, discardDamaged });
    const running = await serveWitness(witness, values.get('--host') ?? '127.0.0.1', port);
    out(`witness ${witness.name} (public key ${Buffer.from(witness.publicKey).toString('hex')}) listening on ${running.url}\n`);
    await new Promise<void>((resolve) => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve); });
    await running.stop();
    return 0;
  } catch (e) {
    witness?.close();
    err(`witness: ${e instanceof Error ? e.message : 'failed to start'}\n`);
    return 1;
  }
}
