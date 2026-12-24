// QV-19-REQ-025 (partial): offline hash check of a downloaded release directory against its release-manifest.json (QV-19 §10.1).
// Signature, Sigstore and provenance checks are not implemented: no release key exists, none is pinned, and the signature
// container format is not settled. So this command never passes a release; matching hashes end as INCOMPLETE (exit 3).
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { jcs, parseQvJson } from '@quietvote/crypto';
import { InputError, needPositional, parseArgs } from './args.ts';
import { printJson } from './common.ts';
import { EXIT, type Io } from './io.ts';

const MANIFEST = 'release-manifest.json';
const MAX_MANIFEST = 1024 * 1024;
const MAX_FILES = 10_000;

type Obj = Record<string, unknown>;
interface Expected { path: string; algo: 'sha256' | 'sha384'; hex: string; size?: number }
export interface ReleaseCheck {
  format: 'qv-release-check/v1';
  verdict: 'INCOMPLETE' | 'FAIL';
  version: string;
  files_listed: number;
  files_matched: number;
  problems: { path: string; problem: 'missing' | 'hash_mismatch' | 'size_mismatch' | 'unlisted' | 'not_regular' }[];
  maintainer_signatures: 'not_checked';
  sigstore: 'not_checked';
  provenance_verification: 'not_checked';
  refusal: string;
}

const bad = (why: string): never => { throw new InputError(`${MANIFEST}: ${why}`); };

function record(value: unknown, what: string, required: string[], optional: string[] = []): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) bad(`${what} must be an object`);
  const o = value as Obj;
  if (required.some((k) => !Object.hasOwn(o, k)) || Object.keys(o).some((k) => !required.includes(k) && !optional.includes(k))) bad(`${what} has missing or unknown fields`);
  return o;
}
const list = (value: unknown, what: string): unknown[] => (Array.isArray(value) && value.length <= MAX_FILES ? value : bad(`${what} must be a bounded list`));
const text = (value: unknown, what: string): string => (typeof value === 'string' && value.length > 0 && value.length <= 512 ? value : bad(`${what} must be a non-empty string`));
const digest = (value: unknown, what: string, chars: number): string => (typeof value === 'string' && value.length === chars && /^[0-9a-f]+$/.test(value) ? value : bad(`${what} must be ${chars} lower-case hex characters`));
function filePath(value: unknown, what: string): string {
  const p = text(value, what);
  if (/[\\\p{Cc}]/u.test(p) || p.split('/').some((s) => s === '' || s === '.' || s === '..') || p.startsWith('release-manifest.')) bad(`${what} is not a safe relative path`);
  return p;
}

/** `expected`: every file of the release; `client`: the part a deployment serves (client assets and the verifier page). */
export function parseManifest(bytes: Uint8Array): { version: string; expected: Expected[]; client: Expected[] } {
  let value: unknown;
  try { value = parseQvJson(bytes); } catch { bad('not QV-JSON'); }
  const canonical = Buffer.from(jcs(value));
  const raw = Buffer.from(bytes);
  if (!raw.equals(canonical) && !raw.equals(Buffer.concat([canonical, Buffer.from('\n')]))) bad('not canonical JSON');
  const m = record(value, 'manifest', ['schema', 'version', 'channel', 'created', 'git', 'protocol', 'node', 'artifacts', 'client_assets', 'verifier_page', 'sbom', 'provenance', 'builds'], ['previous']);
  if (m['schema'] !== 'qv-release/1') bad('unsupported schema');
  const version = text(m['version'], 'version');
  text(m['channel'], 'channel');
  text(m['created'], 'created');
  const git = record(m['git'], 'git', ['repo', 'commit', 'tag', 'tag_signed']);
  text(git['repo'], 'git.repo'); digest(git['commit'], 'git.commit', 40); text(git['tag'], 'git.tag');
  if (typeof git['tag_signed'] !== 'boolean') bad('git.tag_signed must be a boolean');
  const protocol = record(m['protocol'], 'protocol', ['versions', 'min_client_protocol']);
  for (const v of list(protocol['versions'], 'protocol.versions')) text(v, 'protocol version');
  text(protocol['min_client_protocol'], 'protocol.min_client_protocol');
  const node = record(m['node'], 'node', ['version', 'sha256']);
  text(node['version'], 'node.version'); digest(node['sha256'], 'node.sha256', 64);
  for (const b of list(m['builds'], 'builds')) { const o = record(b, 'build', ['builder', 'digest']); text(o['builder'], 'builder'); text(o['digest'], 'build digest'); }
  if (m['previous'] !== undefined) { const p = record(m['previous'], 'previous', ['version', 'manifest_sha256']); text(p['version'], 'previous.version'); digest(p['manifest_sha256'], 'previous.manifest_sha256', 64); }

  const expected: Expected[] = [];
  for (const a of list(m['artifacts'], 'artifacts')) {
    const o = record(a, 'artifact', ['name', 'sha256', 'size']);
    const size = o['size'];
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) bad('artifact size must be a non-negative integer');
    expected.push({ path: filePath(o['name'], 'artifact name'), algo: 'sha256', hex: digest(o['sha256'], 'artifact sha256', 64), size: size as number });
  }
  const artifactCount = expected.length;
  for (const a of list(m['client_assets'], 'client_assets')) {
    const o = record(a, 'client asset', ['path', 'sha384']);
    expected.push({ path: filePath(o['path'], 'client asset path'), algo: 'sha384', hex: digest(o['sha384'], 'client asset sha384', 96) });
  }
  // QV-19 §10.1 gives the verifier page a digest only; the web build names that file verifier.html.
  expected.push({ path: 'verifier.html', algo: 'sha256', hex: digest(record(m['verifier_page'], 'verifier_page', ['sha256'])['sha256'], 'verifier_page.sha256', 64) });
  const client = expected.slice(artifactCount);
  for (const key of ['sbom', 'provenance']) {
    for (const a of list(m[key], key)) {
      const o = record(a, `${key} entry`, ['name', 'sha256']);
      expected.push({ path: filePath(o['name'], `${key} name`), algo: 'sha256', hex: digest(o['sha256'], `${key} sha256`, 64) });
    }
  }
  if (expected.length > MAX_FILES || new Set(expected.map((e) => e.path)).size !== expected.length) bad('a file is listed twice');
  return { version, expected, client };
}

