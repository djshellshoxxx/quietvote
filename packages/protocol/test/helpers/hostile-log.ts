// Hostile log and receipt input that the frozen log-layer vectors do not cover. One table, two readers:
// test/hostile-log.test.ts runs it on the TypeScript verifier, scripts/compare-verifiers.ts on both verifiers.
// The cases start from the public log-layer fixtures; the fixture log key (a test key) signs what an operator could sign.
import { readFileSync } from 'node:fs';
import { bytesToHex, ed25519Sign, jcs, sha256, utf8, type Ed25519Keypair } from '@quietvote/crypto';
import {
  MerkleTree, authorKeyId, b64, b64u, bodyDigest, cosignLine, encodeHeader, promiseMessage, receiptToJson, signCheckpoint, signPromise,
  signedBytes, unb64, unb64u, type EntryHeader, type ReceiptJson,
} from '@quietvote/board';
import type { CheckId, ElectionBundle, LogEvidence } from '../../src/index.ts';
import { buildBoard, isoSec, type Head } from './board.ts';
import { bundleOf, castBallot, closeElection, defaultContests, kp, publishTally, setup } from './sim.ts';

const SEED = 'vec-log-layer';
const DIR = new URL('../../../../test-vectors/v1/elections/log-layer-4v/', import.meta.url);
type Json = Record<string, any>;
const read = (name: string): Json => JSON.parse(readFileSync(new URL(name, DIR), 'utf8')) as Json;

export interface HostileCase {
  id: string;
  bundle: ElectionBundle;
  log: LogEvidence;
  verdict: 'PASS' | 'FAIL' | 'INCOMPLETE';
  /** Exact set of findings outside class L, as `CODE` or, for a fatal one, `CODE!`. */
  findings: string[];
  failed: CheckId[];
  /** The text rejects this input but names no finding code: verdict and failed checks must agree, codes may differ. */
  codeOpen?: true;
}

export const logKey: Ed25519Keypair = kp(SEED, 'log');

interface View { bundle: ElectionBundle; board: Json; tree: MerkleTree; origin: string }
function view(prefix: string): View {
  const bundle = read(`${prefix}bundle.json`) as unknown as ElectionBundle;
  const board = read(`${prefix}board.json`);
  const tree = new MerkleTree();
  for (const e of board['entries']) tree.appendLeaf(unb64u(e.header_b64u)!);
  return { bundle, board, tree, origin: board['origin'] as string };
}

const KEYS = ['coord', 'trustee1', 'trustee2', 'voter0', 'voter1', 'voter2', 'voter3', 'w1', 'w2', 'w3'].map((n) => ({ name: n, key: kp(SEED, n) }));
const keyOf = (name: string): Ed25519Keypair => KEYS.find((k) => k.name === name)!.key;
const authorOf = (id: Uint8Array): Ed25519Keypair => KEYS.find((k) => bytesToHex(authorKeyId('ed25519', k.key.publicKey)) === bytesToHex(id))!.key;

interface HeaderEdit {
  header?: Partial<Omit<EntryHeader, 'type'>> & { type?: string };
  /** Changes the signature after signing. */
  sig?: (s: Uint8Array) => Uint8Array;
}
/**
 * The log an operator with the log key could have built instead: headers changed and signed again by their author,
 * records appended at the end, all heads signed again by the log and the same witnesses at the same times.
 */
function relog(v: View, edits: Record<number, HeaderEdit>, append: { record: Json; type: string }[] = []): View {
  const bundle = structuredClone(v.bundle);
  const board = structuredClone(v.board);
  const tree = new MerkleTree();
  const seal = (h: EntryHeader, key: Ed25519Keypair, sig = (s: Uint8Array): Uint8Array => s): Uint8Array =>
    encodeHeader({ ...h, sig: sig(ed25519Sign(key.secretKey, signedBytes(h))) });
  for (const e of board['entries']) {
    const edit = edits[e.seq as number];
    if (edit !== undefined) {
      const h = decode(unb64u(e.header_b64u)!);
      e.header_b64u = b64u(seal({ ...h, ...(edit.header as Partial<EntryHeader>) }, authorOf(h.author), edit.sig));
    }
    tree.appendLeaf(unb64u(e.header_b64u)!);
  }
  for (const a of append) {
    const seq = tree.size;
    const body = jcs(a.record);
    const key = keyOf('coord');
    const bytes = seal({
      v: 1, origin: v.origin, type: a.type as never, author: authorKeyId('ed25519', key.publicKey), authorAlg: 'ed25519',
      authorNonce: sha256(utf8(`hostile-${seq}`)).slice(0, 16), createdAt: 1_793_000_000, bodyLen: body.length, bodyDigest: bodyDigest(body),
      refs: [], sig: new Uint8Array(0),
    }, key);
    tree.appendLeaf(bytes);
    board['entries'].push({ seq, header_b64u: b64u(bytes), body_b64u: b64u(body) });
    (bundle.log as Json[]).push({ seq, entry: a.record });
  }
  const last = (board['checkpoints'] as string[]).at(-1)!;
  const old: [string, number][] = (board['checkpoints'] as string[]).map((n) => [n, Number(n.split('\n')[1])]);
  if (append.length > 0) old.push([last, tree.size]);
  board['checkpoints'] = old.map(([n, size]) => {
    let note = signCheckpoint(v.origin, size, tree.root(size), logKey.secretKey, logKey.publicKey);
    const text = note.slice(0, note.indexOf('\n\n') + 1);
    for (const line of n.split('\n').slice(5, -1)) {
      const [, name, payload] = line.split(' ') as [string, string, string];
      const w = keyOf(name);
      note += cosignLine(name, w.secretKey, w.publicKey, text, Number(new DataView(unb64(payload)!.buffer).getBigUint64(4)));
    }
    return note;
  });
  board['tree_size'] = tree.size;
  board['root_b64'] = b64(tree.root());
  return { bundle, board, tree, origin: v.origin };
}

