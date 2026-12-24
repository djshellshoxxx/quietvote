// QV-16 Appendix C step 11 (C3), QV-05 V4/V7 and receipts (QV-05 §4.3, QV-18 §7-§9, §13) for the protocol verifier.
// No cryptography of its own: Merkle/checkpoint/cosignature/receipt primitives are @quietvote/board's, signatures are
// strict Ed25519 from @quietvote/crypto. Every function is total (never throws on hostile input) and offline.
// Spec readings taken here are NOTES.md errata X-21..X-35 (X-31..X-34: notices / control entries, which are authenticated
// and reported but never relax a gate).
import { bytesToHex, ed25519IsStrictPoint, hexToBytes, isHex, jcs, sha256, utf8 } from '@quietvote/crypto';
import {
  MerkleTree, authorKeyId, bundleFromJson, bytesEqual, checkEntry, decodeHeader, hashLeaf, isCosignerName, logSignedHead, maxBody, nonMonotoneWitnesses, nonceKey,
  parseCheckpoint, promiseFromJson, receiptFromJson, unb64, verifyConsistency, verifyLogSignature, verifyPromise, verifyReceipt, witnessStatus,
  type Checkpoint, type EntryHeader, type EntryType, type LogBundle, type PolicyWitness, type WitnessPolicy,
} from '@quietvote/board';
import type { Finding, FindingClass } from './ballotlog.ts';
import { manifestHash, validTs } from './manifest.ts';
import { verifyMultiSig } from './records.ts';
import { advanceControlSeq, checkControlRecord, type ControlBody } from './controls.ts';
import { err, ok, type ErrorCode, type Hex, type Manifest, type MultiSignedRecord, type Result } from './types.ts';

const H = bytesToHex;

