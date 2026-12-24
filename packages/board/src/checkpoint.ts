// C2SP tlog-checkpoint / signed-note / tlog-cosignature (QV-18 §8, §9.3).
import { ed25519Sign, ed25519Verify, sha256 } from '@quietvote/crypto';
import { b64, bytesEqual, concat, u64be, unb64, utf8 } from './bytes.ts';
import { err, ok, type Result } from './errors.ts';

const DASH = '— ';
const ALG_ED25519 = 0x01;
const ALG_COSIG_ED25519 = 0x04;

export interface SigLine {
  name: string;
  keyHash: Uint8Array;
  sig: Uint8Array;
}

export interface Checkpoint {
  origin: string;
  size: number;
  root: Uint8Array;
  /** The signed text: "origin\nsize\nroot_b64\n". */
  text: string;
  lines: SigLine[];
}

export function checkpointText(origin: string, size: number, root: Uint8Array): string {
  return `${origin}\n${size}\n${b64(root)}\n`;
}

/** SHA-256(name || "\n" || type || pk)[:4] */
export function keyHash(name: string, type: number, pk: Uint8Array): Uint8Array {
  return sha256(concat(utf8(name + '\n'), new Uint8Array([type]), pk)).slice(0, 4);
}

function sigLine(name: string, payload: Uint8Array): string {
  return `${DASH}${name} ${b64(payload)}\n`;
}

/** Sign a checkpoint with the log key; returns the full note. */
export function signCheckpoint(origin: string, size: number, root: Uint8Array, secretKey: Uint8Array, publicKey: Uint8Array): string {
  const text = checkpointText(origin, size, root);
  const sig = ed25519Sign(secretKey, utf8(text));
  return `${text}\n${sigLine(origin, concat(keyHash(origin, ALG_ED25519, publicKey), sig))}`;
}

function cosigMessage(ts: number, text: string): Uint8Array {
  return utf8(`cosignature/v1\ntime ${ts}\n${text}`);
}

/** Produce a witness cosignature line (type 0x04) for a note's text. */
export function cosignLine(witnessName: string, secretKey: Uint8Array, publicKey: Uint8Array, text: string, timestamp: number): string {
  const sig = ed25519Sign(secretKey, cosigMessage(timestamp, text));
  return sigLine(witnessName, concat(keyHash(witnessName, ALG_COSIG_ED25519, publicKey), u64be(timestamp), sig));
}

/** Append cosignature line(s) to a stored note. */
export function addCosignatures(note: string, lines: readonly string[]): string {
  return note + lines.join('');
}

/** C2SP signed-note key name: no Unicode space (White_Space, so not JavaScript's `\s`, which adds U+FEFF and lacks U+0085), no plus. */
const NAME_RE = /^[^\p{White_Space}+]+$/u;
/** C2SP signed-note: valid UTF-8 (a lone surrogate has no encoding), no control character below U+0020 other than newline. */
const NOT_NOTE_TEXT = /[\u0000-\u0009\u000b-\u001f]|\p{Surrogate}/u;

/** A name a trusted cosigner may have (C2SP tlog-cosignature): a key name of at most 255 bytes. */
export function isCosignerName(name: string): boolean {
  return NAME_RE.test(name) && !NOT_NOTE_TEXT.test(name) && utf8(name).length <= 255;
}

function parseLine(line: string): SigLine | undefined {
  const sp = line.lastIndexOf(' ');
  const name = line.slice(DASH.length, sp);
  const raw = line.startsWith(DASH) ? unb64(line.slice(sp + 1)) : undefined;
  return raw && raw.length >= 5 && NAME_RE.test(name) ? { name, keyHash: raw.slice(0, 4), sig: raw.slice(4) } : undefined;
}

