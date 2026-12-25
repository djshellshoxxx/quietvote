// QV-28-REQ-009: a webhook bound to an election seals its URL and secret under that election's DEK, so deleting the
// election (which destroys the wrapped DEK) leaves them unrecoverable. Organization-wide webhooks stay on the KEK, as do
// imported mirrors, which have no DEK.
import { open as unseal, openSecret, seal } from './kek.ts';
import type { Secret } from './secret.ts';

interface Sealed { webhook_id: string; election_id: string | null; url_enc: Uint8Array; secret_enc: Uint8Array }
export type WebhookField = 'url' | 'secret';
const aad = (id: string, field: WebhookField): string => `webhook:${id}:${field}`;

/** Runs `use` with the key of this binding. `dekWrapped` is the registry value of the bound election, if any. */
export function withWebhookKey<T>(kek: Secret<Uint8Array>, electionId: string | null, dekWrapped: Uint8Array | null, use: (key: Uint8Array) => T): T {
  if (electionId === null || dekWrapped === null) return use(kek.unsafeExport());
  const dek = openSecret(kek.unsafeExport(), dekWrapped, `dek:${electionId}`);
  try { return use(dek.unsafeExport()); }
  finally { dek.unsafeExport().fill(0); }
}

export function sealField(key: Uint8Array, webhookId: string, field: WebhookField, value: string): Uint8Array {
  return seal(key, new TextEncoder().encode(value), aad(webhookId, field));
}

export function openField(key: Uint8Array, row: Sealed, field: WebhookField): Uint8Array {
  return unseal(key, field === 'url' ? row.url_enc : row.secret_enc, aad(row.webhook_id, field));
}

/** The plaintext of a row sealed the old way (under the KEK), or undefined when the KEK does not open it. */
export function openLegacy(kek: Secret<Uint8Array>, row: Sealed, field: WebhookField): Uint8Array | undefined {
  try { return openField(kek.unsafeExport(), row, field); }
  catch { return undefined; }
}
