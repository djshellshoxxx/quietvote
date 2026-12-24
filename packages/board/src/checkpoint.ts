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

/** The signed text on its own: exactly 3 lines (no extensions), canonical size and root. */
function parseText(text: string): Result<Omit<Checkpoint, 'lines'>> {
  const t = text.split('\n');
  if (t.length !== 4 || t[3] !== '') return err('QV_BOARD_BAD_CHECKPOINT', 'checkpoint must have exactly 3 text lines');
  const [origin, sizeS, rootS] = t as [string, string, string, string];
  if (!/^(0|[1-9][0-9]{0,15})$/.test(sizeS)) return err('QV_BOARD_BAD_CHECKPOINT', 'bad size');
  const size = Number(sizeS);
  const root = unb64(rootS);
  if (!Number.isSafeInteger(size) || !root || root.length !== 32) return err('QV_BOARD_BAD_CHECKPOINT', 'bad root');
  if (origin.length === 0) return err('QV_BOARD_BAD_CHECKPOINT', 'empty origin');
  return ok({ origin, size, root, text });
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
  const head = parseText(note.slice(0, cut + 1));
  if (!head.ok) return head;
  const parts = note.slice(cut + 2).split('\n');
  if (parts.pop() !== '' || parts.length === 0) return err('QV_BOARD_BAD_CHECKPOINT', 'no signature lines');
  const lines: SigLine[] = [];
  for (const p of parts) {
    const line = parseLine(p);
    if (line === undefined) return err('QV_BOARD_BAD_CHECKPOINT', 'bad signature line');
    lines.push(line);
  }
  return ok({ ...head.value, lines });
}

/** The first valid log-key signature line. Whatever cannot be one costs no curve operation, and a repeated one costs one. */
function logLine(cp: Checkpoint, logPublicKey: Uint8Array): SigLine | undefined {
  const kh = keyHash(cp.origin, ALG_ED25519, logPublicKey);
  const tried = new Set<string>();
  return cp.lines.find((l) => {
    if (l.name !== cp.origin || l.sig.length !== 64 || !bytesEqual(l.keyHash, kh)) return false;
    const id = l.sig.join();
    if (tried.has(id)) return false;
    tried.add(id);
    return ed25519Verify(logPublicKey, l.sig, utf8(cp.text));
  });
}

/** True iff a valid log-key signature over the text is present. */
export function verifyLogSignature(cp: Checkpoint, logPublicKey: Uint8Array): boolean {
  return logLine(cp, logPublicKey) !== undefined;
}

/**
 * The log-signed head inside a note, for a caller that looks for evidence against the log. Only the text and one valid
 * log signature line count. Whoever relayed the note can add or change other lines, so none of them may discard the head.
 * The result carries the log line only; cosignatures need the strict parseCheckpoint of the whole note. Total, and linear
 * in the size of the note: the text is judged once, before any line.
 */
export function logSignedHead(note: string, origin: string, logPublicKey: Uint8Array): Checkpoint | undefined {
  const cut = note.indexOf('\n\n');
  const head = cut < 0 ? undefined : parseText(note.slice(0, cut + 1));
  if (!head?.ok || head.value.origin !== origin || NOT_NOTE_TEXT.test(origin)) return undefined;
  const lines: SigLine[] = [];
  for (const p of note.slice(cut + 2).split('\n')) {
    const line = p.startsWith(`${DASH}${origin} `) ? parseLine(p) : undefined;
    if (line !== undefined) lines.push(line);
  }
  const line = logLine({ ...head.value, lines }, logPublicKey);
  return line && { ...head.value, lines: [line] };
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
  const { times, nonPolicy, unsupported } = observer(policy, maxTimestamp)(cp);
  const valid = new Map([...times].map(([name, t]) => [name, t.first]));
  const witnessed = policy.quorum >= 1 && valid.size >= policy.quorum;
  return { valid, nonPolicy, unsupported, witnessed };
}

