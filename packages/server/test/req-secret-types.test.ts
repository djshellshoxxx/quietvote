// @verifies QV-30-REQ-005
// The server's own secrets never show in a log line, an inspection, a JSON encoding or a template literal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { resolveConfig } from '../src/config.ts';
import { openSecret } from '../src/kek.ts';
import { Logger } from '../src/logger.ts';
import { Secret } from '../src/secret.ts';
import { World } from './helpers/world.ts';

/** Every way the bytes or text of `value` are likely to be rendered. */
function forms(value: Uint8Array | string): string[] {
  const b = Buffer.from(value);
  const out = [b.toString('hex'), b.toString('base64'), b.toString('base64url'), [...b].join(','), [...b].join(', '),
    [...b.subarray(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join(' ')];
  return typeof value === 'string' ? [value, ...out] : out;
}

function assertHidden(name: string, secret: Secret<Uint8Array | string>, holder: unknown): void {
  const lines: string[] = [];
  const logger = new Logger((line) => lines.push(line), () => 0);
  logger.event('secret', { note: secret as never, outcome: 'ok' });
  logger.event('secret', { note: `${secret}` });
  const rendered = [
    lines.join('\n'), `${secret}`, String(holder), JSON.stringify(secret), JSON.stringify(holder),
    inspect(secret), inspect(secret, { showHidden: true, depth: 8 }), inspect(secret, { customInspect: false, showHidden: true }),
    inspect(holder, { depth: 8, breakLength: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity }),
  ].join('\n');
  // inspect wraps and groups long byte arrays, so compare with all white space removed.
  const squeeze = (s: string): string => s.replace(/\s+/g, '');
  const text = squeeze(rendered);
  for (const form of forms(secret.unsafeExport())) assert.equal(text.includes(squeeze(form)), false, `${name} leaked`);
}

test('a Secret redacts inspection and has no default serialisation', () => {
  const s = new Secret(Buffer.from('0123456789abcdef0123456789abcdef'));
  assert.equal(inspect(s), '[REDACTED]');
  assert.equal(JSON.stringify({ s }), '{"s":{}}');
  assertHidden('sample', s, { nested: [s] });
});

test('KEK, DEK, signing seeds, webhook secrets and registration tokens are held as secrets', { timeout: 60_000 }, async () => {
  const w = new World({ seed: 'secret-types', n: 3, t: 2, voters: 3, witnessQuorum: 0, server: {
    registrationMode: 'token', registrationTokens: ['registration-token-canary'],
    webhookResolver: async () => [{ address: '93.184.216.34', family: 4 as const }],
  } });
  await w.start();
  try {
    await w.setupOrgAndElection().catch(() => undefined); // token mode: the org is not needed for what follows
    const env = w.server.env;
    assertHidden('KEK', env.kek, env);
    assert.ok(env.kek instanceof Secret);
    assertHidden('registration token', env.cfg.registrationTokens[0]!, env.cfg);
    const seeded = resolveConfig({ dataDir: w.dir, releaseSeedHex: 'ab'.repeat(32) });
    assertHidden('release seed', seeded.releaseSeedHex!, seeded);
  } finally { await w.stop(); }
});

test('election keys and webhook secrets are held as secrets', { timeout: 60_000 }, async () => {
  const w = new World({ seed: 'secret-types-election', n: 3, t: 2, voters: 3, witnessQuorum: 0, server: {
    webhookResolver: async () => [{ address: '93.184.216.34', family: 4 as const }],
  } });
  await w.start();
  try {
    await w.setupOrgAndElection();
    const made = await w.server.webhooks.create(w.orgId, 'https://hooks.example.com/qv', ['entry'], w.electionId);
    assertHidden('webhook secret', made.secret, made);
    const rt = (await w.server.pool.get(w.electionId))!;
    const env = w.server.env;
    const dek = openSecret(env.kek.unsafeExport(), env.control.election(w.electionId)!.dek_wrapped!, `dek:${w.electionId}`);
    assertHidden('DEK', dek, { dek });
    const server = (rt as unknown as { srvKeys: { secretKey: Secret<Uint8Array> } }).srvKeys;
    assertHidden('server signing seed', server.secretKey, server);
    assert.ok(server.secretKey instanceof Secret);

    // The log signing key, once handed to BoardLog, shows neither from the log nor from the runtime that holds it.
    const row = rt.edb.row();
    const logSk = openSecret(dek.unsafeExport(), row.log_sk_enc!, 'log_sk');
    assertHidden('log signing key', logSk, rt.log);
    assertHidden('log signing key', logSk, rt);
  } finally { await w.stop(); }
});