/** Header fields without any judgement, so that a case may start from any bytes the encoder can write. */
function decode(bytes: Uint8Array): EntryHeader {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const take = (n: number): Uint8Array => bytes.slice(at, (at += n));
  const u16 = (): number => (at += 2, d.getUint16(at - 2));
  const u64 = (): number => (at += 8, Number(d.getBigUint64(at - 8)));
  const str = (): string => new TextDecoder().decode(take(u16()));
  const h = { v: u16(), origin: str(), type: str() as EntryHeader['type'], author: take(32), authorAlg: str(), authorNonce: take(16), createdAt: u64(), bodyLen: u64(), bodyDigest: take(32) };
  const refs = Array.from({ length: u16() }, u64);
  return { ...h, refs, sig: take(u16()) };
}

/**
 * The case as every shipped entry point hands it over: `parseQvJson` makes objects without a prototype, and turning such
 * an object into a string throws. (`parseQvJson` itself refuses the nulls that some cases need.)
 */
export const asParsed = <T>(value: T): T => JSON.parse(JSON.stringify(value), (_key, v: unknown) =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.assign(Object.create(null) as object, v) : v) as T;

/** An export that cannot be read leaves every gate of the manifest unmet as well (QV-34 §9.1 #5, X-25). */
const UNREADABLE = ['E_LOG_FORMAT!', 'E_LOG_WITNESS!', 'E_TIME_WINDOW!'];
const NO_LOG: CheckId[] = ['chk.board.append_only', 'chk.board.witness', 'chk.time.window'];
const RECEIPTS: CheckId[] = ['chk.receipts.sample'];

/** Junk that a relay, or the holder, can put into the unsigned parts of a receipt or of the claim around it. */
const JUNK: [name: string, change: (claim: Json) => void][] = [
  ['path-emptied', (c) => { c['receipt'].inclusion.path = []; }],
  ['path-not-an-array', (c) => { c['receipt'].inclusion.path = 'none'; }],
  ['path-over-64', (c) => { c['receipt'].inclusion.path = Array(65).fill(b64(new Uint8Array(32))); }],
  ['tree-size-junk', (c) => { c['receipt'].inclusion.tree_size = '24'; }],
  ['tree-size-other', (c) => { c['receipt'].inclusion.tree_size += 1; }],
  ['inclusion-null', (c) => { c['receipt'].inclusion = null; }],
  ['inclusion-extra-member', (c) => { c['receipt'].inclusion.note = ''; }],
  ['head-junk', (c) => { c['receipt'].inclusion.checkpoint_note = 'junk'; }],
  ['head-missing', (c) => { delete c['receipt'].inclusion.checkpoint_note; }],
  ['receipt-extra-member', (c) => { c['receipt'].status = 'included'; }],
  ['claim-extra-member', (c) => { c['comment'] = ''; }],
];
/** The signed fields lie in the wrapper, and what it wraps is junk. */
const WRAPPED: typeof JUNK = [
  ['wrapper-around-null', (c) => { Object.assign(c, c['receipt'], { receipt: null }); }],
  ['wrapper-around-junk', (c) => { Object.assign(c, c['receipt'], { receipt: { ...c['receipt'], promise_sig: '' } }); }],
];

/** More elements than one JavaScript call can take as arguments. */
const MANY = 130_000;

