import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ed25519Keypair, streamRng } from '@quietvote/crypto';
import { MAX_BACKUP_FILE_BYTES, checkKeyBackup, readBackupAcknowledgement, recordBackupAcknowledgement } from '../src/flow/key-backup.ts';
import { defaultDeps, FLOOR_PARAMS, KeyError, serializeContainer, wrapSeed } from '../src/key/keystore.ts';
import { MemoryStorage } from '../src/key/storage.ts';

const seed = streamRng('backup-check-key').bytes(32), publicKey = ed25519Keypair(seed).publicKey;
const passphrase = 'correct horse battery staple';
const wrapped = await wrapSeed(seed, passphrase, { ...defaultDeps(), rng: streamRng('backup-check-wrap') }, FLOOR_PARAMS);
const text = serializeContainer(wrapped.container);

test('backup check accepts the actual full key and refuses wrong password, changed bytes and another public key', async () => {
  await checkKeyBackup(text, passphrase, publicKey);
  await assert.rejects(checkKeyBackup(text, 'a different passphrase', publicKey), KeyError);
  await assert.rejects(checkKeyBackup(text.replace('"v":1', '"v":2'), passphrase, publicKey), KeyError);
  const another = publicKey.slice(); another[31] = another[31]! ^ 1;
  await assert.rejects(checkKeyBackup(text, passphrase, another), (error: unknown) => error instanceof KeyError && error.code === 'E_KEY_MISMATCH');
  await assert.rejects(checkKeyBackup(' '.repeat(MAX_BACKUP_FILE_BYTES + 1), passphrase, publicKey), KeyError);
});

test('backup acknowledgements bind full key and context, preserve preferences and disappear on device clear', async () => {
  const storage = new MemoryStorage(), binding = { context: 'https://a.example/election', publicKey };
  await storage.putKey('voter', wrapped.container);
  assert.equal(await readBackupAcknowledgement(storage, binding), undefined);
  assert.equal(await recordBackupAcknowledgement(storage, binding, 'waived', () => true), true);
  assert.equal(await readBackupAcknowledgement(storage, binding), 'waived');
  assert.equal(await readBackupAcknowledgement(storage, { ...binding, context: 'https://b.example/election' }), undefined);
  const another = publicKey.slice(); another[31] = another[31]! ^ 1;
  assert.equal(await readBackupAcknowledgement(storage, { ...binding, publicKey: another }), undefined);
  await storage.updateSettings((settings) => ({ ...settings, sharedDevice: true }));
  const copy = await storage.getSettings(); copy.backupAcknowledgements![Object.keys(copy.backupAcknowledgements!)[0]!] = 'restored';
  assert.equal(await readBackupAcknowledgement(storage, binding), 'waived', 'a returned settings map cannot mutate saved evidence');
  assert.deepEqual(await storage.getKey('voter'), wrapped.container);
  await storage.clearAll(); assert.equal(await readBackupAcknowledgement(storage, binding), undefined);
});

test('abandoned or failed acknowledgement writes never authorize enrollment', async () => {
  const storage = new MemoryStorage(), binding = { context: 'board/election', publicKey };
  assert.equal(await recordBackupAcknowledgement(storage, binding, 'restored', () => false), false);
  assert.equal(await readBackupAcknowledgement(storage, binding), undefined);
  storage.updateSettings = async () => { throw new Error('storage refused'); };
  await assert.rejects(recordBackupAcknowledgement(storage, binding, 'waived', () => true), /storage refused/);
  assert.equal(await readBackupAcknowledgement(storage, binding), undefined);
});

test('backup checks wipe the decrypted seed after both acceptance and a full-key mismatch', async (t) => {
  const originalSlice = Uint8Array.prototype.slice, before = seed.slice();
  const unwrapped: Uint8Array[] = [];
  // Observe the actual decrypted seed copy without replacing authentication or the backup checker.
  const spy = t.mock.method(Uint8Array.prototype, 'slice', function(this: Uint8Array, start?: number, end?: number) {
    const result = originalSlice.call(this, start, end);
    if (this.length === 64 && start === 0 && end === 32 && seed.every((byte, i) => result[i] === byte)) unwrapped.push(result);
    return result;
  });
  try {
    await checkKeyBackup(text, passphrase, publicKey);
    assert.equal(unwrapped.length, 1);
    assert.ok(unwrapped[0]!.every((byte) => byte === 0), 'accepted backup leaves no unwrapped seed copy');
    const another = publicKey.slice(); another[31] = another[31]! ^ 1;
    await assert.rejects(checkKeyBackup(text, passphrase, another), (error: unknown) => error instanceof KeyError && error.code === 'E_KEY_MISMATCH');
    assert.equal(unwrapped.length, 2);
    assert.ok(unwrapped[1]!.every((byte) => byte === 0), 'mismatched backup leaves no unwrapped seed copy');
    assert.deepEqual(seed, before, 'the caller-owned fixture is not modified');
  } finally { spy.mock.restore(); }
});

test('backup size limit accepts the exact byte boundary and rejects oversized UTF-8 before any KDF', async () => {
  const atLimit = text + ' '.repeat(MAX_BACKUP_FILE_BYTES - Buffer.byteLength(text, 'utf8'));
  assert.equal(Buffer.byteLength(atLimit, 'utf8'), MAX_BACKUP_FILE_BYTES);
  await checkKeyBackup(atLimit, passphrase, publicKey);
  const multibyte = 'é'.repeat(MAX_BACKUP_FILE_BYTES / 2 + 1);
  assert.ok(multibyte.length < MAX_BACKUP_FILE_BYTES);
  assert.ok(Buffer.byteLength(multibyte, 'utf8') > MAX_BACKUP_FILE_BYTES);
  let derived = 0;
  const defaults = defaultDeps();
  const deps = { ...defaults, kdf: async (...args: Parameters<typeof defaults.kdf>) => { derived++; return defaults.kdf(...args); } };
  for (const oversized of [atLimit + ' ', multibyte]) {
    await assert.rejects(checkKeyBackup(oversized, passphrase, publicKey, deps),
      (error: unknown) => error instanceof KeyError && error.code === 'E_KEY_FORMAT' && error.message === 'backup is too large');
  }
  assert.equal(derived, 0);
});

test('acknowledgement completion after its view becomes stale never permits enrollment', async () => {
  for (const phase of ['before commit', 'after commit']) {
    const storage = new MemoryStorage(), binding = { context: 'board/election', publicKey };
    const update = storage.updateSettings.bind(storage);
    let current = true, release!: () => void, entered!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    storage.updateSettings = async (change, stillCurrent) => {
      const saved = phase === 'after commit' ? await update(change, stillCurrent) : undefined;
      entered(); await held;
      return phase === 'before commit' ? update(change, stillCurrent) : saved;
    };
    const recording = recordBackupAcknowledgement(storage, binding, 'waived', () => current);
    try {
      await ready;
      current = false; release();
      assert.equal(await recording, false, phase);
      assert.equal(await readBackupAcknowledgement(storage, binding), phase === 'before commit' ? undefined : 'waived');
    } finally { release(); }
  }
});
