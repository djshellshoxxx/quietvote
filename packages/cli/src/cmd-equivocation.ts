// QV-18-REQ-027 / §9.6: offline check of a portable `qv-equivocation/v1` file. No witness or mirror is contacted.
import { checkFork, checkInconsistent, parseCheckpoint, unb64, verifyLogSignature, type ReportAnchors } from '@quietvote/board';
import { InputError, needPositional, parseArgs } from './args.ts';
import { evidenceAnchors, smallJson } from './cmd-missing-ballot.ts';
import { printJson } from './common.ts';
import { EXIT, type Io } from './io.ts';

type Verdict = 'proven' | 'not_proven' | 'unattributable' | 'unsupported';
const CODE: Record<Verdict, number> = { proven: EXIT.ok, not_proven: EXIT.fail, unattributable: EXIT.incomplete, unsupported: EXIT.incomplete };
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const malformed = (): never => { throw new InputError('not a well-formed qv-equivocation/v1 file'); };

/** Both notes must be signed by the pinned log key for the pinned origin. */
const pinnedNote = (note: string, a: ReportAnchors): boolean => {
  const p = parseCheckpoint(note);
  return p.ok && p.value.origin === a.origin && verifyLogSignature(p.value, a.logPublicKey);
};

function judge(value: unknown, a: ReportAnchors): { kind: string; verdict: Verdict; reason: string } {
  if (!isObj(value) || value['format'] !== 'qv-equivocation/v1' || typeof value['kind'] !== 'string' ||
      !Object.keys(value).every((k) => ['format', 'kind', 'notes', 'proof'].includes(k))) return malformed();
  const kind = value['kind'];
  if (kind !== 'fork' && kind !== 'inconsistent') {
    return { kind: /^[a-z_]{1,32}$/.test(kind) ? kind : 'unknown', verdict: 'unsupported', reason: 'this verifier cannot check this evidence kind; it is not a pass' };
  }
  const notes = value['notes'], proof = value['proof'];
  if (!Array.isArray(notes) || notes.length !== 2 || !notes.every((n): n is string => typeof n === 'string')) return malformed();
  let path: Uint8Array[] = [];
  let sizes: [unknown, unknown] | undefined;
  if (kind === 'inconsistent') {
    if (!isObj(proof) || Object.keys(proof).length !== 3 || !Array.isArray(proof['path']) || proof['path'].length > 128) return malformed();
    path = proof['path'].map((h: unknown) => (typeof h === 'string' ? unb64(h) : undefined) ?? malformed());
    sizes = [proof['old_size'], proof['new_size']];
  } else if (proof !== undefined) return malformed();
  const [x, y] = notes as [string, string];
  if (!pinnedNote(x, a) || !pinnedNote(y, a)) return { kind, verdict: 'not_proven', reason: 'a tree head is not signed by the pinned log key for this origin' };
  if (kind === 'fork') {
    return checkFork(x, y, a.logPublicKey).ok
      ? { kind, verdict: 'proven', reason: 'the log key signed two different roots for the same tree size' }
      : { kind, verdict: 'not_proven', reason: 'the two tree heads are not a fork' };
  }
  const size = (n: string): number => { const p = parseCheckpoint(n); return p.ok ? p.value.size : -1; };
  if (size(x) !== sizes![0] || size(y) !== sizes![1]) return { kind, verdict: 'not_proven', reason: 'proof sizes differ from the tree heads' };
  // board reports "inconsistent" when the proof fails, but the proof carries no signature, so failure does not implicate the log.
  return checkInconsistent(x, y, path, a.logPublicKey).ok
    ? { kind, verdict: 'unattributable', reason: 'the supplied proof does not verify, but it is unsigned and anyone can make a bad proof; obtain a proof from the log or compare a full export' }
    : { kind, verdict: 'not_proven', reason: 'the supplied proof shows the two tree heads are consistent, or they are not an ordered pair' };
}

export async function cmdEquivocationVerify(argv: string[], io: Io): Promise<number> {
  const p = parseArgs(argv, { 'log-key': 'value', origin: 'value', json: 'bool' });
  const [file] = needPositional(p, 1, 'equivocation verify <evidence.json>');
  const a = evidenceAnchors(p);
  const r = judge(smallJson(file!, 'evidence'), a);
  const scope = 'offline check of this file only; no witness or mirror was contacted; no verdict on ballots or the election result';
  if (p.has('json')) printJson(io, { ...r, scope });
  else io.out(`EQUIVOCATION EVIDENCE: ${r.verdict.toUpperCase().replace('_', ' ')}\nkind: ${r.kind}\n${r.reason}\n${scope}\n`);
  return CODE[r.verdict];
}
