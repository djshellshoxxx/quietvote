// Loads a QV-34 vector tree: verifies every file against MANIFEST.json, then lists the cases in a stable order.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

export class TreeError extends Error {}

const MAX_FILE_BYTES = 8 << 20;
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const sha256 = (...parts) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

/** RFC 9162 Merkle tree head over leaf hashes, as the vector generator computes it. */
function merkleRoot(leaves) {
  if (leaves.length === 0) return sha256();
  if (leaves.length === 1) return leaves[0];
  let k = 1;
  while (k * 2 < leaves.length) k *= 2;
  return sha256(Uint8Array.of(1), merkleRoot(leaves.slice(0, k)), merkleRoot(leaves.slice(k)));
}

/** Relative POSIX path -> bytes for every regular file below `dir`. Symlinks and special files are rejected. */
function readAll(dir, base = dir, out = new Map()) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = lstatSync(path);
    if (st.isDirectory()) readAll(path, base, out);
    else {
      const rel = relative(base, path).split(sep).join('/');
      if (!st.isFile()) throw new TreeError(`${rel}: symbolic links and special files are not allowed`);
      if (st.size > MAX_FILE_BYTES) throw new TreeError(`${rel}: file exceeds the size limit`);
      out.set(rel, readFileSync(path));
    }
  }
  return out;
}

function json(bytes, rel) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new TreeError(`${rel}: not valid JSON`);
  }
}

const MAX_MANIFEST_ASCENT = 4;

function manifestBase(tree) {
  let dir = tree;
  for (let depth = 0; depth <= MAX_MANIFEST_ASCENT; depth++) {
    try {
      if (lstatSync(join(dir, 'MANIFEST.json')).isFile()) return dir;
    } catch { /* try the parent */ }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new TreeError(`no MANIFEST.json in the tree or up to ${MAX_MANIFEST_ASCENT} parent directories`);
}

function verifyManifest(base) {
  const files = readAll(base);
  const manifest = json(files.get('MANIFEST.json'), 'MANIFEST.json');
  files.delete('MANIFEST.json');
  if (manifest?.protocol_version !== 'qv1' || !Array.isArray(manifest.files)) throw new TreeError('MANIFEST.json: unsupported or malformed');
  const listed = new Set();
  const leaves = [];
  for (const f of manifest.files) {
    const bytes = files.get(f?.path);
    if (bytes === undefined || listed.has(f.path)) throw new TreeError(`MANIFEST.json: ${String(f?.path)} is missing or listed twice`);
    listed.add(f.path);
    if (sha256(bytes).toString('hex') !== f.sha256) throw new TreeError(`${f.path}: sha256 differs from MANIFEST.json`);
    leaves.push(sha256(Uint8Array.of(0), `${f.path}\n${f.sha256}`));
  }
  const extra = [...files.keys()].filter((p) => !listed.has(p)).sort();
  if (extra.length > 0) throw new TreeError(`${extra[0]}: not listed in MANIFEST.json`);
  const root = merkleRoot(leaves).toString('hex');
  if (root !== manifest.merkle_root_sha256_rfc9162) throw new TreeError('MANIFEST.json: Merkle root does not match the file list');
  return { files, root };
}

export function loadTree(dir) {
  let tree;
  try {
    tree = realpathSync(resolve(dir));
    if (!lstatSync(tree).isDirectory()) throw new Error('not a directory');
  } catch {
    throw new TreeError(`${dir}: no such directory`);
  }
  const base = manifestBase(tree);
  const { files, root } = verifyManifest(base);
  const relTree = tree === base ? '' : relative(base, tree).split(sep).join('/');
  if (relTree === '..' || relTree.startsWith('../')) throw new TreeError(`${dir}: escapes manifest root`);
  const prefix = relTree === '' ? '' : `${relTree}/`;
  const inTree = new Map([...files].filter(([p]) => p.startsWith(prefix)).map(([p, b]) => [p.slice(prefix.length), b]));
  const schema = files.get('schema/error-codes.json');
  const codeMap = schema === undefined ? {} : json(schema, 'schema/error-codes.json').map ?? {};

  const cases = [];
  for (const rel of [...inTree.keys()].sort()) {
    if (!rel.endsWith('.json')) continue;
    const doc = json(inTree.get(rel), rel);
    const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const name = rel.slice(folder.length === 0 ? 0 : folder.length + 1);
    if (isObject(doc) && Array.isArray(doc.vectors)) {
      if (doc.format_version !== 1 || doc.protocol_version !== 'qv1' || typeof doc.operation !== 'string') throw new TreeError(`${rel}: unsupported vector file`);
      for (const v of doc.vectors) {
        if (!isObject(v) || typeof v.id !== 'string' || !isObject(v.input) || typeof v.expect?.ok !== 'boolean') throw new TreeError(`${rel}: malformed vector`);
        cases.push({ id: v.id, op: doc.operation, file: rel, kind: 'vector', input: v.input, expect: v.expect, tags: v.tags ?? [] });
      }
    } else if (isObject(doc) && 'manifest' in doc && 'log' in doc && 'roll' in doc) {
      // A bundle is a case only with an expected report beside it; other bundles are inputs of vector sets.
      const expected = inTree.get(folder === '' ? 'expected-report.json' : `${folder}/expected-report.json`);
      const sibling = inTree.has(folder === '' ? 'bundle.json' : `${folder}/bundle.json`);
      if (expected === undefined || !(name === 'bundle.json' || (!sibling && name.startsWith('canary')))) continue;
      const id = name === 'bundle.json' ? basename(folder || tree) : name.replace(/\.json$/, '');
      cases.push({ id, op: 'verify.election', file: rel, kind: 'election', input: { path: rel }, expect: json(expected, rel), tags: [] });
    } else if (isObject(doc) && 'base' in doc && 'bundle' in doc && isObject(doc.expect)) {
      cases.push({ id: String(doc.id), op: 'verify.mutation', file: rel, kind: 'mutation', input: { path: rel }, expect: doc.expect, tags: doc.tags ?? [] });
    }
  }
  if (cases.length === 0) throw new TreeError('the tree holds no vectors');
  const seen = new Set();
  for (const c of cases) {
    if (seen.has(c.id)) c.id = `${c.file}#${c.id}`;
    seen.add(c.id);
  }
  return { cases, codeMap, manifestRoot: root };
}