/** Strict parse of a whole note: its text and >=1 signature line, none of them malformed. */
export function parseCheckpoint(note: string): Result<Checkpoint> {
  if (NOT_NOTE_TEXT.test(note)) return err('QV_BOARD_BAD_CHECKPOINT', 'control character or invalid Unicode in note');
  const cut = note.indexOf('\n\n');
  if (cut < 0 || !note.endsWith('\n')) return err('QV_BOARD_BAD_CHECKPOINT', 'malformed note');
  const text = note.slice(0, cut + 1);
  const t = text.split('\n');
  if (t.length !== 4) return err('QV_BOARD_BAD_CHECKPOINT', 'checkpoint must have exactly 3 text lines');
  const [origin, sizeS, rootS] = t as [string, string, string, string];
  if (!/^(0|[1-9][0-9]{0,15})$/.test(sizeS)) return err('QV_BOARD_BAD_CHECKPOINT', 'bad size');
  const size = Number(sizeS);
  const root = unb64(rootS);
  if (!Number.isSafeInteger(size) || !root || root.length !== 32) return err('QV_BOARD_BAD_CHECKPOINT', 'bad root');
  if (origin.length === 0) return err('QV_BOARD_BAD_CHECKPOINT', 'empty origin');
  const parts = note.slice(cut + 2).split('\n');
  if (parts.pop() !== '' || parts.length === 0) return err('QV_BOARD_BAD_CHECKPOINT', 'no signature lines');
  const lines: SigLine[] = [];
  for (const p of parts) {
    const line = parseLine(p);
    if (line === undefined) return err('QV_BOARD_BAD_CHECKPOINT', 'bad signature line');
    lines.push(line);
  }
  return ok({ origin, size, root, text, lines });
}

/** The first valid log-key signature line. Whatever cannot be one costs no curve operation, and a repeated one costs one. */
function logLine(cp: Checkpoint, logPublicKey: Uint8Array): SigLine | undefined {
  const kh = keyHash(cp.origin, ALG_ED25519, logPublicKey);
  const own = cp.lines.filter((l) => l.name === cp.origin && l.sig.length === 64 && bytesEqual(l.keyHash, kh));
  return [...new Map(own.map((l) => [l.sig.join(), l])).values()].find((l) => ed25519Verify(logPublicKey, l.sig, utf8(cp.text)));
}

/** True iff a valid log-key signature over the text is present. */
export function verifyLogSignature(cp: Checkpoint, logPublicKey: Uint8Array): boolean {
  return logLine(cp, logPublicKey) !== undefined;
}

/**
 * The log-signed head inside a note, for a caller that looks for evidence against the log. Only the text and one valid
 * log signature line count. Whoever relayed the note can add or change other lines, so none of them may discard the head.
 * The result carries the log line only; cosignatures need the strict parseCheckpoint of the whole note. Total, and linear
 * in the size of the note: the text is judged once, with every line that could be the log's.
 */
export function logSignedHead(note: string, origin: string, logPublicKey: Uint8Array): Checkpoint | undefined {
  const cut = note.indexOf('\n\n') + 2;
  const lines = note.slice(cut).split('\n').filter((p) => p.startsWith(`${DASH}${origin} `) && parseLine(p));
  const cp = parseCheckpoint(`${note.slice(0, cut)}${lines.join('\n')}\n`);
  const line = cp.ok && cp.value.origin === origin ? logLine(cp.value, logPublicKey) : undefined;
  return cp.ok && line ? { ...cp.value, lines: [line] } : undefined;
}

export interface PolicyWitness {
  name: string;
  /** 'ed25519' (tlog-cosignature 0x04) is verified; 'mldsa44' (0x06) is recognised but unsupported. */
  alg: 'ed25519' | 'mldsa44';
  publicKey: Uint8Array;
}

export interface WitnessPolicy {
  witnesses: PolicyWitness[];
  quorum: number;
  noneAcknowledged: boolean;
}

export interface WitnessStatus {
  /** policy witness name -> earliest valid cosignature timestamp (distinct keys). */
  valid: Map<string, number>;
  /** names of lines that did not verify or are not in the policy. */
  nonPolicy: string[];
  unsupported: string[];
  witnessed: boolean;
}