/** Names of unknown signers. C2SP: no Unicode space, no plus, no control character below U+0020; nothing else is excluded. */
const GOOD_NAMES: Record<string, string> = {
  'bom': 'a\ufeffb', 'del': 'a\u007fb', 'c1-control': 'a\u009fb', 'zero-width': 'a\u200bb', '256-bytes': 'a'.repeat(256), 'astral': '\u{1f512}',
};
const BAD_NAMES: Record<string, string> = {
  'nel': 'a\u0085b', 'nul': 'a\u0000b', 'esc': 'a\u001bb', 'unit-separator': 'a\u001fb', 'nbsp': 'a\u00a0b', 'ideographic-space': 'a\u3000b', 'plus': 'a+b',
  'lone-surrogate': 'a\ud800b',
};

export function hostileLogCases(): HostileCase[] {
  const honest = view('');
  const adv = view('adv-');
  const vectors = read('vectors.json')['vectors'] as Json[];
  const claimOf = (id: string): Json => structuredClone(vectors.find((v) => v['id'] === id)!['input'].receipts[0]) as Json;
  const cases: HostileCase[] = [];
  const add = (id: string, v: View, log: Omit<LogEvidence, 'board'> & { board?: Json }, findings: string[] = [], failed: CheckId[] = []): void => {
    cases.push({
      id, bundle: v.bundle, log: { ...log, board: log.board ?? v.board },
      verdict: findings.some((f) => f.endsWith('!')) ? 'FAIL' : 'PASS', findings, failed,
    });
  };

  // ---- a signed promise the log does not honour stays proof, whatever the unsigned parts say (X-27)
  for (const id of ['receipt-tail-dropped', 'receipt-broken-promise-dropped-revote']) {
    for (const [name, change] of JUNK) {
      const c = claimOf(id);
      change(c);
      add(`${id}/${name}`, adv, { receipts: [c as never] }, ['E_LOG_RECEIPT!'], RECEIPTS);
    }
    for (const [name, change] of WRAPPED) {
      const c = claimOf(id);
      change(c);
      add(`${id}/${name}`, adv, { receipts: [c as never] }, ['E_LOG_RECEIPT', 'E_LOG_RECEIPT!'], RECEIPTS);
    }
    const anonymous = claimOf(id);
    delete anonymous['voter'];
    add(`${id}/no-holder-named`, adv, { receipts: [anonymous as never] }, ['E_LOG_RECEIPT!'], RECEIPTS);
    add(`${id}/bare-receipt`, adv, { receipts: [anonymous['receipt'] as never] }, ['E_LOG_RECEIPT!'], RECEIPTS);
    // The log key signed a deadline other than sequenced_at + 30: still its promise.
    const late = claimOf(id);
    late['receipt'] = resign(late['receipt'] as ReceiptJson, 60);
    add(`${id}/signed-other-deadline`, adv, { receipts: [late as never] }, ['E_LOG_RECEIPT!'], RECEIPTS);
  }
  // ---- the same junk on an honoured promise is nobody's fault but the holder's: the named check fails, the verdict stands
  for (const [name, change] of [...JUNK, ...WRAPPED]) {
    const c = claimOf('receipt-inclusion-older-head');
    change(c);
    add(`receipt-honoured/${name}`, honest, { receipts: [c as never] }, ['E_LOG_RECEIPT'], RECEIPTS);
  }
  const late = claimOf('receipt-inclusion-older-head');
  late['receipt'] = resign(late['receipt'] as ReceiptJson, 60);
  add('receipt-honoured/signed-other-deadline', honest, { receipts: [late as never] }, ['E_LOG_RECEIPT'], RECEIPTS);

  // ---- one sample with two signed promises: each is judged, whichever of them the log does not honour (X-27)
  const kept = receiptToJson(signPromise(logKey.secretKey, adv.origin, 3, adv.tree.leafHash(3)!, 1_793_000_000));
  const lost = claimOf('receipt-tail-dropped')['receipt'] as ReceiptJson;
  for (const [name, outer, inner] of [['outside', lost, kept], ['inside', kept, lost]] as const) {
    add(`two-promises/broken-one-${name}`, adv, { receipts: [{ ...outer, receipt: inner } as never] }, ['E_LOG_RECEIPT', 'E_LOG_RECEIPT!'], RECEIPTS);
  }
  // ---- junk in volume, which needs no key, beside evidence that proves a fault
  const many = <T>(x: T): T[] => Array<T>(MANY).fill(x);
  const broken = claimOf('receipt-tail-dropped') as never;
  add('volume/claims', adv, { receipts: [broken, ...many(0 as never)] }, ['E_LOG_RECEIPT', 'E_LOG_RECEIPT!'], RECEIPTS);
  add('volume/embedded', adv, { board: { ...adv.board, receipts: [lost, ...many(0)] } }, ['E_LOG_RECEIPT', 'E_LOG_RECEIPT!'], RECEIPTS);
  add('volume/observed', adv, { observed: many(''), receipts: [broken] }, ['E_LOG_RECEIPT!'], RECEIPTS);
  add('volume/embedded-on-an-honest-log', honest, { board: { ...honest.board, receipts: many(0) } }, ['E_LOG_RECEIPT'], RECEIPTS);

  // ---- a log-signed receipt head that is not a prefix of the export, path emptied so that the proof itself fails
  const sharedSeq = claimOf('receipt-inclusion-older-head')['receipt'].seq as number;
  for (const [name, size, code] of [['fork', 22, 'E_LOG_FORK!'], ['rollback', honest.tree.size, 'E_LOG_ROLLBACK!']] as const) {
    const note = (honest.board['checkpoints'] as string[]).find((n) => n.split('\n')[1] === String(size))!;
    const r = receiptToJson(signPromise(logKey.secretKey, honest.origin, sharedSeq, honest.tree.leafHash(sharedSeq)!, 1_793_000_000));
    r.inclusion = { tree_size: size, path: [], checkpoint_note: note };
    const c = { receipt: r, voter: claimOf('receipt-inclusion-older-head')['voter'] };
    add(`receipt-head-${name}/path-emptied`, adv, { receipts: [c as never] }, [code], RECEIPTS);
  }

  // ---- receipts inside the export (QV-18 §12, §13 step 10): judged like any sample, and no holder is named there
  const embed = (v: View, receipts: unknown[]): Json => ({ ...v.board, receipts });
  const own = claimOf('receipt-inclusion-older-head')['receipt'] as ReceiptJson;
  add('embedded/honoured', honest, { board: embed(honest, [own]) });
  add('embedded/tail-dropped', adv, { board: embed(adv, [claimOf('receipt-tail-dropped')['receipt']]) }, ['E_LOG_RECEIPT!'], RECEIPTS);
  const noProof = structuredClone(claimOf('receipt-tail-dropped')['receipt']) as Json;
  noProof['inclusion'].path = [];
  add('embedded/tail-dropped-path-emptied', adv, { board: embed(adv, [noProof]) }, ['E_LOG_RECEIPT!'], RECEIPTS);
  for (const [name, junk] of [['empty-object', {}], ['number', 4], ['null', null], ['array', []], ['forged', { ...own, seq: own.seq + 1 }]] as const) {
    add(`embedded/${name}`, honest, { board: embed(honest, [junk]) }, ['E_LOG_RECEIPT'], RECEIPTS);
  }
  add('embedded/not-an-array', honest, { board: embed(honest, { 0: own } as never) }, UNREADABLE, NO_LOG);
  add('embedded/junk-beside-tail-dropped', adv, { board: embed(adv, [{}]), receipts: [claimOf('receipt-tail-dropped') as never] },
    ['E_LOG_RECEIPT', 'E_LOG_RECEIPT!'], RECEIPTS);

  // ---- signed heads in the export that contradict it (X-26)
  const heads = honest.board['checkpoints'] as string[];
  const signed = (size: number, byte: number): string =>
    signCheckpoint(honest.origin, size, new Uint8Array(32).fill(byte), logKey.secretKey, logKey.publicKey);
  const withHeads = (...extra: string[]): Json => ({ ...honest.board, checkpoints: [...heads, ...extra] });
  const APPEND: CheckId[] = ['chk.board.append_only'];
  add('heads/two-roots-inside', honest, { board: withHeads(signed(5, 1), signed(5, 2)) }, ['E_LOG_FORK!'], APPEND);
  add('heads/two-roots-beyond-the-export', honest, { board: withHeads(signed(900, 1), signed(900, 2)) }, ['E_LOG_FORK!', 'E_LOG_ROLLBACK!'], APPEND);
  add('heads/larger-than-the-export', honest, { board: withHeads(signed(900, 1)) }, ['E_LOG_ROLLBACK!'], APPEND);
  add('heads/other-root', honest, { board: withHeads(signed(5, 1)) }, ['E_LOG_FORK!'], APPEND);
  add('volume/heads', honest, { board: { ...honest.board, checkpoints: [...heads, signed(5, 1), ...many('')] } }, ['E_LOG_CHECKPOINT!', 'E_LOG_FORK!'], APPEND);

  // ---- C2SP signed-note grammar of the unsigned signature lines. `junk` is a well-formed line of an unknown signer.
  const junk = (name: string, payload = new Uint8Array(68)): string => `\u2014 ${name} ${b64(payload)}\n`;
  const first = (line: string): Json => ({ ...honest.board, checkpoints: [heads[0]! + line, ...heads.slice(1)] });
  for (const [name, signer] of Object.entries(GOOD_NAMES)) add(`note/unknown-signer-${name}`, honest, { board: first(junk(signer)) });
  add('note/16-signature-lines', honest, { board: first(junk('someone').repeat(12)) });
  add('note/5000-byte-signature', honest, { board: first(junk('someone', new Uint8Array(5004))) });
  for (const [name, signer] of Object.entries(BAD_NAMES)) {
    add(`note/signer-${name}`, honest, { board: first(junk(signer)) }, ['E_LOG_CHECKPOINT!', 'E_LOG_WITNESS!'], [...APPEND, 'chk.board.witness']);
  }

  // ---- a signed head that contradicts the export is proof whatever lines somebody put under it (X-26)
  const ahead = signed(900, 1);
  const LINES: Record<string, string> = {
    ...Object.fromEntries(Object.entries(BAD_NAMES).map(([k, n]) => [`signer-${k}`, junk(n)])),
    'line-without-dash': 'junk\n', 'no-final-newline': 'junk', 'empty-line': '\n', '129-lines': junk('someone').repeat(128),
    'key-id-only': junk('someone', new Uint8Array(4)), 'payload-over-8192': junk('someone', new Uint8Array(9000)),
    'bad-second-log-line': ahead.split('\n').at(-2)!.replace(/.{8}$/, 'AAAAAAA=') + '\n',
  };
  const older = claimOf('receipt-inclusion-older-head');
  for (const [name, line] of Object.entries(LINES)) {
    add(`observed-ahead/${name}`, honest, { observed: [ahead + line] }, ['E_LOG_ROLLBACK!'], APPEND);
  }
  add('observed-ahead/junk-line-first', honest, { observed: [ahead.replace('\n\n', '\n\njunk\n')] }, ['E_LOG_ROLLBACK!'], APPEND);
  add('observed-junk/unsigned', honest, { observed: [ahead.replace('\n900\n', '\n901\n') + 'junk\n', 'junk', '', null as never, 5 as never] });
  older['receipt'].inclusion.checkpoint_note = `${ahead}junk\n`;
  // ---- witness times: a set of signed observations, so the order of the unsigned lines and notes decides nothing (X-25, X-29)
  const cosigned = (note: string, by: [name: string, shift: number][]): string => {
    const text = note.slice(0, note.indexOf('\n\n') + 1);
    const [own, w] = note.split('\n').slice(4) as [string, string];
    const ts = Number(Buffer.from(w.split(' ')[2]!, 'base64').readBigUInt64BE(4));
    return `${text}\n${own}\n${by.map(([n, shift]) => cosignLine(n, keyOf(n).secretKey, keyOf(n).publicKey, text, ts + shift)).join('')}`;
  };
  const YEAR = 365 * 86_400;
  const [setup, open, close, tally] = heads as [string, string, string, string];
  const times = (id: string, notes: string[], findings: string[] = [], failed: CheckId[] = []): void => add(`witness-times/${id}`, honest, { board: { ...honest.board, checkpoints: notes } }, findings, failed);
  times('cosigned-again-later', [setup, open, cosigned(close, [['w1', 0], ['w2', 0], ['w1', 60], ['w2', 60]]), tally]);
  times('cosigned-again-later-line-first', [setup, open, cosigned(close, [['w1', 60], ['w2', 60], ['w1', 0], ['w2', 0]]), tally]);
  times('last-head-unwitnessed', [setup, open, close, cosigned(tally, [])]); // no gate needs it (QV-18 §9.4: "UI shows NOT WITNESSED")
  const twice = [cosigned(tally, [['w1', YEAR], ['w2', YEAR]]), tally];
  times('last-head-in-two-notes', [setup, open, close, ...twice]);
  times('last-head-in-two-notes-reversed', [setup, open, close, ...twice.reverse()]);
  const later = [cosigned(close, [['w1', YEAR], ['w2', YEAR]]), close];
  times('close-head-in-two-notes', [setup, open, ...later, cosigned(tally, [['w1', 2 * YEAR], ['w2', 2 * YEAR]])]);
  times('close-head-in-two-notes-reversed', [setup, open, ...later.reverse(), cosigned(tally, [['w1', 2 * YEAR], ['w2', 2 * YEAR]])]);
  times('bare-copies-last', [setup, open, close, tally, ...[setup, open, close, tally].map((n) => cosigned(n, []))]);
  times('one-cosignature-per-note', [setup, open, close, tally].flatMap((n) => [cosigned(n, [['w1', 0]]), cosigned(n, [['w2', 0]])]));
  const all: [string, number][] = [['w1', 0], ['w2', 0], ['w3', 0]];
  times('one-witness-backwards', [cosigned(setup, all), cosigned(open, [['w1', YEAR], ['w2', 0], ['w3', 0]]), cosigned(close, all), cosigned(tally, all)], ['E_LOG_WITNESS']);

  // ---- entry headers (QV-18 §5.1, §5.2)
  const FORMAT = ['E_LOG_FORMAT!'];
  const BINDING = ['E_LOG_BINDING!'];
  const at = (id: string, e: HeaderEdit, findings: string[] = [], seq = 18): void => {
    const v = relog(honest, { [seq]: e });
    add(`entry/${id}`, v, {}, findings, findings.length === 0 ? [] : APPEND);
    if (findings.length > 0) cases.at(-1)!.codeOpen = true;
  };
  // An unnamed record is reported as non-canonical (class L) by both verifiers; only the log findings are listed here.
  const more = (id: string, type: string, record: Json, findings: string[] = []): void => {
    const v = relog(honest, {}, [{ record, type }]);
    add(`entry/${id}`, v, {}, findings, [...(findings.length === 0 ? [] : APPEND), 'chk.encoding.canonical']);
    cases.at(-1)!.codeOpen = true;
  };
  at('signed-again', {});
  at('refs-ascending', { header: { refs: [1, 2] } });
  // §5.1 gives refs no order: a voter who signs these must not make a verifier fail an honest log
  at('refs-descending', { header: { refs: [2, 1] } });
  at('refs-repeated', { header: { refs: [1, 1] } });
  at('refs-self', { header: { refs: [18] } }, FORMAT);
  at('refs-forward', { header: { refs: [1, 19] } }, FORMAT);
  at('author-alg-other', { header: { authorAlg: 'ml-dsa-44' } }, FORMAT);
  at('author-alg-empty', { header: { authorAlg: '' } }, FORMAT);
  at('version-2', { header: { v: 2 } }, FORMAT);
  at('type-unknown', { header: { type: 'ballot2' } }, FORMAT);
  at('type-other', { header: { type: 'ballot_audit' } }, BINDING);
  at('origin-other', { header: { origin: `quietvote/v1/${'a'.repeat(26)}` } }, FORMAT);
  at('origin-malformed', { header: { origin: 'quietvote/v1/A' } }, FORMAT);
  at('signature-63-bytes', { sig: (s) => s.slice(0, 63) }, FORMAT);
  at('signature-65-bytes', { sig: (s) => new Uint8Array([...s, 0]) }, FORMAT);
  at('signature-empty', { sig: () => new Uint8Array(0) }, FORMAT);
  at('signature-wrong', { sig: (s) => s.map((x, i) => (i === 40 ? x ^ 1 : x)) }, FORMAT);
  at('body-len-other', { header: { bodyLen: 5 } }, BINDING);
  at('body-len-over-1-mib', { header: { bodyLen: (1 << 20) + 1 } }, FORMAT);
  at('body-len-over-the-type', { header: { bodyLen: (256 << 10) + 1 } }, FORMAT);
  at('header-over-2-kib', { header: { refs: Array.from({ length: 256 }, () => 1) } }, FORMAT);
  const record = (pad: number): Json => ({ body: { proto: 'qv1-r255-sha2', type: 'unknown-to-both', pad: 'x'.repeat(pad) } });
  for (const type of ['pause', 'resume', 'invalidate', 'security_notice', 'unheard_of']) more(`unnamed-record-as-${type}`, type, record(5), FORMAT);
  more('unnamed-record-as-notice', 'notice', record(5), BINDING);
  // Only the exact text of a marker name selects an entry type (X-33), and a record that cannot be bound hides nothing else.
  const marker = (name: unknown): Json => ({ body: { proto: 'qv1-r255-sha2', type: 'marker', name }, sigs: [] });
  const NAMES: Record<string, unknown> = {
    'array-of-a-name': ['dkg-r1-open'], 'array-of-an-object': [{}], 'object': {}, 'number': 5, 'true': true, 'empty': '', 'unknown': 'x', 'constructor': 'constructor',
  };
  for (const [id, name] of Object.entries(NAMES)) {
    more(`marker-name-${id}`, 'notice', marker(name), BINDING);
    const failed: CheckId[] = [...APPEND, 'chk.encoding.canonical'];
    const forked = relog(honest, {}, [{ record: marker(name), type: 'notice' }]);
    add(`marker-name-${id}/fork-beside-it`, forked, { observed: [signed(5, 1)] }, ['E_LOG_BINDING!', 'E_LOG_FORK!'], failed);
    const dropped = relog(adv, {}, [{ record: marker(name), type: 'notice' }]);
    add(`marker-name-${id}/broken-promise-beside-it`, dropped, { receipts: [broken] }, ['E_LOG_BINDING!', 'E_LOG_RECEIPT!'], [...failed, ...RECEIPTS]);
  }
  const LIMITS: [string, number][] = [['trustee_accept', 2], ['trustee_decline', 1], ['dkg_justification', 4], ['keycheck', 4], ['tally_aggregate', 64],
    ['decryption_share', 16], ['trustee_compromise_report', 2], ['key_destruction', 2], ['anchor', 64], ['audit_close', 1]];
  const empty = jcs(record(0)).length;
  for (const [type, kib] of LIMITS) {
    // at the limit only for types that QV-18 §5.2 admits after the tally, where these records are appended
    if (['decryption_share', 'trustee_compromise_report', 'anchor', 'audit_close'].includes(type)) more(`body-at-limit-${type}`, type, record(kib * 1024 - empty));
    more(`body-over-limit-${type}`, type, record(kib * 1024 - empty + 1), FORMAT);
  }
  // caps that grow with the number of trustees (2 here); at the limit these setup types are refused after the open anyway
  more('body-over-limit-dkg_round2', 'dkg_round2', record(2 * 16 * 1024 - empty + 1), FORMAT);
  more('body-over-limit-joint_key', 'joint_key', record(2 * 8 * 1024 - empty + 1), FORMAT);
  add('receipt-head-ahead/junk-line', honest, { receipts: [older as never] }, ['E_LOG_ROLLBACK!'], RECEIPTS);
  return cases;
}