/**
 * Policy witnesses that signed a smaller tree later than a larger one. QV-18 §9.6 calls that the witness's own fault, so
 * callers leave it out of every quorum instead of blaming the log (protocol X-29). A log can then still miss its quorum,
 * unless its policy names a spare witness. Note order, line order and repeated cosignatures of one size decide nothing.
 */
export function nonMonotoneWitnesses(checkpoints: readonly Checkpoint[], policy: WitnessPolicy): string[] {
  const observe = observer(policy);
  const sizes = new Map<number, Times>();
  for (const cp of checkpoints) {
    const at = sizes.get(cp.size) ?? new Map<string, Span>();
    for (const [name, t] of observe(cp).times) widen(at, name, t);
    sizes.set(cp.size, at);
  }
  const latest = new Map<string, number>();
  const bad = new Set<string>();
  for (const [, at] of [...sizes].sort(([a], [b]) => a - b)) {
    for (const [name, t] of at) {
      const before = latest.get(name) ?? 0;
      if (t.first < before) bad.add(name);
      latest.set(name, Math.max(before, t.last));
    }
  }
  return [...bad].sort();
}

interface Span { first: number; last: number }
/** First and last valid cosignature time per policy witness. */
type Times = Map<string, Span>;

function widen(times: Times, name: string, t: Span): void {
  const s = times.get(name);
  times.set(name, s === undefined ? t : { first: Math.min(s.first, t.first), last: Math.max(s.last, t.last) });
}

/** Reads cosignatures under one policy, whatever their order. The same signature over the same text is verified once. */
function observer(policy: WitnessPolicy, maxTimestamp = Infinity): (cp: Checkpoint) => { times: Times; nonPolicy: string[]; unsupported: string[] } {
  const trusted = new Map<string, { w: PolicyWitness; keyId: Uint8Array | undefined; key: string }>();
  for (const w of policy.witnesses) {
    const keyId = w.alg === 'ed25519' ? keyHash(w.name, ALG_COSIG_ED25519, w.publicKey) : undefined;
    if (!trusted.has(w.name)) trusted.set(w.name, { w, keyId, key: String(w.publicKey) });
  }
  const checked = new Map<string, Map<string, number | undefined>>();
  /** The signed time, or undefined when the cosignature is not valid. */
  const timeOf = (text: string, l: SigLine, publicKey: Uint8Array): number | undefined => {
    const known = checked.get(text) ?? new Map<string, number | undefined>();
    checked.set(text, known);
    const id = `${l.name} ${l.sig.join()}`;
    if (!known.has(id)) {
      const ts = Number(new DataView(l.sig.buffer, l.sig.byteOffset, 8).getBigUint64(0));
      known.set(id, Number.isSafeInteger(ts) && ed25519Verify(publicKey, l.sig.slice(8), cosigMessage(ts, text)) ? ts : undefined);
    }
    return known.get(id);
  };
  return (cp) => {
    const times: Times = new Map();
    const keyOwner = new Map<string, string>(); // distinct *keys*: one key listed under two names counts once
    const nonPolicy: string[] = [];
    const unsupported: string[] = [];
    for (const l of cp.lines) {
      if (l.name === cp.origin) continue;
      const t = trusted.get(l.name);
      if (t !== undefined && t.keyId === undefined) {
        unsupported.push(l.name);
        continue;
      }
      const ts = t?.keyId && l.sig.length === 72 && bytesEqual(l.keyHash, t.keyId) ? timeOf(cp.text, l, t.w.publicKey) : undefined;
      if (t === undefined || ts === undefined || ts > maxTimestamp || (keyOwner.get(t.key) ?? l.name) !== l.name) {
        if (!times.has(l.name)) nonPolicy.push(l.name);
        continue;
      }
      keyOwner.set(t.key, l.name);
      widen(times, l.name, { first: ts, last: ts });
    }
    return { times, nonPolicy, unsupported };
  };
}