/** Every entry under the directory, without following any symbolic link. */
function walk(dir: string): { files: Set<string>; other: string[] } {
  const files = new Set<string>();
  const other: string[] = [];
  const pending = [''];
  let seen = 0;
  while (pending.length > 0) {
    const rel = pending.pop()!;
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      if (++seen > MAX_FILES) throw new InputError('release directory has too many entries');
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) files.add(path);
      else other.push(path);
    }
  }
  return { files, other };
}

function withRegular<T>(path: string, use: (fd: number, size: number) => T): T {
  if (!lstatSync(path).isFile()) throw new InputError('not a regular file');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new InputError('not a regular file');
    return use(fd, st.size);
  } finally { closeSync(fd); }
}

function hashFile(fd: number, algo: 'sha256' | 'sha384'): string {
  const hash = createHash(algo);
  const chunk = Buffer.alloc(64 * 1024);
  for (let n = readSync(fd, chunk, 0, chunk.length, null); n > 0; n = readSync(fd, chunk, 0, chunk.length, null)) hash.update(chunk.subarray(0, n));
  return hash.digest('hex');
}

export function checkReleaseDir(dir: string): ReleaseCheck {
  let manifest: Buffer;
  let tree: ReturnType<typeof walk>;
  try {
    tree = walk(dir);
    manifest = withRegular(join(dir, MANIFEST), (fd, size) => {
      if (size > MAX_MANIFEST) bad('too large');
      const buf = Buffer.alloc(size);
      for (let at = 0; at < size;) { const n = readSync(fd, buf, at, size - at, null); if (n === 0) bad('changed while reading'); at += n; }
      return buf;
    });
  } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError(`cannot read a release directory with a ${MANIFEST} at ${dir}`);
  }
  const { version, expected } = parseManifest(manifest);
  const problems: ReleaseCheck['problems'] = tree.other.map((path) => ({ path, problem: 'not_regular' as const }));
  let matched = 0;
  for (const e of expected) {
    if (!tree.files.has(e.path)) { problems.push({ path: e.path, problem: 'missing' }); continue; }
    const problem = withRegular(join(dir, e.path), (fd, size) => (e.size !== undefined && size !== e.size ? 'size_mismatch' as const : hashFile(fd, e.algo) !== e.hex ? 'hash_mismatch' as const : undefined));
    if (problem) problems.push({ path: e.path, problem });
    else matched++;
  }
  const listed = new Set(expected.map((e) => e.path));
  // Top-level release-manifest.* files are the manifest and its (unchecked) signature material.
  for (const path of tree.files) if (!listed.has(path) && !path.startsWith('release-manifest.')) problems.push({ path, problem: 'unlisted' });
  problems.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    format: 'qv-release-check/v1', verdict: problems.length > 0 ? 'FAIL' : 'INCOMPLETE', version, files_listed: expected.length, files_matched: matched, problems,
    maintainer_signatures: 'not_checked', sigstore: 'not_checked', provenance_verification: 'not_checked',
    refusal: 'No release key is pinned and no release signature is checked. This release is NOT verified as authentic.',
  };
}

export async function cmdVerifyRelease(argv: string[], io: Io): Promise<number> {
  const p = parseArgs(argv, { json: 'bool' });
  const [dir] = needPositional(p, 1, 'one release directory') as [string];
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(dir)) throw new InputError('only a downloaded directory is supported; this command makes no network request');
  const result = checkReleaseDir(dir);
  if (p.has('json')) printJson(io, result);
  else {
    io.out(`Release ${result.version}: ${result.verdict}\n`);
    io.out(`Files matching the manifest: ${result.files_matched} of ${result.files_listed}\n`);
    for (const x of result.problems) io.out(`  ${x.problem}: ${x.path}\n`);
    io.out('Maintainer signatures: not checked\nSigstore: not checked\nProvenance: not checked\n');
    io.out(`${result.refusal}\n`);
  }
  return result.verdict === 'FAIL' ? EXIT.fail : EXIT.incomplete;
}
