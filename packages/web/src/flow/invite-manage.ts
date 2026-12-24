// Invitation management over the existing signed routes. Codes exist only in the returned values; nothing is stored.
import { systemRng, type Rng } from '@quietvote/crypto';
import type { ApiClient } from '../api/client.ts';
import type { InviteSummary } from '../api/types.ts';
import { b64uEncode } from '../util/hex.ts';
import { MAX_INVITES_PER_REQUEST, type PublishedInvite } from './publish.ts';

export type InviteClient = Pick<ApiClient, 'listInvites' | 'revokeInvite' | 'createInvites'>;
const MAX_PAGES = 500;

export async function listAllInvites(client: Pick<InviteClient, 'listInvites'>, id: string): Promise<InviteSummary[]> {
  const items: InviteSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await client.listInvites(id, cursor);
    items.push(...r.items);
    if (r.next_cursor === null) return items;
    if (cursor !== undefined && r.next_cursor <= cursor) break;
    cursor = r.next_cursor;
  }
  throw new Error('invitation list did not end');
}

export interface InviteCounts { total: number; unused: number; registered: number; revoked: number; expired: number }
const isUnused = (i: InviteSummary): boolean => i.state === 'issued' || i.state === 'sent';
const isExpired = (i: InviteSummary, nowMs: number): boolean => i.state === 'expired' || (isUnused(i) && i.expires_at !== null && Date.parse(i.expires_at) <= nowMs);
/** Unused invitations that can still be revoked (expired ones are included: revoking them is harmless). */
export const unusedIds = (items: readonly InviteSummary[]): string[] => items.filter(isUnused).map((i) => i.invite_id);
export function inviteCounts(items: readonly InviteSummary[], nowMs: number): InviteCounts {
  const c: InviteCounts = { total: items.length, unused: 0, registered: 0, revoked: 0, expired: 0 };
  for (const i of items) {
    if (isExpired(i, nowMs)) c.expired++;
    else if (isUnused(i)) c.unused++;
    else if (i.state === 'registered') c.registered++;
    else if (i.state === 'revoked') c.revoked++;
  }
  return c;
}

/** Revocation is idempotent, so a failed run can simply be repeated. Stops at the first failure. */
export async function revokeInvites(client: Pick<InviteClient, 'revokeInvite'>, id: string, ids: readonly string[], current: () => boolean = () => true): Promise<{ revoked: number; error?: unknown }> {
  let revoked = 0;
  for (const invite of ids) {
    if (!current()) break;
    try { await client.revokeInvite(id, invite); } catch (error) { return { revoked, error }; }
    revoked++;
  }
  return { revoked };
}

/** One request, retried with the same key until it has an answer. */
export interface InviteRequest { key: string; count: number }
export function inviteRequest(count: number, rng: Rng = systemRng): InviteRequest {
  if (!Number.isInteger(count) || count < 1 || count > MAX_INVITES_PER_REQUEST) throw new RangeError('invitation count');
  return { key: b64uEncode(rng.bytes(16)), count };
}
export type IssueResult =
  | { kind: 'issued'; invites: PublishedInvite[] }
  /** An earlier attempt with this key succeeded and its codes are gone. Revoke the unused invitations and issue again. */
  | { kind: 'withheld'; count: number };
export async function issueInvites(client: Pick<InviteClient, 'createInvites'>, id: string, request: InviteRequest): Promise<IssueResult> {
  const r = await client.createInvites(id, request.count, request.key);
  return r.invites.some((i) => i.code === undefined) ? { kind: 'withheld', count: r.invites.length } : { kind: 'issued', invites: r.invites };
}
