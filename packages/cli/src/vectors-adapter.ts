// `qv vectors adapter`: the TypeScript reference as an implementation under test (docs/34 section 10.2).
// Offline JSON Lines on stdin/stdout. It never reads expected results, uses no network and writes logs to stderr only.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { QvCryptoError } from '@quietvote/crypto';
import { verifyElection, type ElectionBundle, type LogEvidence } from '@quietvote/protocol';
import { verifyBundle } from '@quietvote/verifier';
import { needFlag, needPositional, InputError, parseArgs } from './args.ts';
import { EXIT, type Io } from './io.ts';
import { isObj, runners } from './vectors-ops.ts';

export const MAX_REQUEST_BYTES = 1 << 20;
export const MAX_RESPONSE_BYTES = 4 << 20;
export const MAX_REF_BYTES = 8 << 20;
const IMPL = 'qv-ts-reference';
const VERSION = '0.1.0';

type Json = Record<string, unknown>;
export interface AdapterTree { root: string; contentOnly: boolean }
class Reject extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export function openTree(dir: string, contentOnly = false): AdapterTree {
  let root: string;
  try {
    root = realpathSync(resolve(dir));
    if (!statSync(root).isDirectory()) throw new Error('not a directory');
  } catch {
    throw new InputError(`${dir}: adapter tree must be an accessible directory`);
  }
  return { root, contentOnly };
}

/** `{path}` (optionally `{path, replace}`): a regular file below the tree root, reached through no symlink. */
function refPath(tree: AdapterTree, ref: unknown, replace: boolean): { path: string; replace?: unknown } {
  const allowed = replace ? ['path', 'replace'] : ['path'];
  if (!isObj(ref) || !Object.hasOwn(ref, 'path') || !Object.keys(ref).every((k) => allowed.includes(k))) throw new Reject('E_SCHEMA');
  const name: unknown = ref.path;
  if (typeof name !== 'string' || name.length < 1 || name.length > 4096 || /[\\:\0]/.test(name)) throw new Reject('E_SCHEMA');
  const parts = name.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) throw new Reject('E_SCHEMA');
  let path = tree.root;
  for (const part of parts) {
    path = join(path, part);
    let link: boolean;
    try {
      link = lstatSync(path).isSymbolicLink();
    } catch {
      throw new Reject('E_IO');
    }
    if (link) throw new Reject('E_IO');
  }
  return Object.hasOwn(ref, 'replace') ? { path, replace: ref.replace } : { path };
}

