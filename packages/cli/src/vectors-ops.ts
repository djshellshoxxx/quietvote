// QV-34 operations of the TypeScript reference, shared by `qv vectors check` (in-process) and
// `qv vectors adapter` (JSON Lines, docs/34 section 10.2). Each op maps a vector input to its output
// object, or to `{ __err: code }` when the reference rejects the input.
import {
  LABELS, QvCryptoError, baseMul, bytesToHex, canonicalize, cdsVerify, decVerify, dhVerify, ed25519Keypair, ed25519Sign, ed25519Verify,
  framedPreimage, h256, h512, hexToBytes, hs, hsNz, limitVerify, parseQvJson, pointFromBytes, pointToBytes, scalarFromBytes, scalarToBytes,
  sha256, sha512, type Label,
} from '@quietvote/crypto';
import {
  auditSpoil, ballotCode, binderFor, castDigest, deriveXi, encryptBallot, evaluateContest, manifestHash, rollLeaf, rollRoot, validateManifest,
  verifyEnvelope, verifySpoilReveal, adjudicateDkg, arr, check, hex, int, obj, S, type DkgInput, type ElectionParams, type Manifest, type Schema,
} from '@quietvote/protocol';
import { pokVerify } from '@quietvote/crypto';

const H = bytesToHex;
const hb = (h: string): Uint8Array => hexToBytes(h);
type Any = any; // vector inputs are untyped JSON by design
export type Runner = (i: Any) => unknown;
const err = (code: string): { __err: string } => ({ __err: code });
const errCode = (e: unknown): string => {
  if (e instanceof QvCryptoError) return e.code;
  throw e;
};
const sc = (h: string): bigint => scalarFromBytes(hb(h));
const pt = (h: string): ReturnType<typeof pointFromBytes> => pointFromBytes(hb(h));
const params = (p: Any): ElectionParams => ({ manifest: p.manifest as Manifest, mh: manifestHash(p.manifest), K: pt(p.K_hex), ctx: hb(p.ctx_hex) });

/** Adapt the public QV-34 record layout to the existing adjudicator. This checks
 * transport shape only; phase ordering, proofs, complaints and quorum are still
 * decided by adjudicateDkg, with no sorting, filtering or generator dependency. */
async function dkgVector(input: unknown): Promise<unknown> {
  try { canonicalize(input); } catch { return err('E_SCHEMA'); }
  if (!isObj(input) || !Number.isSafeInteger(input.t) || input.t < 1 || input.t > 32) return err('E_SCHEMA');
  const row = (body: Schema): Schema => obj({ seq: int(0, 0xffffffff), body });
  const schema = obj({
    manifest_hash_hex: hex(32), n: int(1, 32), t: int(1, 32),
    markers: obj(Object.fromEntries(['dkg-open', 'dkg-r1-open', 'dkg-r1-close', 'dkg-r2-close', 'dkg-r3-close', 'dkg-final'].map(k => [k, int(0, 0xffffffff)]))),
    records: obj({ commits: arr(row(S.dkgCommit), 0, 10000), dealings: arr(row(S.dkgDealing(input.t)), 0, 10000),
      shares: arr(row(S.dkgShares), 0, 10000), complaints: arr(row(S.dkgComplaint), 0, 10000) }),
  });
  if (check(schema, input) !== null || input.t > input.n) return err('E_SCHEMA');
  const i = input as { manifest_hash_hex: string; n: number; t: number; markers: DkgInput['markers']; records: Pick<DkgInput, 'commits' | 'dealings' | 'shares' | 'complaints'> };
  const result = await adjudicateDkg({ mh: hexToBytes(i.manifest_hash_hex, 32), n: i.n, t: i.t, markers: i.markers, ...i.records });
  if (!result.ok) return err(result.error);
  return { Q: result.value.Q, qmask: result.value.qmask, K_hex: H(pointToBytes(result.value.K)), ctx_hex: H(result.value.ctx),
    Y_hex: Object.fromEntries([...result.value.Y].map(([j, y]) => [String(j), H(pointToBytes(y))])) };
}