/**
 * Who may count as a witness (X-23): lists from the caller, for a manifest that has none, and a manifest that names a
 * witness that can never cosign. These need manifests of their own, so the elections are simulated.
 */
export async function witnessListCases(): Promise<HostileCase[]> {
  const cases: HostileCase[] = [];
  const contests = defaultContests().filter((c) => c.id === 'budget');
  const [w1, w2, w3] = ['w1', 'w2', 'w3'].map((name) => ({ name, key: keyOf(name), pk: bytesToHex(keyOf(name).publicKey) })) as [Signer, Signer, Signer];
  const listed = (...ws: Signer[]): { name: string; pk: string }[] => ws.map(({ name, pk }) => ({ name, pk }));
  const run = async (witnessQuorum: number, witnesses?: { name: string; pk: string }[]): Promise<(...by: Signer[]) => { bundle: ElectionBundle; board: unknown; origin: string }> => {
    const sim = await setup({ seed: SEED, n: 2, t: 2, voters: 3, contests, boundLog: true, witnessQuorum, ...(witnesses && { witnesses }) });
    for (let i = 0; i < 3; i++) castBallot(sim, i, { budget: ['yes'] });
    closeElection(sim);
    publishTally(sim, [1, 2]);
    const bundle = JSON.parse(JSON.stringify(bundleOf(sim))) as ElectionBundle;
    const { voting_open, voting_close } = bundle.manifest.body;
    const [open, close] = [sim.openSeq!, sim.closeSeq!];
    return (...by) => {
      const head = (size: number, ts: number): Head => ({ size, cosigs: by.map(({ name, key }) => ({ name, key, ts })) });
      const end = isoSec(voting_close);
      const view = buildBoard(sim, bundle, [head(open, isoSec(voting_open) - 3600), head(close + 1, end + 60), head(bundle.log.at(-1)!.seq + 1, end + 120)], { logKey });
      return { bundle, board: view.json, origin: view.origin };
    };
  };
  const add = (id: string, { bundle, board }: { bundle: ElectionBundle; board: unknown }, witnesses: unknown, verdict: HostileCase['verdict'], failed: CheckId[] = []): void => {
    cases.push({ id: `witness-list/${id}`, bundle, log: { board, ...(witnesses !== undefined && { witnesses: witnesses as never }) }, verdict,
      findings: verdict === 'FAIL' ? ['E_LOG_WITNESS!'] : [], failed, codeOpen: true });
  };
  const GATES: CheckId[] = ['chk.board.witness', 'chk.time.window'];
  const two = await run(2);
  const std = two(w1, w2);
  const log = { name: 'operator', key: logKey, pk: bytesToHex(logKey.publicKey) };
  const like = { ...w1, name: std.origin };
  add('valid', std, listed(w1, w2, w3), 'PASS');
  add('absent', std, undefined, 'FAIL', GATES);
  add('extra-member', std, listed(w1, w2, w3).map((w) => ({ ...w, url: 'x' })), 'FAIL', GATES);
  add('null-entry', std, [null, ...listed(w1, w2)], 'FAIL', GATES);
  add('not-a-list', std, { 0: listed(w1)[0], length: 1 }, 'FAIL', GATES);
  add('null', std, null, 'FAIL', GATES);
  add('log-as-witness', two(w1, log), listed(w1, log), 'FAIL', GATES);
  add('named-like-the-log', two(like, w2), listed(like, w2), 'FAIL', GATES); // such a line reads as the log's own signature
  add('named-like-the-log-with-a-spare', two(w2, w3), listed(like, w2, w3), 'PASS');
  const zero = (await run(0))(w1, w2);
  add('quorum-0/valid', zero, listed(w1, w2), 'INCOMPLETE');
  add('quorum-0/extra-member', zero, listed(w1, w2).map((w) => ({ ...w, url: 'x' })), 'FAIL', ['chk.board.witness']);
  add('quorum-0/not-a-list', zero, { length: 1 }, 'FAIL', ['chk.board.witness']);
  // The signed schema admits these names, C2SP does not: the witness never signs, and that is not the log's fault.
  for (const [id, name] of [['control-character', 'w\u0001x'], ['nel', 'w\u0085x']] as const) {
    add(`manifest-name-${id}`, (await run(2, listed({ ...w1, name }, w2, w3)))(w2, w3), undefined, 'PASS');
  }
  add('manifest-name-control-character-without-a-spare', (await run(2, listed({ ...w1, name: 'w\u0001x' }, w2)))(w2), undefined, 'FAIL', GATES);
  return cases;
}
interface Signer { name: string; key: Ed25519Keypair; pk: string }

