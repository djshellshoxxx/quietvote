// Organizer console views over a minimal DOM: refusals, confirmations and byte-identical retry.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { hashLeaf, signPromise } from '@quietvote/board';
import { bytesToHex } from '@quietvote/crypto';
import { logOrigin, type ElectionBundle } from '@quietvote/protocol';
import { bundleOf, clone, kp, setup, type Sim } from '../../protocol/test/helpers/sim.ts';
import type { ApiClient } from '../src/api/client.ts';
import { ApiError } from '../src/api/errors.ts';
import type { AppendResult, InviteSummary } from '../src/api/types.ts';
import { adminSnapshot } from '../src/flow/admin.ts';
import { looksPrivate } from '../src/flow/relay.ts';
import { organizerStatus } from '../src/flow/status.ts';
import { createTranslator, type MessageKey } from '../src/i18n/index.ts';
import { defaultDeps } from '../src/key/keystore.ts';
import { MemoryStorage } from '../src/key/storage.ts';
import { createSigner } from '../src/key/signer.ts';
import { ACTION_KEYS, adminPanel } from '../src/ui/admin.ts';
import { controlPanel } from '../src/ui/control.ts';
import type { Announcer } from '../src/ui/dom.ts';
import { invitePanel } from '../src/ui/invite-manage.ts';
import { statusView } from '../src/ui/status.ts';
import { b64uDecode, b64uEncode } from '../src/util/hex.ts';

class Element {
  children: Element[] = []; attrs = new Map<string, string>(); listeners = new Map<string, (e: unknown) => void>();
  value = ''; files: { size: number; text(): Promise<string> }[] = []; id = ''; readonly tag: string; private text: string;
  constructor(tag: string, text = '') { this.tag = tag; this.text = text; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  removeAttribute(k: string) { this.attrs.delete(k); }
  addEventListener(k: string, f: (e: unknown) => void) { this.listeners.set(k, f); }
  append(...c: Element[]) { this.children.push(...c); }
  get firstChild() { return this.children[0]; }
  removeChild(c: Element) { this.children.splice(this.children.indexOf(c), 1); }
  get textContent(): string { return this.text + this.children.map((c) => c.textContent).join(''); }
  set textContent(text: string) { this.text = text; this.children = []; }
  find(p: (x: Element) => boolean): Element[] { return [...(p(this) ? [this] : []), ...this.children.flatMap((c) => c.find(p))]; }
  click() { this.listeners.get('click')?.({}); }
}
Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: (tag: string) => new Element(tag), createTextNode: (text: string) => new Element('#text', text) } });

const tr = createTranslator('en');
const say = { say() {} } as unknown as Announcer;
const error = (): HTMLElement => new Element('p', 'error') as unknown as HTMLElement;
let sim: Sim, election: ElectionBundle;
before(async () => { sim = await setup({ seed: 'console-ui', n: 3, t: 2, voters: 3 }); election = clone(bundleOf(sim)); election.log = []; });

const view = (element: unknown) => {
  const root = element as Element;
  const button = (key: MessageKey) => root.find((x) => x.tag === 'button' && x.textContent === tr.t(key))[0]!;
  const idle = async (node: Element = root) => {
    const deadline = Date.now() + 10_000;
    do await new Promise<void>((r) => setTimeout(r, 2)); while (node.attrs.get('aria-busy') === 'true' && Date.now() < deadline);
    assert.notEqual(node.attrs.get('aria-busy'), 'true');
  };
  const password = () => root.find((x) => x.attrs.get('type') === 'password')[0]!;
  return { root, button, idle, password, has: (key: MessageKey) => root.textContent.includes(tr.t(key)) };
};
const accept = (header: string): AppendResult => {
  const r = signPromise(kp('console-ui', 'log').secretKey, logOrigin(sim.manifest), 1, hashLeaf(b64uDecode(header)!), 1000);
  return { status: 'sequenced', receipt: { origin: r.origin, seq: r.seq, leaf_hash: b64uEncode(r.leafHash), promise_sig: b64uEncode(r.promiseSig),
    promise: { sequenced_at: r.sequencedAt, checkpoint_deadline: r.checkpointDeadline } } };
};