export const runners: Record<string, Runner> = {
  'dkg.adjudicate': dkgVector,
  'hash.sha256': (i) => ({ digest_hex: H(sha256(hb(i.msg_hex))) }),
  'hash.sha512': (i) => ({ digest_hex: H(sha512(hb(i.msg_hex))) }),
  'hash.tagged': (i) => {
    if (!(i.label in LABELS)) return err('E_DOMAIN_UNKNOWN');
    const fl = (i.fields_hex as string[]).map(hb);
    const label = i.label as Label;
    if (i.kind === 'hs_nz') return { scalar_hex: H(scalarToBytes(hsNz(label, ...fl))), counter_field_hex: '00000000', preimage_hex: H(framedPreimage(label, ...fl, new Uint8Array(4))) };
    const o: Record<string, unknown> = { preimage_hex: H(framedPreimage(label, ...fl)) };
    if (i.kind === 'H256') o.digest_hex = H(h256(label, ...fl));
    else if (i.kind === 'H512') o.digest_hex = H(h512(label, ...fl));
    else if (i.kind === 'hs') o.scalar_hex = H(scalarToBytes(hs(label, ...fl)));
    return o;
  },
  'ristretto.encode_base_mul': (i) => ({ point_hex: H(pointToBytes(baseMul(sc(i.scalar_hex)))) }),
  'ristretto.decode': (i) => {
    try {
      return { is_identity: pointFromBytes(hb(i.point_hex), i.non_identity === true ? { nonIdentity: true } : {}).is0() };
    } catch (e) {
      return err(errCode(e));
    }
  },
  'scalar.decode': (i) => {
    try {
      sc(i.scalar_hex);
      return { canonical: true };
    } catch (e) {
      return err(errCode(e));
    }
  },
  'ed25519.sign': (i) => {
    const kp = ed25519Keypair(hb(i.secret_hex));
    return { public_hex: H(kp.publicKey), sig_hex: H(ed25519Sign(kp.secretKey, hb(i.msg_hex))) };
  },
  'ed25519.verify': (i) => (ed25519Verify(hb(i.public_hex), hb(i.sig_hex), hb(i.msg_hex)) ? { valid: true } : err('E_SIG')),
  'enc.canon_json': (i) => {
    try {
      return { canonical: canonicalize(parseQvJson(i.text)) };
    } catch {
      return err('E_PARSE');
    }
  },
  'roll.merkle_root': (i) => {
    const r = rollRoot(i.voter_pks);
    return r.ok ? { root_hex: H(r.value), leaf_hashes: (i.voter_pks as string[]).map((k) => H(rollLeaf(hb(k)))) } : err('E_ROLL');
  },
  'manifest.validate_hash': (i) => {
    const v = validateManifest(i.manifest, i.roll_size);
    return v.ok ? { manifest_hash: H(manifestHash(v.value.manifest)), jcs_hex: H(new TextEncoder().encode(canonicalize(i.manifest))) } : err(v.error);
  },
  'cds.verify': (i) => {
    try {
      const A = pt(i.alpha_hex), B = pt(i.beta_hex);
      if (A.is0() || B.is0()) return err('E_IDENTITY');
      const p = i.proof;
      return cdsVerify({ ctx: hb(i.ctx_hex), binder: hb(i.binder_hex), cid: i.cid, oid: i.oid, K: pt(i.K_hex), ct: { A, B } }, { c0: sc(p.c0), s0: sc(p.s0), c1: sc(p.c1), s1: sc(p.s1) }) ? { valid: true } : err('E_CDS');
    } catch (e) {
      return err(errCode(e));
    }
  },
  'limit.verify': (i) => (limitVerify({ ctx: hb(i.ctx_hex), binder: hb(i.binder_hex), cid: i.cid, L: i.L, K: pt(i.K_hex), Asum: pt(i.Asum_hex), Bsum: pt(i.Bsum_hex) }, { c: sc(i.proof.c), s: sc(i.proof.s) }) ? { valid: true } : err('E_LIMIT_PROOF')),
  'pok.verify': (i) => (pokVerify(hb(i.manifest_hash_hex), i.i, i.k, pt(i.A_hex), { c: sc(i.proof.c), s: sc(i.proof.s) }) ? { valid: true } : err('E_DKG_R1')),
  'cp.verify_dh': (i) => (dhVerify(hb(i.manifest_hash_hex), i.i, i.j, pt(i.E_hex), pt(i.R_hex), pt(i.S_hex), { c: sc(i.proof.c), s: sc(i.proof.s) }) ? { valid: true } : err('E_DKG_COMPLAINT')),
  'tally.partial_verify': (i) =>
    decVerify({ ctx: hb(i.ctx_hex), cid: i.cid, oid: i.oid, j: i.j, Yj: pt(i.Yj_hex), A: pt(i.A_hex), B: pt(i.B_hex), M: pt(i.M_hex) }, { c: sc(i.proof.c), s: sc(i.proof.s) }) ? { valid: true } : err('E_DEC_PROOF'),
  'ballot.verify': (i) => {
    const r = verifyEnvelope(params(i.params), new Set<string>(i.roll), i.envelope);
    return r.ok ? { ballot_code_hex: H(r.value.code) } : err(r.error);
  },
  'benaloh.verify_spoiled': (i) => {
    const r = verifySpoilReveal(params(i.params), i.body, i.reveal);
    return r.ok ? { reproduced: true } : err(r.error);
  },
  'benaloh.private_audit': (i) => {
    const r = auditSpoil(params(i.params), new Set<string>(i.roll), i.envelope, i.reveal);
    return r.ok ? { audited: true, ballot_code_hex: H(r.value.code) } : err(r.error);
  },
  'rules.evaluate': (i) => ({ result: evaluateContest({ quorum: i.manifest_quorum ?? undefined } as Manifest, i.contest, new Map(Object.entries(i.counts as Record<string, number>)), i.participation, i.roll_size) }),
  'ballot.encrypt': (i) => {
    if (i.voter_pk_hex === undefined) return { xi_hex: H(deriveXi(hb(i.ctx_hex), hb(i.voter_nonce_key_hex), hb(i.rho_hex), BigInt(i.attempt), hb(i.selvec_digest_hex))) };
    const p = params(i.params);
    const r = encryptBallot(p, hb(i.voter_pk_hex), i.supersedes, i.selections, hb(i.xi_hex));
    if (!r.ok) return err(r.error);
    const code = ballotCode(p.ctx, r.value);
    return {
      body_jcs_hex: H(new TextEncoder().encode(canonicalize(r.value))), ballot_code_hex: H(code), binder_hex: H(binderFor(p.ctx, hb(i.voter_pk_hex))),
      cast_sig_hex: H(ed25519Sign(hb(i.voter_secret_hex), castDigest(p.ctx, code))),
    };
  },
};


export const isObj = (v: unknown): v is Any => typeof v === 'object' && v !== null && !Array.isArray(v);