function readBytes(path: string): Buffer {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    throw new Reject('E_IO');
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Reject('E_SCHEMA');
    if (st.size > MAX_REF_BYTES) throw new Reject('E_SCHEMA');
    const buf = Buffer.alloc(st.size);
    let n = 0;
    while (n < buf.length) {
      const got = readSync(fd, buf, n, buf.length - n, n);
      if (got === 0) break;
      n += got;
    }
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function readRef(tree: AdapterTree, ref: unknown, replaceable = false): unknown {
  const r = refPath(tree, ref, replaceable);
  let doc: unknown;
  try {
    doc = JSON.parse(readBytes(r.path).toString('utf8'));
  } catch (e) {
    throw e instanceof Reject ? e : new Reject('E_PARSE');
  }
  if ('replace' in r) {
    if (!isObj(doc) || !isObj(r.replace)) throw new Reject('E_SCHEMA');
    return { ...doc, ...r.replace };
  }
  return doc;
}

/** Whole-election verdict through the verifier composition (what `qv verify` runs). */
async function verification(input: string | Uint8Array | object, contentOnly: boolean): Promise<Json> {
  const r = await verifyBundle(input, { allowNoLog: contentOnly });
  const codes = r.findings.map((f) => f.code);
  const details = { verdict: r.verdict, checks: r.chk, codes, notes: r.caveats };
  if (r.verdict === 'FAIL') {
    const failed = Object.entries(r.chk).filter(([, s]) => s === 'fail').map(([k]) => k).sort();
    return { ok: false, error: codes[0] ?? 'E_VERIFY', failed_checks: failed, details };
  }
  return {
    ok: true,
    output: {
      verdict: r.verdict, checks: r.chk,
      // The expected-report shape of the vector generator; other verifier counters are not part of it.
      counts: { cast: r.counts.cast, spoiled: r.counts.spoiled, counted: r.counts.counted },
      ...(r.ctxPrefix === undefined ? {} : { ctx_prefix: r.ctxPrefix }),
      ...(r.results === undefined ? {} : { results: r.results }),
    },
    details,
  };
}

/** QV-18 log-layer vectors run through protocol.verifyElection, as the reference vector generator does. */
async function logVerification(tree: AdapterTree, input: Json): Promise<Json> {
  const allowed = ['bundle', 'board', 'receipts', 'observed', 'witnesses', 'extraAuthorKeys'];
  if (!Object.hasOwn(input, 'bundle') || !Object.hasOwn(input, 'board') || !Object.keys(input).every((k) => allowed.includes(k))) {
    throw new Reject('E_SCHEMA');
  }
  const { bundle: bundleRef, board, ...evidence } = input;
  const bundle = readRef(tree, bundleRef);
  if (!isObj(bundle)) throw new Reject('E_SCHEMA');
  const log = { ...evidence, board: readRef(tree, board, true) } as unknown as LogEvidence;
  const r = await verifyElection(bundle as ElectionBundle, { log, allowNoLog: tree.contentOnly });
  // Class L findings are reported caveats (for example unknown notice records), not rejections.
  const codes = r.findings.filter((f) => f.cls !== 'L').map((f) => f.code);
  const details = { verdict: r.verdict, checks: r.checks, codes, notes: r.caveats };
  if (codes.length > 0 || r.verdict === 'FAIL') {
    const failed = Object.entries(r.checks).filter(([, s]) => s === 'fail').map(([k]) => k).sort();
    const primary = codes.find((c) => c.startsWith('E_LOG_') || c === 'E_TIME_WINDOW') ?? codes[0] ?? 'E_VERIFY';
    return { ok: false, error: primary, failed_checks: failed, details };
  }
  return { ok: true, output: { verdict: r.verdict, checks: r.checks }, details };
}

async function execute(op: string, input: Json, tree: AdapterTree): Promise<Json> {
  if (op === 'verify.election') {
    const r = refPath(tree, input, false);
    return verification(readBytes(r.path), tree.contentOnly);
  }
  if (op === 'verify.mutation') {
    const doc = readRef(tree, input);
    if (!isObj(doc) || !isObj(doc.bundle)) throw new Reject('E_SCHEMA');
    return verification(doc.bundle, tree.contentOnly);
  }
  if (op === 'log.verify_election') return logVerification(tree, input);
  const run = Object.hasOwn(runners, op) ? runners[op] : undefined;
  if (run === undefined) return { ok: false, error: 'ERR_UNSUPPORTED_OP' };
  const got = (await run(input)) as { __err?: unknown } | undefined;
  return typeof got?.__err === 'string' ? { ok: false, error: got.__err } : { ok: true, output: got };
}

/** Handles one parsed request. A crash inside an operation is ERR_INTERNAL, never a protocol rejection code. */
export async function dispatch(request: unknown, tree: AdapterTree, log: (s: string) => void): Promise<Json> {
  const id = isObj(request) && typeof request.id === 'string' && request.id.length >= 1 && request.id.length <= 256 ? request.id : undefined;
  const prefix = id === undefined ? {} : { id };
  if (!isObj(request) || Object.keys(request).sort().join() !== 'id,input,op' || id === undefined
    || typeof request.op !== 'string' || !/^[a-z][a-z0-9_.-]{0,127}$/.test(request.op) || !isObj(request.input)) {
    return { ...prefix, ok: false, error: 'E_SCHEMA' };
  }
  try {
    return { ...prefix, ...(await execute(request.op, request.input, tree)) };
  } catch (e) {
    if (e instanceof Reject || e instanceof QvCryptoError) return { ...prefix, ok: false, error: e.code };
    log(`adapter operation ${request.op} failed internally: ${e instanceof Error ? e.name : 'unknown'}\n`);
    return { ...prefix, ok: false, error: 'ERR_INTERNAL' };
  }
}

const isHello = (v: unknown): boolean => isObj(v) && Object.keys(v).length === 3 && v.hello === 'qv-conformance' && v.format_version === 1 && v.protocol_version === 'qv1';

/** Newline-framed lines with a hard size bound. Yields `null` once, and stops, when a line exceeds it. */
async function* lines(source: AsyncIterable<Uint8Array>): AsyncGenerator<string | null> {
  let parts: Uint8Array[] = [];
  let size = 0;
  for await (let chunk of source) {
    for (let nl = chunk.indexOf(10); nl !== -1; nl = chunk.indexOf(10)) {
      if (size + nl > MAX_REQUEST_BYTES) return yield null;
      parts.push(chunk.subarray(0, nl));
      yield Buffer.concat(parts).toString('utf8');
      parts = [];
      size = 0;
      chunk = chunk.subarray(nl + 1);
    }
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) return yield null;
    parts.push(chunk);
  }
  if (size > 0) yield Buffer.concat(parts).toString('utf8');
}

/** Serves until EOF. Returns the process exit code. */
export async function serve(tree: AdapterTree, source: AsyncIterable<Uint8Array>, write: (s: string) => void, log: (s: string) => void): Promise<number> {
  const send = (v: Json): void => {
    let raw = JSON.stringify(v);
    if (Buffer.byteLength(raw) > MAX_RESPONSE_BYTES) raw = JSON.stringify({ ...(v.id === undefined ? {} : { id: v.id }), ok: false, error: 'ERR_RESPONSE_TOO_LARGE' });
    write(`${raw}\n`);
  };
  let ready = false;
  for await (const line of lines(source)) {
    if (line === null) {
      send({ ok: false, error: 'ERR_REQUEST_TOO_LARGE' });
      return EXIT.usage;
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      send({ ok: false, error: 'E_PARSE' });
      if (!ready) return EXIT.usage;
      continue;
    }
    if (ready) send(await dispatch(value, tree, log));
    else if (isHello(value)) {
      ready = true;
      send({ impl: IMPL, version: VERSION, protocol_versions: ['qv1'], profiles: [] });
    } else {
      send({ ok: false, error: 'ERR_PROTOCOL' });
      return EXIT.usage;
    }
  }
  return ready ? EXIT.ok : EXIT.usage;
}

export async function cmdVectorsAdapter(argv: string[], io: Io): Promise<number> {
  const p = parseArgs(argv, { tree: 'value', 'content-only': 'bool' });
  needPositional(p, 0, 'vectors adapter --tree <dir> [--content-only]');
  const tree = openTree(needFlag(p, 'tree'), p.has('content-only'));
  return serve(tree, process.stdin, io.out, io.err);
}
