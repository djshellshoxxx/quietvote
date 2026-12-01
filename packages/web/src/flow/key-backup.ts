// QV-04-REQ-006 / QV-02-REQ-011: restoration evidence and explicit waivers stay on this client.
import { bytesToHex, utf8 } from '@quietvote/crypto';
import { KeyError, defaultDeps, parseContainer, unwrapSeed, type KeystoreDeps } from '../key/keystore.ts';
import type { DeviceStorage } from '../key/storage.ts';
import { wipe } from '../util/hex.ts';

export const MAX_BACKUP_FILE_BYTES = 64 * 1024;
export type BackupAcknowledgement = 'restored' | 'waived';
export interface BackupBinding { context: string; publicKey: Uint8Array }
const bindingId = ({ context, publicKey }: BackupBinding): string => {
  if (!context || publicKey.length !== 32) throw new KeyError('E_KEY_MISMATCH', 'missing backup identity');
  return JSON.stringify([context, bytesToHex(publicKey)]);
};

/** Authenticate a separately supplied backup without replacing, rewrapping or installing any stored key. */
export async function checkKeyBackup(text: string, passphrase: string, publicKey: Uint8Array, deps: KeystoreDeps = defaultDeps()): Promise<void> {
  if (publicKey.length !== 32) throw new KeyError('E_KEY_MISMATCH', 'invalid backup identity');
  const expected = bytesToHex(publicKey);
  if (text.length > MAX_BACKUP_FILE_BYTES || utf8(text).length > MAX_BACKUP_FILE_BYTES) throw new KeyError('E_KEY_FORMAT', 'backup is too large');
  const unwrapped = await unwrapSeed(parseContainer(text, deps.floor), passphrase, deps);
  try {
    if (bytesToHex(unwrapped.publicKey) !== expected) throw new KeyError('E_KEY_MISMATCH', 'backup restores another key');
  } finally { wipe(unwrapped.seed); }
}

export async function readBackupAcknowledgement(storage: DeviceStorage, binding: BackupBinding): Promise<BackupAcknowledgement | undefined> {
  const id = bindingId(binding), value = (await storage.getSettings()).backupAcknowledgements?.[id];
  return value === 'restored' || value === 'waived' ? value : undefined;
}

/** A successful commit and a still-current view are required before this result can permit enrollment. */
export async function recordBackupAcknowledgement(storage: DeviceStorage, binding: BackupBinding, method: BackupAcknowledgement,
  current: () => boolean): Promise<boolean> {
  const id = bindingId(binding);
  const saved = await storage.updateSettings((settings) => ({ ...settings,
    backupAcknowledgements: { ...settings.backupAcknowledgements, [id]: method } }), current);
  return current() && saved?.backupAcknowledgements?.[id] === method;
}