/** Counts valid cosignatures from distinct policy witnesses. `maxTimestamp` rejects future-dated cosigs (online use). */
export function witnessStatus(cp: Checkpoint, policy: WitnessPolicy, maxTimestamp?: number): WitnessStatus {
  const { signed, nonPolicy, unsupported } = observer(policy, maxTimestamp)(cp);
  const valid = new Map<string, number>();
  for (const [name, ts] of signed) valid.set(name, Math.min(ts, valid.get(name) ?? ts));
  return { valid, nonPolicy, unsupported, witnessed: policy.quorum >= 1 && valid.size >= policy.quorum };
}

/**
 * Policy witnesses that signed a smaller tree later than a larger one. QV-18 §9.6 calls that the witness's own fault, so
 * callers leave it out of every quorum instead of blaming the log (protocol X-29). A log can then still miss its quorum,
 * unless its policy names a spare witness. Note order, line order and repeated cosignatures of one size decide nothing.
 */
export function nonMonotoneWitnesses(checkpoints: readonly Checkpoint[], policy: WitnessPolicy): string[] {
  const observe = observer(policy);
  /** Per witness: the size read last, its latest time so far, and its latest time at any smaller size. */
  const seen = new Map<string, { size: number; latest: number; before: number }>();
  const bad = new Set<string>();
  for (const cp of [...checkpoints].sort((a, b) => a.size - b.size)) {
    for (const [name, ts] of observe(cp).signed) {
      const s = seen.get(name) ?? { size: cp.size, latest: 0, before: 0 };
      if (s.size < cp.size) s.before = s.latest;
      if (ts < s.before) bad.add(name);
      seen.set(name, { size: cp.size, latest: Math.max(s.latest, ts), before: s.before });
    }
  }
  return [...bad].sort();
}

/** Reads cosignatures under one policy, whatever their order. The same signature over the same text is verified once. */
function observer(policy: WitnessPolicy, maxTimestamp = Infinity): (cp: Checkpoint) => { signed: [name: string, time: number][]; nonPolicy: string[]; unsupported: string[] } {
  /** Note text -> line -> its signed time, NaN when the cosignature is not valid. */
  const checked = new Map<string, Map<string, number>>();
  return (cp) => {
    const known = checked.get(cp.text) ?? new Map<string, number>();
    checked.set(cp.text, known);
    const signed: [string, number][] = [];
    const keyOwner = new Map<string, string>(); // distinct *keys*: one key listed under two names counts once
    const nonPolicy: string[] = [];
    const unsupported: string[] = [];
    for (const l of cp.lines) {
      if (l.name === cp.origin) continue;
      const t = policy.witnesses.find((w) => w.name === l.name);
      if (t && t.alg !== 'ed25519') {
        unsupported.push(l.name);
        continue;
      }
      let ts = NaN;
      if (t && l.sig.length === 72 && bytesEqual(l.keyHash, keyHash(t.name, ALG_COSIG_ED25519, t.publicKey))) {
        const id = `${l.name} ${l.sig.join()}`;
        ts = known.get(id) ?? Number(new DataView(l.sig.buffer, l.sig.byteOffset, 8).getBigUint64(0));
        if (!known.has(id) && !(Number.isSafeInteger(ts) && ed25519Verify(t.publicKey, l.sig.slice(8), cosigMessage(ts, cp.text)))) ts = NaN;
        known.set(id, ts);
      }
      const key = String(t?.publicKey);
      const owner = keyOwner.get(key);
      if (t && ts <= maxTimestamp && (owner ?? l.name) === l.name) {
        keyOwner.set(key, l.name);
        signed.push([l.name, ts]);
      } else if (owner !== l.name) nonPolicy.push(l.name);
    }
    return { signed, nonPolicy, unsupported };
  };
}
