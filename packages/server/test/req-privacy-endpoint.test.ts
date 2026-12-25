// @verifies QV-26-REQ-050, QV-25-REQ-004
// The published log policy follows the running configuration; the descriptor names the source only when configured.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig, type ServerOptions } from '../src/config.ts';
import { LOG_ALLOWLIST } from '../src/logger.ts';
import { privacyPolicy } from '../src/privacy.ts';
import { World } from './helpers/world.ts';

async function served(server: Partial<ServerOptions>): Promise<{ policy: any; instance: any; logs: string }> {
  const w = new World({ seed: 'privacy', n: 3, t: 2, voters: 0, server });
  await w.start();
  try {
    const policy = await w.get('/.well-known/quietvote/privacy', { 'user-agent': 'canary-agent', referer: 'https://canary.invalid/' });
    assert.equal(policy.status, 200, policy.text);
    const instance = await w.get('/api/v1/instance');
    return { policy: policy.json, instance: instance.json, logs: w.logs.join('\n') };
  } finally { await w.stop(); }
}

test('the endpoint publishes the policy of the running configuration', { timeout: 60_000 }, async () => {
  const plain = await served({});
  assert.deepEqual(plain.policy.application_log.fields, [...LOG_ALLOWLIST].sort());
  assert.equal(plain.policy.application_log.client_address, false);
  assert.equal(plain.policy.application_log.user_agent, false);
  assert.equal(plain.policy.listener, 'tcp');
  assert.equal(plain.policy.client_address_use.source, 'peer_address_prefix');
  assert.match(plain.policy.scope, /proxy.*may log more/);
  assert.equal(plain.instance.source_url, null);
  for (const canary of ['canary-agent', 'canary.invalid', '127.0.0']) assert.equal(plain.logs.includes(canary), false, canary);

  const proxied = await served({ bucketHeader: 'x-net-bucket', sourceUrl: 'https://code.example.org/quietvote/commit/abc' });
  assert.equal(proxied.policy.client_address_use.source, 'proxy_header');
  assert.equal(proxied.instance.source_url, 'https://code.example.org/quietvote/commit/abc');
});

test('onion and metrics settings show in the policy', () => {
  const cfg = resolveConfig({ dataDir: '/nonexistent', metrics: { port: 9100 } });
  assert.equal(privacyPolicy(cfg).metrics_listener, true);
  assert.equal(privacyPolicy({ ...cfg, onion: {} as never }).listener, 'unix_socket');
});

test('source_url is https only, without credentials', () => {
  for (const sourceUrl of ['http://example.org/src', 'ftp://example.org/src', 'https://user:pw@example.org/src', 'not a url', '']) {
    assert.throws(() => resolveConfig({ dataDir: '/nonexistent', sourceUrl }), /sourceUrl/, sourceUrl);
  }
  assert.equal(resolveConfig({ dataDir: '/nonexistent' }).sourceUrl, undefined);
});