/** Input the approved text does not decide. Listed so that the difference stays visible; never asserted. */
export function undecidedLogCases(): { id: string; question: string; bundle: ElectionBundle; log: LogEvidence }[] {
  const { bundle, board } = view('');
  const claim = structuredClone((read('vectors.json')['vectors'] as Json[]).find((v) => v['id'] === 'receipt-inclusion-older-head')!['input'].receipts[0]) as Json;
  delete claim['voter'];
  const [head, ...rest] = board['checkpoints'] as string[];
  const note = (id: string, question: string, lines: string): ReturnType<typeof undecidedLogCases>[number] =>
    ({ id, question, bundle, log: { board: { ...board, checkpoints: [head! + lines, ...rest] } } });
  const junk = (bytes: number): string => `\u2014 someone ${b64(new Uint8Array(bytes))}\n`;
  return [
    { id: 'export-extra-member', question: 'reject an unknown member of the export (QV-09 lets responses gain members, QV-34 check 13 closes schemas)?', bundle, log: { board: { ...board, note: '' } } },
    { id: 'export-entry-extra-member', question: 'the same for one entry of the export?', bundle,
      log: { board: { ...board, entries: (board['entries'] as Json[]).map((e, i) => (i === 18 ? { ...e, note: '' } : e)) } } },
    { id: 'redaction-past-the-end', question: 'reject an unsigned `redactions` row that names no entry (QV-18 §12 gives the row only a shape)?', bundle,
      log: { board: { ...board, redactions: [{ seq: 900, redacted_at: 1, reason: '' }] } } },
    { id: 'redaction-repeated', question: 'the same for two rows that name one entry?', bundle,
      log: { board: { ...board, redactions: [1, 2].map(() => ({ seq: 3, redacted_at: 1, reason: '' })) } } },
    { id: 'receipt-without-holder', question: 'does an honoured receipt pass when nobody is named as its holder?', bundle, log: { board, receipts: [claim as never] } },
    note('export-head-129-signature-lines', 'which limit on signature lines (C2SP: SHOULD have one, MUST accept 16)?', junk(68).repeat(129)),
    note('export-head-9000-byte-signature', 'which limit on one signature?', junk(9000)),
    note('export-head-key-id-only', 'may a signature line carry a key id and no signature (C2SP: 4+n bytes)?', junk(4)),
    note('export-head-second-log-line-invalid', 'reject a head with one valid and one invalid log signature (C2SP: SHOULD)?', head!.split('\n')[4]!.replace(/.{8}$/, 'AAAAAAA=') + '\n'),
  ];
}

/** The same promise signed by the log key with `checkpoint_deadline = sequenced_at + delay`. */
export function resign(r: ReceiptJson, delay: number): ReceiptJson {
  const deadline = r.sequenced_at + delay;
  const sig = ed25519Sign(logKey.secretKey, promiseMessage(r.origin, r.seq, unb64(r.leaf_hash)!, r.sequenced_at, deadline));
  return { ...r, checkpoint_deadline: deadline, promise_sig: b64(sig) };
}