// ---------------------------------------------------------------- bindings (X-21, X-22)

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
/** RFC 4648 base32, lower case, unpadded (16 bytes -> 26 chars); same as the server's origin derivation. */
function base32(bytes: Uint8Array): string {
  let bits = 0;
  let acc = 0;
  let out = '';
  for (const b of bytes) {
    acc = ((acc << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32.charAt((acc >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) out += B32.charAt((acc << (5 - bits)) & 31);
  return out;
}

/** X-21: log origin of an election = `quietvote/v1/` + base32(election_id bytes). */
export function logOrigin(m: Pick<Manifest, 'election_id'>): string {
  return `quietvote/v1/${base32(hexToBytes(m.election_id, 16))}`;
}

/** X-21: `bb.log_id` = hex(SHA-256(origin)) (the tlog-witness monitoring path component). */
export function expectedLogId(origin: string): Hex {
  return H(sha256(utf8(origin)));
}

/**
 * X-23: trusted witness keys = manifest `bb.witnesses` (pinned by the manifest hash), else caller anchors. Never the bundle's copy.
 * The signed schema admits witness names that no cosignature can carry (C2SP). Such a witness never signs, so it is left
 * out here and costs the election a spare. A caller's list is refused as a whole when any entry is wrong.
 */
export function witnessAnchors(m: Manifest, caller?: readonly WitnessAnchor[]): { anchors: PolicyWitness[]; source: 'manifest' | 'caller' | 'none' } {
  const conv = (ws: readonly WitnessAnchor[]): PolicyWitness[] | undefined => {
    const out: PolicyWitness[] = [];
    const names = new Set<string>();
    // One key under two names would let a single witness count twice towards witness_quorum (witnessStatus dedupes by
    // name). The manifest path already refuses duplicate keys (validateManifest); caller anchors must too (review 2026-10-21, SR-5).
    const keys = new Set<string>();
    if (!Array.isArray(ws)) return undefined;
    for (const w of ws) {
      if (!isObj(w) || !only(w, ['name', 'pk']) || typeof w.name !== 'string' || !isHex(w.pk, 32) || names.has(w.name) || !isCosignerName(w.name)) return undefined;
      const k = w.pk.toLowerCase();
      if (k === m.bb.log_pk || !ed25519IsStrictPoint(hexToBytes(k))) return undefined; // the log cannot witness itself
      if (keys.has(k)) return undefined;
      keys.add(k);
      names.add(w.name);
      out.push({ name: w.name, alg: 'ed25519', publicKey: hexToBytes(w.pk, 32) });
    }
    return out;
  };
  if (m.bb.witnesses !== undefined) return { anchors: conv(m.bb.witnesses.filter((w) => isCosignerName(w.name))) ?? [], source: 'manifest' };
  const anchors = conv(caller === undefined ? [] : caller) ?? [];
  return { anchors, source: anchors.length === 0 ? 'none' : 'caller' };
}

export interface WitnessAnchor {
  name: string;
  /** Ed25519 public key (hex). */
  pk: Hex;
}

/** A voter-held receipt submitted to the verifier (QV-34 `chk.receipts.sample`). */
export interface ReceiptClaim {
  /** Board receipt, JSON form (`board.receiptToJson`). */
  receipt: unknown;
  /** The voter key the receipt holder says submitted the entry (hex). */
  voter: Hex;
  /** Optional ballot code the voter recorded at cast time (hex). */
  code?: Hex;
}

/** Log-layer evidence handed to `verifyElection` (second argument). */
export interface LogEvidence {
  /** The QV-18 log export, JSON form of `board.LogBundle` (`board.bundleToJson`). Entry bodies are JCS bytes of the protocol records. */
  board: unknown;
  /** Witness trust anchors, used only when the manifest lists none (X-23). */
  witnesses?: WitnessAnchor[];
  /** Checkpoint notes seen elsewhere: the verifier's own pin, gossip peers, witness monitoring endpoints (QV-18 §9.5). */
  observed?: string[];
  /** Voter receipts to check against the log. */
  receipts?: ReceiptClaim[];
  /** Author keys (hex) accepted for entries whose body is not a QV-16 record (X-22). */
  extraAuthorKeys?: Hex[];
}

const kidOf = (pk: Uint8Array): string => H(authorKeyId('ed25519', pk));
const hex32 = (x: unknown): x is string => isHex(x, 32);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const only = (x: object, known: readonly string[]): boolean => Object.keys(x).every((k) => known.includes(k));

interface Binding {
  /** Allowed header types; undefined = any (unrecognised body, X-22). */
  types?: readonly EntryType[];
  /** Header author KeyId (hex) -> public key, restricted to the keys authorised for this record. */
  keys: Map<string, Uint8Array>;
  /** For voter envelopes: the voter key (hex). */
  voter?: string;
  /** The record is a coordinator control record (`type: "control"`), checked by `checkControl` (X-31). */
  control?: boolean;
}

// ---------------------------------------------------------------- notices and control entries (X-31..X-34)

/**
 * Control actions the verifier recognises and the QV-18 entry type each must travel in. The first seven are the record
 * shape `packages/server` writes (`server/src/records.ts`: pause/resume/invalidate/security-notice per QV-ADR-022, plus
 * audit-close/cancel/abort). `witness-waiver` and `extension` are the QV-18 §5.2 `notice` codes `witness_waiver` and
 * `extension`, spelled like the other actions (X-31). Anything else is an unknown kind and fails closed (X-33).
 */
export const CONTROL_ENTRY: Readonly<Record<string, EntryType>> = {
  pause: 'notice', resume: 'notice', invalidate: 'notice', 'security-notice': 'notice',
  'witness-waiver': 'notice', extension: 'notice',
  'audit-close': 'audit_close', cancel: 'election_cancel', abort: 'ceremony_abort',
};
export type NoticeKind = 'pause' | 'resume' | 'invalidate' | 'security-notice' | 'witness-waiver' | 'extension' | 'audit-close' | 'cancel' | 'abort';

/** An authenticated, well-formed notice/control entry. Recognised notices are reported; none is ever applied (X-32). */
export interface NoticeRef {
  seq: number;
  kind: NoticeKind;
  control_seq?: number;
}

const MARKER_TYPE: Record<string, EntryType> = {
  'dkg-open': 'ceremony_start', 'dkg-final': 'joint_key', 'election-open': 'election_open', 'election-close': 'election_close',
  'dkg-r1-open': 'notice', 'dkg-r1-close': 'notice', 'dkg-r2-close': 'notice', 'dkg-r3-close': 'notice',
};
const DKG_TYPE: Record<string, [EntryType, string]> = {
  'dkg-commit': ['dkg_round1', 'i'], 'dkg-dealing': ['dkg_round1', 'i'], 'dkg-shares': ['dkg_round2', 'i'],
  'dkg-complaint': ['dkg_complaint', 'accuser'], 'dkg-keyconf': ['key_confirm', 'j'],
};

class Keys {
  readonly coord = new Map<string, Uint8Array>();
  readonly trustee = new Map<number, [string, Uint8Array]>();
  readonly roll: ReadonlySet<string>;
  readonly extra = new Map<string, Uint8Array>();
  constructor(m: Manifest, roll: readonly string[], extra: readonly unknown[]) {
    for (const k of m.coordinator.keys) this.coord.set(kidOf(hexToBytes(k)), hexToBytes(k));
    for (const t of m.trustees) this.trustee.set(t.index, [kidOf(hexToBytes(t.sign_pk)), hexToBytes(t.sign_pk)]);
    this.roll = new Set(roll);
    for (const k of extra) if (hex32(k)) this.extra.set(kidOf(hexToBytes(k)), hexToBytes(k));
  }
  one(pkHex: string): Map<string, Uint8Array> {
    const pk = hexToBytes(pkHex);
    return new Map([[kidOf(pk), pk]]);
  }
  /** X-22: map a protocol record to its QV-18 entry type(s) and authorised author key(s). */
  bind(rec: unknown, isManifest: boolean): Binding {
    const o = (typeof rec === 'object' && rec !== null ? rec : {}) as Record<string, unknown>;
    if (isManifest) return { types: ['manifest'], keys: this.coord };
    const body = (typeof o['body'] === 'object' && o['body'] !== null ? o['body'] : {}) as Record<string, unknown>;
    if ('intent' in o) {
      const voter = body['voter'];
      const types: EntryType[] | undefined = o['intent'] === 'cast' ? ['ballot'] : o['intent'] === 'spoil' ? ['ballot_audit'] : undefined;
      // QV-18 §5.3 step 4: a ballot author must be on the committed roll.
      if (types === undefined || !hex32(voter) || !this.roll.has(voter)) return { types: [], keys: new Map() };
      return { types, keys: this.one(voter), voter };
    }
    const type = body['type'];
    if (type === 'marker') {
      // Only the text itself: `['dkg-r1-open']` converts to a valid name, and converting an object from parseQvJson throws.
      const name = body['name'];
      const t = typeof name === 'string' && Object.hasOwn(MARKER_TYPE, name) ? MARKER_TYPE[name] : undefined;
      return t === undefined ? { types: [], keys: new Map() } : { types: [t], keys: this.coord };
    }
    if (type === 'roll-commit') return { types: ['roll_commit'], keys: this.coord };
    const dkg = typeof type === 'string' ? DKG_TYPE[type] : undefined;
    if (dkg !== undefined) {
      const idx = body[dkg[1]];
      const tk = typeof idx === 'number' ? this.trustee.get(idx) : undefined;
      return { types: [dkg[0]], keys: tk === undefined ? new Map() : new Map([tk]) };
    }
    if (type === 'tally') {
      // QV-18 §5.2: tally_result may be posted by anyone; the header author must be the key that signed the record.
      const sig = o['sig'] as { key?: unknown } | undefined;
      return { types: ['tally_result'], keys: hex32(sig?.key) ? this.one(sig.key) : new Map() };
    }
    if (type === 'control') {
      // X-31: control/notice records are coordinator records. QV-18 REQ-052 (waiver "signed by the organizer"),
      // QV-ADR-022 / QV-ADR-P12-2 (the operator may only hold or notify, never pause, extend or invalidate): only a
      // manifest coordinator key may author the entry. Unknown actions get no allowed type (reported by checkControl).
      const a = body['action'];
      const t = typeof a === 'string' && Object.hasOwn(CONTROL_ENTRY, a) ? CONTROL_ENTRY[a] : undefined;
      return t === undefined ? { keys: this.coord, control: true } : { types: [t], keys: this.coord, control: true };
    }
    const keys = new Map([...this.coord, ...[...this.trustee.values()], ...this.extra]);
    return { keys };
  }
}

// ---------------------------------------------------------------- structure (C3: entries, tree, tree heads, observed views)

export interface LogStructure {
  ok: boolean;
  findings: Finding[];
  warnings: string[];
  origin: string;
  logPk: Uint8Array;
  tree: MerkleTree;
  /** Valid, prefix-consistent checkpoints of the bundle, sorted by size ascending (one per size). */
  checkpoints: Checkpoint[];
  headers: (EntryHeader | undefined)[];
  bindings: (Binding | undefined)[];
  records: Map<number, unknown>;
  /** Authenticated, well-formed control/notice entries in seq order (X-31). Reported only, never applied (X-32). */
  notices: NoticeRef[];
  /** Seq of the first bound `election_close` entry, if any (used when the protocol phases are unknown). */
  closeSeq?: number;
  /** Receipts carried inside the export, unparsed: unsigned additions by whoever made it, judged like any sample (X-35). */
  receipts: readonly unknown[];
  /** False when no export of this log could be read, so `tree` says nothing about what the log holds. */
  read: boolean;
}

const fnd = (code: ErrorCode, detail: string, seq?: number, cls: FindingClass = 'F'): Finding =>
  seq === undefined ? { code, cls, detail } : { code, cls, seq, detail };

/**
 * Checks a log export against the (already verified, hash-pinned) manifest: origin/log_id/log key binding, every entry's
 * header (strict parse, origin, author authorisation and strict Ed25519 signature, body digest) and its byte-exact
 * correspondence with the protocol record at the same sequence number, the Merkle tree, every tree head (log signature,
 * prefix root), forks, and externally observed tree heads (rollback / split view).
 * `findings` receives each finding when it is proven, so a caller still has them if a later step throws.
 */
export function verifyLogStructure(
  m: Manifest,
  manifestRecord: unknown,
  roll: readonly string[],
  log: readonly { seq: number; entry: unknown }[],
  ev: LogEvidence,
  findings: Finding[] = [],
): LogStructure {
  const warnings: string[] = [];
  const F = (code: ErrorCode, d: string, seq?: number, cls: FindingClass = 'F'): void => void findings.push(fnd(code, d, seq, cls));
  const origin = logOrigin(m);
  const logPk = hexToBytes(m.bb.log_pk, 32);
  const tree = new MerkleTree();
  const out: LogStructure = {
    ok: false, findings, warnings, origin, logPk, tree, checkpoints: [], headers: [], bindings: [], records: new Map(), notices: [],
    receipts: [], read: false,
  };
  const done = (): LogStructure => {
    out.ok = !findings.some((f) => f.cls === 'F');
    return out;
  };

  // Evidence that is not a list cannot be judged. That must not stop the rest from being judged.
  for (const k of ['observed', 'receipts'] as const) {
    if (ev[k] !== undefined && !Array.isArray(ev[k])) F('E_LOG_FORMAT', `log evidence: ${k} is not a list`);
  }
  if (m.bb.log_id !== expectedLogId(origin)) F('E_LOG_BINDING', 'manifest bb.log_id is not SHA-256 of the election log origin');
  // X-35: a malformed receipt inside the export is a bad receipt, not a bad export; it must not decide the verdict.
  const embedded = isObj(ev.board) && Array.isArray(ev.board['receipts']) ? ev.board['receipts'] as unknown[] : undefined;
  const parsed = bundleFromJson(embedded === undefined ? ev.board : { ...(ev.board as object), receipts: [] });
  if (!parsed.ok) {
    F('E_LOG_FORMAT', `log export invalid: ${parsed.error.message}`);
    return done();
  }
  const b: LogBundle = parsed.value;
  if (b.origin !== origin) {
    F('E_LOG_BINDING', `log origin ${b.origin} is not ${origin}`);
    return done();
  }
  out.receipts = embedded ?? [];
  out.read = true;
  // The bundle's own copy of the log key is self-attested; a different value means a different log.
  if (!bytesEqual(b.policy.logPublicKey, logPk)) F('E_LOG_BINDING', 'log export names a log key other than manifest bb.log_pk');

  const keys = new Keys(m, roll, ev.extraAuthorKeys ?? []);
  const mh = manifestHash(m);
  const bySeq = new Map<number, unknown>();
  for (const e of log) bySeq.set(e.seq, e.entry);
  out.records = bySeq;
  const n = b.entries.length;
  for (const s of bySeq.keys()) if (s < 1 || s >= n) F('E_LOG_BINDING', 'protocol log entry has no counterpart in the log', s);
  const redacted = new Set(b.redactions.map((r) => r.seq));
  const seen = new Set<string>();
  let controlSeq = 0;
  for (let i = 0; i < n; i++) {
    const e = b.entries[i]!;
    tree.appendLeaf(e.headerBytes);
    out.headers.push(undefined);
    out.bindings.push(undefined);
    if (e.seq !== i) {
      F('E_LOG_ORDER', `log export sequence not gapless (expected ${i}, got ${e.seq})`, i);
      continue;
    }
    const rec = i === 0 ? manifestRecord : bySeq.get(i);
    if (i > 0 && !bySeq.has(i)) {
      F('E_LOG_BINDING', 'log entry missing from the protocol log (hidden or dropped from the verified view)', i);
      continue;
    }
    let canon: Uint8Array;
    try {
      canon = jcs(rec);
    } catch {
      F('E_LOG_BINDING', 'protocol record is not canonicalisable', i);
      continue;
    }
    const bind = keys.bind(rec, i === 0);
    out.bindings[i] = bind;
    const c = checkEntry(e.headerBytes, canon, origin, (h) => bind.keys.get(H(h.author)), i);
    if (!c.ok) {
      const code: ErrorCode = c.error.code === 'QV_BOARD_BODY_DIGEST' || c.error.code === 'QV_BOARD_AUTHOR_UNRESOLVED' ? 'E_LOG_BINDING' : 'E_LOG_FORMAT';
      F(code, `entry header: ${c.error.code}: ${c.error.message}`, i);
      continue;
    }
    const h = c.value;
    if (h.bodyLen > maxBody(h.type, m.n)) F('E_LOG_FORMAT', `entry body exceeds the ${h.type} limit for ${m.n} trustees`, i);
    if (e.body === null) {
      if (!redacted.has(i)) F('E_LOG_BINDING', 'entry body missing without a recorded redaction', i);
    } else if (!bytesEqual(e.body, canon)) F('E_LOG_BINDING', 'entry body bytes differ from the canonical protocol record', i);
    if (bind.types !== undefined && !bind.types.includes(h.type)) F('E_LOG_BINDING', `entry type ${h.type} does not match its record`, i);
    const nk = nonceKey(H(h.author), h.type, H(h.authorNonce));
    if (seen.has(nk)) F('E_LOG_BINDING', 'duplicate (author, type, nonce)', i);
    seen.add(nk);
    out.headers[i] = h;
    if (bind.control === true) {
      const n = checkControl(m, mh, rec, i, F);
      if (n !== undefined) {
        const next = advanceControlSeq(controlSeq, (rec as MultiSignedRecord<ControlBody>).body);
        if (!next.ok) F(next.error, next.detail ?? 'invalid control sequence', i);
        else { controlSeq = next.value; out.notices.push(n); }
      }
    } else if (h.type === 'notice' && bind.types === undefined) {
      // X-33: a `notice` entry must carry a DKG round marker (X-22) or a control record. Anything else is a notice kind
      // this verifier cannot interpret, so it fails closed rather than being skipped (QV-18 §5.2 closed code list,
      // QV-18 REQ-006: server acceptance is never evidence).
      F('E_LOG_BINDING', 'notice entry carries no recognised notice record (unknown notice kind: fail closed)', i);
    }
    if (h.type === 'election_close' && out.closeSeq === undefined) out.closeSeq = i;
  }
  if (n === 0) F('E_LOG_FORMAT', 'log export is empty');
  if (b.treeSize !== n || (n > 0 && !bytesEqual(b.root, tree.root()))) F('E_LOG_FORMAT', 'log export tree_size/root differ from its entries');

  // Tree heads in the export.
  const bySize = new Map<number, Checkpoint>();
  const signedRoots = new Map<number, Uint8Array>();
  for (const note of new Set(b.checkpoints)) {
    const cp = signedNote(note, origin, logPk);
    if (typeof cp === 'string') {
      F('E_LOG_CHECKPOINT', `tree head rejected: ${cp}`);
      continue;
    }
    // X-26: two signed roots for one size are a fork even when both lie beyond the exported entries.
    const other = signedRoots.get(cp.size);
    if (other !== undefined && !bytesEqual(other, cp.root)) F('E_LOG_FORK', `two log-signed roots for size ${cp.size}`);
    signedRoots.set(cp.size, cp.root);
    const v = againstTree(cp, tree);
    if (v !== undefined) {
      F(v[0], `tree head: ${v[1]}`);
      continue;
    }
    // same root, merge cosignature lines (deduplicated by witnessStatus per name)
    const prev = bySize.get(cp.size);
    if (prev === undefined) bySize.set(cp.size, cp);
    else for (const l of cp.lines) prev.lines.push(l);
  }
  if (n > 0 && !bySize.has(n)) F('E_LOG_CHECKPOINT', `no log-signed tree head covers the whole log (size ${n})`);
  out.checkpoints = [...bySize.values()].sort((x, y) => x.size - y.size);

  // Views obtained elsewhere (QV-18 §9.5). Only log-signed notes are evidence (X-26).
  const judged = new Set<unknown>();
  let ignored = 0;
  for (const note of Array.isArray(ev.observed) ? ev.observed as unknown[] : []) {
    if (judged.has(note)) continue;
    judged.add(note);
    const cp = typeof note === 'string' ? logSignedHead(note, origin, logPk) : undefined;
    const v = cp && againstTree(cp, tree);
    if (cp === undefined) ignored++;
    if (v !== undefined) F(v[0], `observed tree head: ${v[1]}`);
  }
  if (ignored > 0) warnings.push(`observed tree head ignored (not evidence): ${ignored} without a valid signature of this log`);
  return done();
}

/**
 * X-31..X-33: a control/notice record whose header already verified under a coordinator key (Keys.bind). Fails closed on
 * every deviation: closed schema (QV-16 §4 rule 7), known action (QV-18 §5.2 lists the notice codes; unknown kinds are
 * never skipped), and >= m valid coordinator record signatures over sig-record(manifest_hash, "control", body) (X-3
 * coordinator-record convention, same scope as the server's control records; QV-18 REQ-052 "signed by the organizer";
 * QV-ADR-022: never the operator). A header signature alone does not authorise a notice: both must hold.
 */
function checkControl(
  m: Manifest,
  mh: Uint8Array,
  rec: unknown,
  seq: number,
  F: (code: ErrorCode, d: string, seq?: number) => void,
): NoticeRef | undefined {
  const e = checkControlRecord(rec);
  if (e !== null) {
    F('E_LOG_FORMAT', `control/notice record malformed (closed schema; a notice cannot carry a quorum, witness set or time): ${e}`, seq);
    return undefined;
  }
  const r = rec as MultiSignedRecord<ControlBody>;
  if (!Object.hasOwn(CONTROL_ENTRY, r.body.action)) {
    F('E_LOG_BINDING', `unknown notice kind '${r.body.action}': fail closed (QV-18 §5.2)`, seq);
    return undefined;
  }
  if (!verifyMultiSig(mh, r, m.coordinator.keys, m.coordinator.m)) {
    F('E_LOG_BINDING', `notice '${r.body.action}' lacks ${m.coordinator.m} valid coordinator record signature(s) (QV-18 REQ-052, QV-ADR-022)`, seq);
    return undefined;
  }
  return { seq, kind: r.body.action as NoticeKind, ...(r.body.control_seq === undefined ? {} : { control_seq: r.body.control_seq }) };
}

/** Parses a note and requires origin + log signature. Returns the reason string on failure. */
function signedNote(note: string, origin: string, logPk: Uint8Array): Checkpoint | string {
  const p = parseCheckpoint(note);
  if (!p.ok) return p.error.message;
  if (p.value.origin !== origin) return 'origin mismatch';
  if (!verifyLogSignature(p.value, logPk)) return 'log signature invalid';
  return p.value;
}

/** A log-signed head must be a prefix of the verified tree: larger = tail dropped / rollback, different root = fork. */
function againstTree(cp: Checkpoint, tree: MerkleTree): [ErrorCode, string] | undefined {
  if (cp.size > tree.size) return ['E_LOG_ROLLBACK', `ROLLBACK_DETECTED: log-signed size ${cp.size} > log size ${tree.size} (tail dropped)`];
  if (!bytesEqual(tree.root(cp.size), cp.root)) return ['E_LOG_FORK', `EQUIVOCATION: log-signed root at size ${cp.size} is not a prefix of this log`];
  return undefined;
}

// ---------------------------------------------------------------- witnesses, gating, witnessed times (X-23..X-25)

export interface PhaseSeqs {
  /** Last setup commitment that election-open binds: max(seq(dkg-final), seq(roll-commit)). */
  setupEnd: number;
  open: number;
  close: number;
  tally?: number;
}

export interface WitnessOutcome {
  status: 'pass' | 'fail' | 'not_run';
  findings: Finding[];
  caveats: string[];
  /** True iff the open/close times were checked against quorum-witnessed tree heads and passed. */
  timesWitnessed: boolean;
  /** True iff some time check failed. */
  windowFailed: boolean;
}

/**
 * X-32..X-34: report every authenticated notice/control entry; apply none of them. No notice can lower the witness quorum,
 * replace the witness set, waive a QV-18 §9.4 gate or move the QV-16 §5.14.3 close bound, because nothing in this module
 * reads a notice when evaluating those checks (the gates read only the manifest and the tree heads). What a notice can do
 * is make the verdict stricter: an extension sequenced after election-close is an attempted retroactive extension, F.
 */
function applyNotices(
  ls: LogStructure,
  seqs: PhaseSeqs | undefined,
  k: number,
  F: (code: ErrorCode, d: string, seq?: number) => void,
  caveats: string[],
  res: WitnessOutcome,
): { waived: boolean; extended: boolean } {
  let waived = false;
  let extended = false;
  const close = seqs?.close ?? ls.closeSeq;
  for (const n of ls.notices) {
    switch (n.kind) {
      case 'witness-waiver':
        // QV-18 REQ-052: "verifiers shall surface it prominently". QV-18 §9.4 lets a waiver unblock the *server's* phase
        // transition; the verifier's gates (QV-18 §9.4, §13 step 6; QV-16 App. C) have no waiver input (X-32).
        waived = true;
        caveats.push(`WITNESS WAIVER (coordinator notice, seq ${n.seq}): reported, not applied; every witness gate is still evaluated against manifest witness_quorum ${k} (QV-18 REQ-052, §9.4)`);
        break;
      case 'extension':
        extended = true;
        // QV-03 §5.5: an extension is allowed only before close_at; QV-ADR-P18-3: the election_close seq is the cutoff.
        if (close !== undefined && n.seq > close) {
          res.windowFailed = true;
          F('E_TIME_WINDOW', `extension notice after election-close (seq ${close}): a closed window cannot be extended retroactively (QV-03 §5.5, QV-ADR-P18-3)`, n.seq);
        }
        // QV-16 §5.14.3: the close bound is voting_close +/- clock_skew_s unless the manifest permits extensions via a signed
        // extension record "not defined in suite v1" (QV-16 OQ-9: none in v1).
        caveats.push(`EXTENSION notice (seq ${n.seq}): not applied; suite v1 defines no extension record, the close bound stays voting_close +/- clock_skew_s (QV-16 §5.14.3, OQ-9)`);
        break;
      case 'pause':
      case 'resume':
        // QV-03 §9 credits halted time to close_at; QV-16 §5.14.3 has no such input and QV-05 V13 is not implemented.
        extended = true;
        caveats.push(`${n.kind.toUpperCase()} control entry (seq ${n.seq}): not interpreted; it never moves voting_close (QV-16 §5.14.3; QV-03 §9 halt credit not applied)`);
        break;
      case 'invalidate':
        caveats.push(`INVALIDATE control entry (seq ${n.seq}): the coordinators declared this election invalid (QV-ADR-022); control entries are not interpreted by this verifier`);
        break;
      case 'security-notice':
        caveats.push(`SECURITY NOTICE control entry (seq ${n.seq}) (QV-ADR-022)`);
        break;
      case 'cancel':
      case 'abort':
        caveats.push(`${n.kind} control entry (seq ${n.seq}): terminal per QV-18 §5.2; not interpreted by this verifier`);
        break;
      case 'audit-close':
        break;
    }
  }
  return { waived, extended };
}

export interface WitnessedHeads {
  /** The heads that carry the quorum, by ascending size, each with the earliest valid time of every witness counted there. */
  heads: ReadonlyMap<Checkpoint, ReadonlyMap<string, number>>;
  /** Witnesses that count at no head, because their signed times decrease as the tree grows. */
  excluded: string[];
}

/**
 * X-29: the one rule for which tree heads of a verified structure are witnessed under a trusted policy (`witnessAnchors`
 * plus the manifest quorum). A witness whose times go backwards is at fault itself and counts nowhere, so it can neither
 * help to reach a quorum nor make a log fail that has a spare witness. When exactly the quorum cosigned, there is none.
 */
export function witnessedHeads(ls: Pick<LogStructure, 'checkpoints'>, policy: WitnessPolicy): WitnessedHeads {
  const excluded = nonMonotoneWitnesses(ls.checkpoints, policy);
  const counted = { ...policy, witnesses: policy.witnesses.filter((w) => !excluded.includes(w.name)) };
  const heads = new Map<Checkpoint, ReadonlyMap<string, number>>();
  for (const cp of ls.checkpoints) {
    const s = witnessStatus(cp, counted);
    if (s.witnessed) heads.set(cp, s.valid);
  }
  return { heads, excluded };
}

export function verifyWitnessing(m: Manifest, ls: LogStructure, ev: LogEvidence, seqs: PhaseSeqs | undefined,
  requirements: { requireClosedSnapshot?: boolean } = {}, findings: Finding[] = []): WitnessOutcome {
  const caveats: string[] = [];
  const res: WitnessOutcome = { status: 'not_run', findings, caveats, timesWitnessed: false, windowFailed: false };
  const F = (code: ErrorCode, d: string, seq?: number, cls: FindingClass = 'F'): void => void findings.push(fnd(code, d, seq, cls));
  // X-32: the threshold is the hash-pinned manifest's, always (QV-18 REQ-020: "witnessed status from manifest only").
  // Nothing below reads a notice: notices are evaluated first and only ever add findings/caveats.
  const k = m.bb.witness_quorum;
  const { waived, extended } = applyNotices(ls, seqs, k, F, caveats, res);
  const gateNote = waived ? ' (a witness_waiver notice never relaxes this gate: X-32)' : '';
  const closeNote = extended ? ' (extension/pause notices never move voting_close: X-32)' : '';
  const { anchors, source } = witnessAnchors(m, ev.witnesses);
  if (source === 'none' && ev.witnesses !== undefined && !(Array.isArray(ev.witnesses) && ev.witnesses.length === 0)) {
    F('E_LOG_WITNESS', 'caller witness list invalid');
    res.status = 'fail';
  }
  if (k === 0) {
    caveats.push('NOT WITNESSED: manifest witness_quorum = 0 (QV-18 REQ-023); tree heads and election times are operator-attested only');
    return res;
  }
  if (source === 'caller') caveats.push('witness keys supplied by the verifier caller (manifest lists none)');
  if (m.bb.witnesses !== undefined && ev.witnesses?.length) caveats.push('caller witness keys ignored: the manifest lists its witnesses');
  // Too few keys leave every gate below unmet as well, and the times unwitnessed.
  let failed = anchors.length < k;
  if (failed) F('E_LOG_WITNESS', `witness_quorum ${k} cannot be met: ${anchors.length} trusted witness key(s)${gateNote}`);
  // Per-witness monotone timestamps over increasing tree sizes (QV-18 §9.6 witness_conflict): the witness is named, not the log.
  const { heads, excluded } = witnessedHeads(ls, { witnesses: anchors, quorum: k, noneAcknowledged: false });
  for (const w of excluded) F('E_LOG_WITNESS', `witness ${w}: cosignature timestamps not monotone in tree size; witness excluded`, undefined, 'ALARM');
  const witnessed = (cp: Checkpoint): boolean => heads.has(cp);
  const latest = ls.checkpoints.at(-1);
  if (latest === undefined || latest.size !== ls.tree.size || !witnessed(latest)) caveats.push('NOT WITNESSED: the latest tree head lacks witness quorum');
  if (seqs === undefined) { // phases unknown (earlier failure): gating not evaluated
    if (failed) res.status = 'fail';
    return res;
  }
  // Unsigned draft comparison also needs a witnessed closed ballot set, without inventing a tally entry.
  const requireClosed = seqs.tally !== undefined || requirements.requireClosedSnapshot === true;
  const inRange = (lo: number, hi: number): Checkpoint | undefined => ls.checkpoints.find((c) => c.size >= lo && c.size <= hi && witnessed(c));
  // QV-18 §9.4: election-open only after a quorum-witnessed head covering every setup commitment it binds, and not the open itself.
  if (inRange(seqs.setupEnd + 1, seqs.open) === undefined) {
    failed = true;
    F('E_LOG_WITNESS', `no quorum-witnessed tree head of size in [${seqs.setupEnd + 1}, ${seqs.open}] before election-open${gateNote}`, seqs.open);
  }
  // QV-18 §9.4: the final ballot set (size >= seq(close)) witnessed before the tally record.
  if (seqs.tally !== undefined) {
    if (inRange(seqs.close, seqs.tally) === undefined) {
      failed = true;
      F('E_LOG_WITNESS', `no quorum-witnessed tree head of size in [${seqs.close}, ${seqs.tally}] between close and tally${gateNote}`, seqs.tally);
    }
    if (inRange(seqs.tally + 1, Number.MAX_SAFE_INTEGER) === undefined) caveats.push('NOT WITNESSED: tally record');
  } else if (inRange(seqs.close, Number.MAX_SAFE_INTEGER) === undefined) {
    if (requireClosed) {
      failed = true;
      F('E_LOG_WITNESS', `no quorum-witnessed tree head covers the final ballot set for this closed snapshot${gateNote}`, seqs.close);
    } else caveats.push('NOT WITNESSED: final ballot set (no tally yet)');
  }

  // QV-16 §5.14.3 witnessed times: earliest quorum-witnessed head covering the marker; >= k of its cosignature
  // timestamps must satisfy the bound (X-25).
  const openMs = validTs(m.voting_open);
  const closeMs = validTs(m.voting_close);
  const skew = m.clock_skew_s;
  const covering = (seq: number): Checkpoint | undefined => inRange(seq + 1, Number.MAX_SAFE_INTEGER);
  const agree = (cp: Checkpoint, okTs: (ts: number) => boolean): boolean =>
    [...(heads.get(cp)?.values() ?? [])].filter(okTs).length >= k;
  let timesOk = openMs !== null && closeMs !== null;
  const o = covering(seqs.open);
  if (o === undefined || openMs === null) {
    timesOk = false;
    if (requireClosed) {
      failed = true;
      res.windowFailed = true;
      F('E_TIME_WINDOW', 'no quorum-witnessed tree head covers election-open', seqs.open);
    }
  } else if (!agree(o, (ts) => ts >= openMs / 1000 - skew)) {
    timesOk = false;
    res.windowFailed = true;
    failed = true;
    F('E_TIME_WINDOW', 'election-open witnessed before voting_open - clock_skew_s', seqs.open);
  }
  const c = covering(seqs.close);
  if (c === undefined || closeMs === null) {
    timesOk = false;
    if (requireClosed) {
      failed = true;
      res.windowFailed = true;
      F('E_TIME_WINDOW', 'no quorum-witnessed tree head covers election-close', seqs.close);
    }
  } else if (!agree(c, (ts) => ts >= closeMs / 1000 - skew && ts <= closeMs / 1000 + skew)) {
    timesOk = false;
    res.windowFailed = true;
    failed = true;
    F('E_TIME_WINDOW', `election-close not witnessed within voting_close +/- clock_skew_s (early close or late cutoff)${closeNote}`, seqs.close);
  }
  res.timesWitnessed = timesOk;
  res.status = failed ? 'fail' : 'pass';
  return res;
}

// ---------------------------------------------------------------- receipts (X-27, X-28)

export interface ReceiptOutcome {
  status: 'pass' | 'fail' | 'not_run';
  findings: Finding[];
}

/** Why an honoured promise is still not a well-formed receipt (closed schema, QV-16 §5.5 rule 7; QV-18 §7.1). */
function receiptFault(raw: Record<string, unknown>, logPk: Uint8Array): string | undefined {
  const inc = raw['inclusion'];
  if (!only(raw, ['origin', 'seq', 'leaf_hash', 'sequenced_at', 'checkpoint_deadline', 'promise_sig', 'inclusion'])
    || ('inclusion' in raw && !(isObj(inc) && only(inc, ['tree_size', 'path', 'checkpoint_note'])))) return 'receipt has unknown or malformed members';
  const full = receiptFromJson(raw);
  const v = full.ok ? verifyReceipt(full.value, logPk) : full;
  return v.ok ? undefined : v.error.message;
}

/**
 * QV-34 `chk.receipts.sample` / QV-05 G-V2. Each claim: the promise is signed by the log key; the promised leaf is the
 * log's leaf at that seq (else broken promise: dropped/replaced entry, e.g. a silently dropped revote); the receipt's own
 * log-signed tree head is a prefix of the log (else split view / rollback); the deadline and the inclusion proof are right;
 * the entry is the claimant's own voter envelope (else clash: the server handed the voter a receipt for someone else's
 * ballot). The order matters: everything after the promise signature that the log key did not sign (inclusion path, sizes,
 * extra members, the claim around the receipt) is judged only after the signed evidence, so it can never hide it (X-27).
 * `ballotCodeAt(seq)` returns the ballot code (hex) of the voter envelope at seq, when known.
 */
export function verifyReceiptClaims(
  ls: LogStructure,
  claims: readonly ReceiptClaim[],
  ballotCodeAt: (seq: number) => string | undefined,
  findings: Finding[] = [],
): ReceiptOutcome {
  // Without a readable export there is nothing to hold a promise against; the export itself already failed.
  if (!ls.read || (claims.length === 0 && ls.receipts.length === 0)) return { status: 'not_run', findings };
  let failed = false;
  const F = (code: ErrorCode, d: string, seq: number | undefined, cls: FindingClass): void => {
    failed = true;
    findings.push(fnd(code, d, seq, cls));
  };
  const holders = new Map<number, string>();
  const judge = (raw: unknown, claim: Record<string, unknown>, embedded: boolean): void => {
    const p = promiseFromJson(raw);
    if (!isObj(raw) || !p.ok) {
      // Not evidence of anything: fails the named check, does not flip the verdict (X-27).
      F('E_LOG_RECEIPT', 'receipt malformed', undefined, 'I');
      return;
    }
    const rc = p.value;
    if (rc.origin !== ls.origin || !verifyPromise(rc, ls.logPk)) {
      F('E_LOG_RECEIPT', `receipt does not verify under the election log key: ${rc.origin !== ls.origin ? 'origin mismatch' : 'promise signature invalid'}`, rc.seq, 'I');
      return;
    }
    // From here the receipt is a valid log-key promise: anything the log fails to honour is conclusive (F).
    const lh = rc.seq < ls.tree.size ? ls.tree.leafHash(rc.seq) : undefined;
    if (lh === undefined) {
      F('E_LOG_RECEIPT', `broken promise: receipt for seq ${rc.seq} but the log has ${ls.tree.size} entries (tail dropped)`, rc.seq, 'F');
      return;
    }
    if (!bytesEqual(lh, rc.leafHash)) {
      F('E_LOG_RECEIPT', 'broken promise: the log holds a different entry at the receipt seq (dropped or replaced)', rc.seq, 'F');
      return;
    }
    const note = isObj(raw['inclusion']) ? raw['inclusion']['checkpoint_note'] : undefined;
    const head = typeof note === 'string' ? logSignedHead(note, ls.origin, ls.logPk) : undefined;
    const bad = head === undefined ? undefined : againstTree(head, ls.tree);
    if (bad !== undefined) {
      F(bad[0], `receipt tree head: ${bad[1]}`, rc.seq, 'F');
      return;
    }
    const { voter, code } = claim;
    const fault = receiptFault(raw, ls.logPk) ?? (!only(claim, ['receipt', 'voter', 'code']) ? 'claim has unknown members'
      : voter === undefined && !embedded ? 'the claim names no voter' : undefined);
    if (fault !== undefined) F('E_LOG_RECEIPT', fault, rc.seq, 'I');
    // Voter binding (clash, R-01 §11.2 #4). Not provable to third parties (anyone can fetch any receipt): ALARM (X-28).
    if (voter !== undefined) {
      const h = ls.headers[rc.seq];
      const bind = ls.bindings[rc.seq];
      const ownKid = hex32(voter) ? kidOf(hexToBytes(voter)) : '';
      if (h === undefined || bind?.voter === undefined || bind.voter !== voter || H(h.author) !== ownKid) {
        F('E_LOG_RECEIPT_CLASH', 'receipt names an entry that is not this voter\'s ballot', rc.seq, 'ALARM');
        return;
      }
    }
    if (code !== undefined && ballotCodeAt(rc.seq) !== code) {
      F('E_LOG_RECEIPT_CLASH', 'ballot code at the receipt seq differs from the code the voter recorded', rc.seq, 'ALARM');
      return;
    }
    if (typeof voter !== 'string') return;
    const prev = holders.get(rc.seq);
    if (prev !== undefined && prev !== voter) {
      F('E_LOG_RECEIPT_CLASH', 'two voters hold receipts for the same entry', rc.seq, 'ALARM');
      return;
    }
    holders.set(rc.seq, voter);
  };
  const sample = (s: unknown, embedded: boolean): void => {
    // A bare receipt is judged like a claim that names no holder.
    if (!isObj(s) || !('receipt' in s)) return judge(s, { receipt: s }, embedded);
    judge(s['receipt'], s, embedded);
    // The object around a receipt can carry a signed promise too. Neither of the two can discard the other.
    const own = promiseFromJson(s);
    if (own.ok && own.value.origin === ls.origin && verifyPromise(own.value, ls.logPk)) judge(s, { receipt: s }, embedded);
  };
  for (const s of ls.receipts) sample(s, true);
  for (const s of claims) sample(s, false);
  return { status: failed ? 'fail' : 'pass', findings };
}

// ---------------------------------------------------------------- voter-side receipt chain (QV-05 §4.3, QV-18 §7)

export interface ReceiptChainInput {
  /** Manifest body the voter verified against the out-of-band hash. */
  manifest: Manifest;
  /** Board receipt JSON; must carry an inclusion proof. */
  receipt: unknown;
  /** The voter's own entry header bytes (LeafBytes), kept by the client at submission. */
  header?: Uint8Array;
  /** Voter key (hex) expected as the entry author. */
  voter?: Hex;
  /** A later (e.g. final) log-signed tree head. */
  latest: string;
  /** RFC 9162 consistency proof (base64 std hashes) from the receipt's tree size to `latest`'s size. */
  consistency: readonly string[];
  /** Witness anchors when the manifest lists none (X-23). */
  witnesses?: WitnessAnchor[];
}

/**
 * Recorded-as-cast check a voter client runs after close: receipt promise + inclusion to a log-signed head, the leaf is
 * the voter's own header, and the later head is an append-only extension of the receipt's head (consistency proof).
 * When `witness_quorum > 0` the later head must carry the quorum (split-view defence). Fail closed on every step.
 */
export function verifyReceiptChain(i: ReceiptChainInput): Result<{ seq: number; size: number; witnessed: boolean }> {
  try {
    const m = i.manifest;
    const origin = logOrigin(m);
    if (m.bb.log_id !== expectedLogId(origin)) return err('E_LOG_BINDING', 'bb.log_id does not bind the log origin');
    const logPk = hexToBytes(m.bb.log_pk, 32);
    const r = receiptFromJson(i.receipt);
    if (!r.ok) return err('E_LOG_RECEIPT', 'receipt malformed');
    const rc = r.value;
    if (rc.origin !== origin) return err('E_LOG_RECEIPT', 'receipt is for another log');
    const v = verifyReceipt(rc, logPk);
    if (!v.ok) return err('E_LOG_RECEIPT', v.error.message);
    if (rc.inclusion === undefined) return err('E_LOG_RECEIPT', 'receipt carries no inclusion proof yet');
    if (i.header !== undefined) {
      if (!bytesEqual(hashLeaf(i.header), rc.leafHash)) return err('E_LOG_RECEIPT_CLASH', 'receipt leaf is not this entry');
      const d = decodeHeader(i.header);
      if (!d.ok || d.value.origin !== origin) return err('E_LOG_RECEIPT_CLASH', 'entry header invalid for this log');
      if (i.voter !== undefined && (!hex32(i.voter) || H(d.value.author) !== kidOf(hexToBytes(i.voter)))) {
        return err('E_LOG_RECEIPT_CLASH', 'entry author is not this voter');
      }
    } else if (i.voter !== undefined) return err('E_LOG_RECEIPT_CLASH', 'voter binding needs the entry header');
    const cp = signedNote(i.latest, origin, logPk);
    if (typeof cp === 'string') return err('E_LOG_CHECKPOINT', `later tree head: ${cp}`);
    const first = parseCheckpoint(rc.inclusion.checkpointNote);
    if (!first.ok) return err('E_LOG_RECEIPT', 'receipt tree head malformed');
    if (cp.size < first.value.size) return err('E_LOG_ROLLBACK', 'ROLLBACK_DETECTED: later tree head is smaller than the receipt head');
    const proof = i.consistency.map((p) => (typeof p === 'string' ? unb64(p) : undefined));
    if (proof.some((p) => p === undefined)) return err('E_LOG_FORK', 'consistency proof malformed');
    if (!verifyConsistency(first.value.size, cp.size, first.value.root, cp.root, proof as Uint8Array[])) {
      return err('E_LOG_FORK', 'EQUIVOCATION_SUSPECTED: later head is not an extension of the receipt head');
    }
    const k = m.bb.witness_quorum;
    let witnessed = false;
    if (k > 0) {
      const { anchors } = witnessAnchors(m, i.witnesses);
      if (anchors.length < k) return err('E_LOG_WITNESS', 'witness quorum cannot be met with trusted keys');
      // X-29: a witness whose time decreases from the receipt head to this one counts for nothing.
      witnessed = witnessedHeads({ checkpoints: [first.value, cp] }, { witnesses: anchors, quorum: k, noneAcknowledged: false }).heads.has(cp);
      if (!witnessed) return err('E_LOG_WITNESS', 'later tree head lacks witness quorum (split view not excluded)');
    }
    return ok({ seq: rc.seq, size: cp.size, witnessed });
  } catch {
    return err('E_LOG_RECEIPT', 'receipt chain input malformed');
  }
}