test('secret files are recognised by shape and never reach the server or the signer', async () => {
  for (const secret of ['QVBUNDL1\u0012binary', ['-----BEGIN', 'PRIVATE KEY-----'].join(' '), JSON.stringify({ v: 1, kdf: 'argon2id', ct: 'ab' }), JSON.stringify({ bundle_version: 1, sk_sign: 'ab' })]) {
    assert.equal(looksPrivate(secret), true, secret.slice(0, 12));
  }
  assert.equal(looksPrivate(JSON.stringify({ header: 'aa', body: 'bb' })), false);
  let requests = 0, unlocks = 0;
  const panel = adminPanel({ tr, say, apiId: sim.manifest.election_id, storage: new MemoryStorage(), keyDeps: defaultDeps, current: () => true, download: () => {}, error,
    api: { exportJson: async () => { requests++; return election; }, tallyDraft: async () => undefined, postEntry: async () => { requests++; throw new Error('unexpected'); } },
    unlock: async () => { unlocks++; return createSigner(sim.coord[0]!.secretKey.slice()); } });
  const v = view(panel.element);
  const file = v.root.find((x) => x.attrs.get('type') === 'file')[0]!;
  file.files = [{ size: 30, text: async () => 'QVBUNDL1 sealed trustee bundle' }];
  for (const key of ['qv.admin.relay', 'qv.admin.cosign', 'qv.admin.restore'] as const) {
    v.button(key).click(); await v.idle();
    assert.ok(v.has('qv.console.relay.private'), key);
  }
  assert.deepEqual([requests, unlocks], [0, 0]);
});

// server/src: 400 decode/limits, 403 author or roll, 404 unknown election, 409 other bytes or wrong phase, 413 size, 422 origin.
// Identical bytes that landed are answered from the nonce lookup before any phase or author check (election.ts precheck).
for (const [status, code, released] of [
  [400, 'MALFORMED_ENTRY', true], [403, 'AUTHOR_NOT_AUTHORIZED', true], [404, 'NOT_FOUND', true], [409, 'WRONG_PHASE', true], [409, 'STATE_CONFLICT', true],
  [413, 'ENTRY_TOO_LARGE', true], [422, 'ORIGIN_MISMATCH', true], [401, 'BAD_SIGNATURE', false], [429, 'RATE_LIMITED', false], [500, 'INTERNAL', false],
  [503, 'QUARANTINED', false], [200, 'BAD_RESPONSE', false], [0, 'NETWORK', false],
] as const) {
  test(`lifecycle packet after ${status} ${code} ${released ? 'can' : 'cannot'} be discarded`, async () => {
    const panel = adminPanel({ tr, say, apiId: sim.manifest.election_id, storage: new MemoryStorage(), keyDeps: defaultDeps, current: () => true, download: () => {}, error,
      api: { exportJson: async () => election, tallyDraft: async () => undefined, postEntry: async () => { throw new ApiError({ status, code }); } },
      unlock: () => createSigner(sim.coord[0]!.secretKey.slice()) });
    const v = view(panel.element);
    v.root.find((x) => x.attrs.get('maxlength') === '64')[0]!.value = bytesToHex(sim.mh);
    v.root.find((x) => x.tag === 'select')[0]!.value = 'dkg-open';
    v.button('qv.admin.prepare').click(); await v.idle();
    v.button('qv.admin.submit').click(); await v.idle();
    assert.equal(v.button('qv.key.cancel').attrs.has('disabled'), !released);
    assert.equal(v.has('qv.admin.uncertain'), !released);
  });
}

test('a released packet stays released while an unknown outcome stays held', async () => {
  let failure = new ApiError({ status: 0, code: 'NETWORK' });
  const panel = adminPanel({ tr, say, apiId: sim.manifest.election_id, storage: new MemoryStorage(), keyDeps: defaultDeps, current: () => true, download: () => {}, error,
    api: { exportJson: async () => election, tallyDraft: async () => undefined, postEntry: async () => { throw failure; } },
    unlock: () => createSigner(sim.coord[0]!.secretKey.slice()) });
  const v = view(panel.element);
  v.root.find((x) => x.attrs.get('maxlength') === '64')[0]!.value = bytesToHex(sim.mh);
  v.root.find((x) => x.tag === 'select')[0]!.value = 'dkg-open';
  v.button('qv.admin.prepare').click(); await v.idle();
  v.button('qv.admin.submit').click(); await v.idle();
  assert.equal(v.button('qv.key.cancel').attrs.has('disabled'), true);
  failure = new ApiError({ status: 409, code: 'WRONG_PHASE' });
  v.button('qv.admin.submit').click(); await v.idle();
  assert.ok(v.has('qv.console.rejected'));
  assert.equal(v.button('qv.key.cancel').attrs.has('disabled'), false);
});

