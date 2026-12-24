// QV-19-REQ-013: offline audit of the web client's `qv-audit/1` package (web/src/flow/audit.ts defines the file).
import { bytesToHex, parseQvJson } from '@quietvote/crypto';
import { ballotCode, verifyBallotContent, verifySpoilReveal, type BallotBody, type Reveal } from '@quietvote/protocol';
import { InputError } from './args.ts';
import { isHex, printJson, type ElectionContext } from './common.ts';
import { EXIT, type Io } from './io.ts';

const PREFIX = 'qv-audit:';
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const exactly = (x: unknown, keys: string[]): x is Record<string, unknown> =>
  isObj(x) && Object.keys(x).length === keys.length && keys.every((k) => Object.hasOwn(x, k));

export interface AuditPackage { manifest_hash: string; ctx: string; code: string; body: BallotBody; reveal: Reveal }

/** undefined: not an audit package (the caller's other formats apply). Throws for a damaged one. */
export function parseAuditPackage(bytes: Uint8Array): AuditPackage | undefined {
  const text = new TextDecoder().decode(bytes).trim();
  const link = text.startsWith(PREFIX);
  if (!link) {
    // Lenient peek at the discriminator only; an audit package is then read strictly.
    const peek = attempt(() => JSON.parse(text) as unknown);
    if (!isObj(peek) || peek['format'] !== 'qv-audit/1') return undefined;
  }
  const encoded = link ? text.slice(PREFIX.length) : undefined;
  if (encoded !== undefined && !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new InputError('damaged audit package');
  const value = attempt(() => parseQvJson(encoded === undefined ? bytes : Buffer.from(encoded, 'base64url')));
  if (!isObj(value) || value['format'] !== 'qv-audit/1') throw new InputError('damaged audit package');
  if (!exactly(value, ['format', 'manifest_hash', 'ctx', 'code', 'body', 'reveal']) || !isHex(value['manifest_hash'], 32) ||
      !isHex(value['ctx'], 32) || !isHex(value['code'], 32) || !isObj(value['body']) || !exactly(value['reveal'], ['xi', 'selections']) ||
      !isHex(value['reveal']['xi'], 64) || !isObj(value['reveal']['selections']) ||
      !Object.values(value['reveal']['selections']).every((s) => Array.isArray(s) && s.every((o) => typeof o === 'string'))) {
    throw new InputError('audit package has unexpected, missing or malformed fields');
  }
  return value as unknown as AuditPackage;
}

const attempt = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };

export function auditPackage(ec: ElectionContext, pkg: AuditPackage, shownCode: string | undefined, json: boolean, io: Io): number {
  const p = ec.params;
  const code = attempt(() => bytesToHex(ballotCode(p.ctx, pkg.body)));
  const checks = [
    { name: 'package belongs to this election', ok: pkg.ctx === bytesToHex(p.ctx) && pkg.manifest_hash === bytesToHex(p.mh) && pkg.body.ctx === pkg.ctx },
    { name: 'ballot code recomputed from the ballot', ok: code === pkg.code },
    ...(shownCode === undefined ? [] : [{ name: 'ballot code equals --code', ok: code === shownCode }]),
    { name: 'ballot proofs', ok: attempt(() => verifyBallotContent(p, pkg.body))?.ok === true },
    { name: 'recomputed encryption equals the ballot', ok: attempt(() => verifySpoilReveal(p, pkg.body, pkg.reveal))?.ok === true },
  ];
  const ok = checks.every((c) => c.ok);
  const note = 'audit only: an opened ballot must not be cast; this check submits nothing and says nothing about any cast or counted ballot';
  if (json) {
    printJson(io, { ok, audit_only: true, code_compared: shownCode !== undefined, manifest_hash: bytesToHex(p.mh), ballot_code: code ?? null,
      selections: ok ? pkg.reveal.selections : null, checks, note: `${note}; this ballot was not cast by this command` });
  } else {
    io.out(`manifest hash: ${bytesToHex(p.mh)}\n`);
    for (const c of checks) io.out(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}\n`);
    if (code !== undefined) io.out(`ballot code: ${code}\n`);
    if (ok) for (const [cid, s] of Object.entries(pkg.reveal.selections)) io.out(`selection ${cid}: ${s.length === 0 ? '(blank)' : s.join(', ')}\n`);
    io.out(ok ? 'AUDIT PASSED: the ballot encrypts exactly these selections.\n' : 'AUDIT FAILED: do not trust the device that produced this ballot.\n');
    if (shownCode === undefined) io.out('compare the ballot code above with the one shown on the voting device (or pass --code)\n');
    io.out(`this ballot was not cast by this command (${note})\n`);
  }
  return ok ? EXIT.ok : EXIT.fail;
}
