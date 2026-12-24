// The stateless part of ballot admission (envelope signature, proofs, spoil reveal) for fixed election parameters, used
// identically inline and in a verification worker. Roll, phase, nonce, supersedes, limits and deadline are NOT decided
// here: they stay with the election under its lock.
import { jcs, pointToBytes, sha256 } from '@quietvote/crypto';
import { verifyEnvelope, verifySpoilReveal } from '@quietvote/protocol';
import type { CastEnvelope, ElectionParams, SpoilEnvelope } from '@quietvote/protocol';

/** null: the envelope verified. Otherwise the error the append path reports. */
export type BallotVerdict = null | { code: Parameters<typeof import('./problem.ts').invalid>[0]; detail: string };

export function checkBallot(p: ElectionParams, roll: ReadonlySet<string>, rec: unknown): BallotVerdict {
  const ve = verifyEnvelope(p, roll, rec);
  if (!ve.ok) return { code: ve.error, detail: ve.detail ?? 'ballot invalid' };
  const env = rec as CastEnvelope | SpoilEnvelope;
  if (env.intent === 'spoil' && env.reveal !== undefined) {
    const sr = verifySpoilReveal(p, env.body, env.reveal);
    if (!sr.ok) return { code: 'E_SPOIL_MISMATCH', detail: sr.detail ?? 'reveal does not reproduce the ballot' };
  }
  return null;
}

export interface PlainParams { manifest: ElectionParams['manifest']; mh: Uint8Array; K: Uint8Array; ctx: Uint8Array }

export const plainParams = (p: ElectionParams): PlainParams => ({ manifest: p.manifest, mh: p.mh, K: pointToBytes(p.K), ctx: p.ctx });

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
export const bodyDigest = (body: Uint8Array): string => hex(sha256(body));

/** Binds every parameter that verification reads. In memory only; never signed or stored. */
export function paramsDigest(p: PlainParams): string {
  const parts = [jcs(p.manifest), p.mh, p.K, p.ctx];
  return hex(sha256(Buffer.concat(parts.flatMap((x) => [Buffer.from(`${x.length}:`), x]))));
}
