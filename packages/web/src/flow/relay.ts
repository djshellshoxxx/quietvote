// N-37c: the web client only relays public trustee records that the trustee tool already signed. It checks size, shape,
// record type, the trustee's signatures and the election binding before anything is sent, and refuses secret files.
// Trustee secrets never belong in the browser.
import { authorKeyId, checkEntry, decodeHeader, type EntryType } from '@quietvote/board';
import { bytesToHex, hexToBytes, parseQvJson, utf8 } from '@quietvote/crypto';
import { PROTO_ID, S, arr, check, hex, int, lit, logOrigin, obj, str, verifySig, type Schema, type Sig } from '@quietvote/protocol';
import { b64uDecode } from '../util/hex.ts';
import { MAX_ADMIN_BYTES, adminSnapshot, type AdminPacket, type AdminSnapshot } from './admin.ts';
import { deriveElectionContext } from './election.ts';

export type RelayReason = 'size' | 'private' | 'format' | 'binding' | 'signer' | 'type' | 'schema';
export class RelayRefusal extends Error {
  readonly reason: RelayReason;
  constructor(reason: RelayReason) { super(reason); this.reason = reason; }
}

const SECRET_MEMBERS = ['sk_sign', 'bundle_version', 'secretKey', 'secret_key', 'privateKey', 'private_key', 'seed', 'ct'];
/** Trustee bundle (sealed binary), PEM keys, key containers and unsealed secret structures. */
export function looksPrivate(text: string): boolean {
  if (text.startsWith('QVBUNDL') || /PRIVATE KEY/.test(text)) return true;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return false; }
  return value !== null && typeof value === 'object' && SECRET_MEMBERS.some((k) => Object.hasOwn(value as object, k));
}

// Same shape the server admits for decryption shares.
const decShares: Schema = obj({
  proto: lit(PROTO_ID), type: lit('dec-shares'), j: int(1, 32),
  shares: arr(obj({ contest: str(64), opt: str(64), M: hex(32), c: hex(32), s: hex(32) }), 1, 16384),
});

export interface RelayedRecord {
  packet: AdminPacket;
  record: unknown;
  type: EntryType;
  trustee: { index: number; name: string };
}

export async function checkTrusteeRelay(text: string, snapshot: AdminSnapshot): Promise<RelayedRecord> {
  const s = adminSnapshot(snapshot.election, snapshot.pin, snapshot.manifest.election_id);
  const m = s.manifest;
  if (utf8(text).length > MAX_ADMIN_BYTES) throw new RelayRefusal('size');
  if (looksPrivate(text)) throw new RelayRefusal('private');
  let packet: AdminPacket;
  try { packet = parseQvJson(text) as unknown as AdminPacket; } catch { throw new RelayRefusal('format'); }
  if (packet === null || typeof packet !== 'object' || Object.keys(packet).sort().join(',') !== 'body,header' ||
      typeof packet.header !== 'string' || typeof packet.body !== 'string') throw new RelayRefusal('format');
  const header = b64uDecode(packet.header), body = b64uDecode(packet.body);
  if (!header || !body) throw new RelayRefusal('format');
  const decoded = decodeHeader(header);
  if (!decoded.ok) throw new RelayRefusal('format');
  if (decoded.value.origin !== logOrigin(m)) throw new RelayRefusal('binding');
  const keys = new Map(m.trustees.map((t) => [bytesToHex(authorKeyId('ed25519', hexToBytes(t.sign_pk, 32))), t]));
  const trustee = keys.get(bytesToHex(decoded.value.author));
  if (!trustee) throw new RelayRefusal('signer');
  const checked = checkEntry(header, body, logOrigin(m), () => hexToBytes(trustee.sign_pk, 32), 0);
  if (!checked.ok) throw new RelayRefusal('signer');
  const type = checked.value.type;
  let record: { body?: { type?: string; i?: number; j?: number; accuser?: number }; sig?: Sig };
  try { record = parseQvJson(body) as typeof record; } catch { throw new RelayRefusal('format'); }
  const inner = record?.body?.type;
  const schemas: Partial<Record<EntryType, Record<string, Schema>>> = {
    dkg_round1: { 'dkg-commit': S.dkgCommit, 'dkg-dealing': S.dkgDealing(m.t) },
    dkg_round2: { 'dkg-shares': S.dkgShares },
    dkg_complaint: { 'dkg-complaint': S.dkgComplaint },
    key_confirm: { 'dkg-keyconf': S.dkgKeyconf },
    decryption_share: { 'dec-shares': decShares },
  };
  const bodies = schemas[type];
  if (!bodies || typeof inner !== 'string' || !Object.hasOwn(bodies, inner)) throw new RelayRefusal('type');
  if (check(S.signed(bodies[inner]!), record) !== null) throw new RelayRefusal('schema');
  const index = record.body!.i ?? record.body!.j ?? record.body!.accuser;
  if (index !== trustee.index) throw new RelayRefusal('signer');
  let scope = hexToBytes(s.pin, 32);
  if (type === 'decryption_share') {
    const context = await deriveElectionContext([{ seq: 0, record: s.election.manifest }, ...s.election.log.map((e) => ({ seq: e.seq, record: e.entry }))], s.pin, s.election.roll.length);
    if (!context.ok) throw new RelayRefusal('binding');
    scope = context.value.params.ctx;
  }
  // The inner signature is over this election's manifest hash or context, so a record from another election fails here.
  if (!verifySig(scope, inner, record.body, record.sig!, trustee.sign_pk)) throw new RelayRefusal('binding');
  return { packet: { header: packet.header, body: packet.body }, record, type, trustee: { index: trustee.index, name: trustee.name } };
}