function controls(answer: boolean) {
  const state = { posts: [] as string[], unlocks: 0, asked: [] as string[][], fail: undefined as ApiError | undefined, accepted: 0 };
  const panel = controlPanel({ tr, say, apiId: sim.manifest.election_id, pin: () => bytesToHex(sim.mh), current: () => true, error, download: () => {},
    api: { exportJson: async () => election, postEntry: async (_id, header, body) => {
      state.posts.push(header + body);
      if (state.fail) throw state.fail;
      return accept(header);
    } },
    unlock: () => { state.unlocks++; return createSigner(sim.coord[0]!.secretKey.slice()); },
    confirm: async (o) => { state.asked.push(o.lines); return answer; }, accepted: () => { state.accepted++; } });
  const v = view(panel.element);
  const [action, reason] = v.root.find((x) => x.tag === 'select');
  action!.value = 'cancel';
  return { ...v, state, action: action!, reason: reason! };
}

test('election controls need a reason and a confirmation before anything is sent', async () => {
  const c = controls(false);
  c.password().value = 'a private passphrase';
  c.button('qv.console.reviewControl').click(); await c.idle();
  assert.ok(c.has('qv.console.control.reason'));
  assert.equal(c.state.unlocks, 0);
  c.reason.value = 'AVAILABILITY';
  c.password().value = 'a private passphrase';
  c.button('qv.console.reviewControl').click(); await c.idle();
  assert.equal(c.password().value, '');
  assert.ok(c.state.asked[0]!.includes(tr.t('qv.console.cancelEffect')));
  assert.ok(c.has('qv.console.notSent'));
  assert.deepEqual(c.state.posts, []);
});

test('a confirmed control is retried byte for byte after an uncertain delivery', async () => {
  const c = controls(true);
  c.reason.value = 'OTHER';
  c.state.fail = new ApiError({ status: 0, code: 'NETWORK' });
  c.button('qv.console.reviewControl').click(); await c.idle();
  assert.ok(c.has('qv.admin.uncertain'));
  assert.equal(c.button('qv.console.reviewControl').attrs.has('disabled'), true);
  c.state.fail = undefined;
  c.button('qv.console.retrySame').click(); await c.idle();
  assert.equal(c.state.posts.length, 2);
  assert.equal(c.state.posts[0], c.state.posts[1]);
  assert.equal(c.state.accepted, 1);
  assert.equal(c.state.unlocks, 1);
});

test('invitation panel revokes only after confirmation and reports closed registration', async () => {
  const items: InviteSummary[] = [
    { invite_id: 'a', state: 'issued', created_at: '2026-01-01T00:00:00Z', expires_at: null },
    { invite_id: 'b', state: 'registered', created_at: '2026-01-01T00:00:00Z', expires_at: null },
  ];
  let answer = false;
  const revoked: string[] = [];
  const client = {
    listInvites: async () => ({ items, next_cursor: null }),
    revokeInvite: async (_id: string, invite: string) => { revoked.push(invite); },
    createInvites: async () => { throw new ApiError({ status: 403, code: 'REGISTRATION_CLOSED' }); },
  } as unknown as ApiClient;
  const panel = invitePanel({ tr, say, apiId: 'e', env: { origin: 'https://example.test', copyLabel: String, copy: () => {} }, current: () => true, error,
    confirm: async () => answer, signed: (_phrase, use) => use(client) });
  const v = view(panel.element);
  v.button('qv.console.invite.revoke').click(); await v.idle();
  assert.deepEqual(revoked, []);
  answer = true;
  v.button('qv.console.invite.revoke').click(); await v.idle();
  assert.deepEqual(revoked, ['a']);
  v.root.find((x) => x.attrs.get('type') === 'number')[0]!.value = '2';
  v.button('qv.org.invites').click(); await v.idle();
  assert.ok(v.has('qv.console.invite.closed'));
});

test('status shows the stage and leaves an unread trustee share count unknown', async () => {
  const snapshot = adminSnapshot(election, bytesToHex(sim.mh), sim.manifest.election_id);
  const status = await organizerStatus(snapshot, { now: 0 });
  assert.equal(status.records.decryptionShares, undefined);
  const v = view(statusView(tr, status, ACTION_KEYS));
  assert.ok(v.has('qv.status.draft'));
  assert.ok(v.has('qv.console.pending'));
  assert.equal(v.root.find((x) => x.attrs.get('aria-current') === 'step').length, 1);
});
