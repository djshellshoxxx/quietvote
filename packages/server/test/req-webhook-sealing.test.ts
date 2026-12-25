// @verifies QV-28-REQ-009
// An election-bound webhook is sealed under the election DEK; deleting the election makes its secrets unrecoverable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { utf8 } from '@quietvote/crypto';
import { open as unseal, seal } from '../src/kek.ts';
import { signDelivery } from '../src/webhooks.ts';
import type { WebhookRequest } from '../src/ssrf.ts';
import { World } from './helpers/world.ts';

interface Row { webhook_id: string; election_id: string | null; url_enc: Uint8Array; secret_enc: Uint8Array }
const URL_ = 'https://hooks.example.com/qv';
const sent: WebhookRequest[] = [];
const server = {
  webhookResolver: async () => [{ address: '93.184.216.34', family: 4 as const }],
  webhookTransport: async (req: WebhookRequest) => { sent.push(req); return { status: 200, truncated: false }; },
};

const row = (w: World, id: string): Row | undefined => w.server.env.control.webhook(id) as Row | undefined;
const kekOpens = (w: World, r: Row, field: 'url' | 'secret'): boolean => {
  try { unseal(w.server.env.kek.unsafeExport(), r[`${field}_enc`], `webhook:${r.webhook_id}:${field}`); return true; }
  catch { return false; }
};
const dekOf = (w: World): Uint8Array =>
  unseal(w.server.env.kek.unsafeExport(), w.server.env.control.election(w.electionId)!.dek_wrapped!, `dek:${w.electionId}`);

async function world(seed: string): Promise<World> {
  const w = new World({ seed, n: 3, t: 2, voters: 3, witnessQuorum: 0, server });
  await w.start();
  await w.setupOrgAndElection();
  return w;
}

test('election webhooks use the DEK, organization-wide webhooks the KEK, and both deliver', { timeout: 60_000 }, async () => {
  const w = await world('hook-dek');
  try {
    const bound = await w.server.webhooks.create(w.orgId, URL_, ['entry'], w.electionId);
    const wide = await w.server.webhooks.create(w.orgId, URL_, ['entry'], undefined);
    for (const field of ['url', 'secret'] as const) {
      assert.equal(kekOpens(w, row(w, bound.row.webhook_id)!, field), false);
      assert.equal(kekOpens(w, row(w, wide.row.webhook_id)!, field), true);
    }
    assert.equal(new TextDecoder().decode(unseal(dekOf(w), row(w, bound.row.webhook_id)!.secret_enc, `webhook:${bound.row.webhook_id}:secret`)), bound.secret.unsafeExport());
    assert.equal(w.server.webhooks.view(row(w, bound.row.webhook_id) as never).url, URL_);
    sent.length = 0;
    await w.publishManifest();
    await w.server.webhooks.idle();
    for (const made of [bound, wide]) {
      const req = sent.find((r) => r.headers['QV-Webhook-Id']!.startsWith(made.row.webhook_id));
      assert.ok(req, 'delivered');
      assert.equal(req.headers['QV-Webhook-Signature'], signDelivery(made.secret.unsafeExport(), Number(req.headers['QV-Webhook-Timestamp']),
        req.headers['QV-Webhook-Id']!, Buffer.from(req.body).toString()), 'signed with the secret issued at registration');
    }
  } finally { await w.stop(); }
});

test('rows sealed under the KEK open after restart and are resealed under the DEK', { timeout: 60_000 }, async () => {
  const w = await world('hook-legacy');
  try {
    w.server.env.control.insertWebhook({ webhook_id: 'legacy', org_id: w.orgId, election_id: w.electionId, events: '["entry"]',
      url_enc: seal(w.server.env.kek.unsafeExport(), utf8(URL_), 'webhook:legacy:url'),
      secret_enc: seal(w.server.env.kek.unsafeExport(), utf8('whsec_legacy'), 'webhook:legacy:secret') });
    await w.server.stop();
    await w.start();
    const after = row(w, 'legacy')!;
    assert.equal(kekOpens(w, after, 'url'), false);
    assert.equal(kekOpens(w, after, 'secret'), false);
    assert.equal(new TextDecoder().decode(unseal(dekOf(w), after.secret_enc, 'webhook:legacy:secret')), 'whsec_legacy');
    assert.equal(w.server.webhooks.view(after as never).url, URL_);
    await w.server.stop(); // a second start leaves a resealed row alone
    await w.start();
    assert.deepEqual(row(w, 'legacy')!.secret_enc, after.secret_enc);
  } finally { await w.stop(); }
});

test('deleting the election removes its webhooks and leaves restored rows unopenable', { timeout: 60_000 }, async () => {
  const w = await world('hook-erase');
  try {
    const made = await w.server.webhooks.create(w.orgId, URL_, ['entry'], w.electionId);
    const saved = { ...row(w, made.row.webhook_id)! };
    const wrapped = Buffer.from(w.server.env.control.election(w.electionId)!.dek_wrapped!);
    assert.ok(wrapped.length > 0);
    await w.server.pool.remove(w.electionId);
    assert.equal(row(w, made.row.webhook_id), undefined);
    const control = w.server.env.control;
    assert.equal(control.db.prepare('SELECT dek_wrapped FROM election_registry WHERE election_id=?').get(w.electionId)!['dek_wrapped'], null);
    // The rows come back (restored control data) but the DEK does not: the KEK alone opens nothing.
    control.insertWebhook({ webhook_id: saved.webhook_id, org_id: w.orgId, election_id: w.electionId, events: '["entry"]',
      url_enc: saved.url_enc, secret_enc: saved.secret_enc });
    assert.equal(kekOpens(w, saved, 'url'), false);
    assert.equal(kekOpens(w, saved, 'secret'), false);
    assert.throws(() => w.server.webhooks.view(row(w, saved.webhook_id) as never));
    await w.server.stop();
    await w.start();
    assert.equal(row(w, saved.webhook_id), undefined, 'startup removes rows of a deleted election');
  } finally { await w.stop(); }
});
