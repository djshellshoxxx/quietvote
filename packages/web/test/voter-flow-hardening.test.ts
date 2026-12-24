// SPDX-License-Identifier: AGPL-3.0-or-later
// Voter flow & accessibility hardening unit tests covering receipt announcements,
// error announcement preservation, cancel focus & AbortSignal forwarding,
// malformed consistency proofs, audit memory cleanup, BCP-47 diagnostics, and failed-cast UI.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { b64, buildEntry, MerkleTree, signCheckpoint } from '@quietvote/board';
import { bytesToHex, ed25519Keypair, ed25519Sign, jcs, streamRng } from '@quietvote/crypto';
import { ballotCode, castDigest, NO_SUPERSEDES, PROTO_ID, type BallotBody } from '@quietvote/protocol';
import { ApiClient, type FetchLike } from '../src/api/client.ts';
import { ApiError, TIMEOUT } from '../src/api/errors.ts';
import type { EntryView } from '../src/api/types.ts';
import { BallotController } from '../src/flow/ballot-controller.ts';
import { diagnosticText, type DiagnosticInput } from '../src/flow/diagnostics.ts';
import { deriveElectionContext } from '../src/flow/election.ts';
import { entryRecord } from '../src/flow/entries.ts';
import { BoardIntegrityError, checkInclusion } from '../src/flow/receipt.ts';
import { checkBallotCodeEntry, lookupBallotCode } from '../src/flow/receipt-code.ts';
import { inlineSealer } from '../src/flow/seal.ts';
import { EN } from '../src/i18n/en.ts';
import { createSigner } from '../src/key/signer.ts';
import { MemoryStorage } from '../src/key/storage.ts';
import { startApp } from '../src/ui/app.ts';
import { b64uDecode, b64uEncode } from '../src/util/hex.ts';
import {
  button, dom, drain, events, get, hasButton, installDom, live, main, openStream, resetDom, root, until,
  type Element,
} from './helpers/a8-dom.ts';
import { field, startVoterBallot } from './helpers/a8-ballot.ts';
import { FakeBoard, sharedSim } from './helpers/fake-board.ts';
import { standingApi, standingFixture } from './helpers/standing-fixture.ts';

// ---------------------------------------------------------------------------
// Pure flow tests: diagnostics, malformed consistency proofs, AbortSignal, newSeal
// ---------------------------------------------------------------------------

test('diagnostics accepts valid 3-letter, script, and numeric-region BCP-47 language tags while rejecting hostile values', () => {
  const base: DiagnosticInput = {
    version: '1.2.3', build: '0123456789ab', screen: 'vote', language: 'en', storage: 'saved',
    online: true, secureContext: true, indexedDb: true, subtleCrypto: true, worker: true,
  };
  for (const tag of ['en', 'pt-BR', 'es-419', 'zh-Hans-CN', 'zh-Hans', 'en-XA', 'ar-XB', 'ast', 'fil-PH', 'sr-Cyrl-RS', 'es-Latn-419']) {
    assert.match(diagnosticText({ ...base, language: tag }), new RegExp(`^language: ${tag}$`, 'm'), `accept ${tag}`);
  }
  for (const bad of ['', 'a', 'abcd', 'en_US', 'EN-us', 'en-12', 'en-1234', 'en-US-secret', 'CANARY-https://board.example/e/1#inv=x']) {
    assert.match(diagnosticText({ ...base, language: bad }), /^language: unknown$/m, `reject ${bad}`);
  }
});

test('checkInclusion rejects malformed consistency proof base64 as E-BOARD-INCL-FAIL (not E-BOARD-FORK)', async () => {
  const ctx = new Uint8Array(32).fill(5);
  const origin = 'quietvote/v1/' + 'c'.repeat(26);
  const logKey = ed25519Keypair(new Uint8Array(32).fill(11));
  const voter = ed25519Keypair(new Uint8Array(32).fill(12));
  const tree = new MerkleTree();
  const rows: EntryView[] = [];
  for (let i = 0; i < 2; i++) {
    const body: BallotBody = { proto: PROTO_ID, type: 'ballot', ctx: bytesToHex(ctx), voter: bytesToHex(voter.publicKey), supersedes: NO_SUPERSEDES, contests: [] };
    const code = ballotCode(ctx, body);
    const rec = { intent: 'cast' as const, body, sig: bytesToHex(ed25519Sign(voter.secretKey, castDigest(ctx, code))) };
    const e = buildEntry({ origin, type: 'ballot', secretKey: voter.secretKey, publicKey: voter.publicKey, nonce: new Uint8Array(16).fill(i + 1), createdAt: 123, body: jcs(rec) });
    tree.appendLeafHash(e.leafHash);
    rows.push({ seq: i, type: 'ballot', leaf_hash: b64uEncode(e.leafHash), header_b64u: b64uEncode(e.headerBytes), body_b64u: b64uEncode(e.body) });
  }
  const note1 = signCheckpoint(origin, 1, tree.root(1), logKey.secretKey, logKey.publicKey);
  const note2 = signCheckpoint(origin, 2, tree.root(2), logKey.secretKey, logKey.publicKey);

  const api = new ApiClient({
    fetch: async (input) => {
      const u = new URL(input, 'http://board.test');
      if (u.pathname.endsWith('/log/checkpoint')) return new Response(note2);
      if (u.pathname.endsWith('/log/proof/consistency')) {
        return new Response(JSON.stringify({ old_size: 1, new_size: 2, path: ['not!valid!base64url-_'] }), { headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error(`unexpected ${input}`);
    },
  });

  await assert.rejects(
    checkInclusion({
      api, apiElectionId: 'c'.repeat(26), logPk: logKey.publicKey,
      leafHash: b64uDecode(rows[1]!.leaf_hash)!, seq: 1,
      pinned: { electionId: 'c'.repeat(26), size: 1, note: note1 }, expectedOrigin: origin,
    }),
    (e: unknown) => e instanceof BoardIntegrityError && e.code === 'E-BOARD-INCL-FAIL',
  );
});

test('BallotController.cast rejects malformed consistency proof base64 as E-BOARD-INCL-FAIL (not E-BOARD-FORK)', async () => {
  const sim = await sharedSim();
  const board = new FakeBoard(sim);
  const baseApi = new ApiClient({ fetch: board.fetch, sleep: async () => undefined });
  const all = await baseApi.allEntries(board.apiId);
  const ctxRes = await deriveElectionContext(all.entries.map((e) => ({ seq: e.seq, record: entryRecord(e) })));
  assert.ok(ctxRes.ok);

  const storage = new MemoryStorage();
  // Pin the pre-cast checkpoint so cast()'s receipt checkpoint forces a consistency proof fetch.
  const preCastNote = board.checkpoint();
  await storage.putHead({ electionId: board.apiId, size: board.tree.size, note: preCastNote });

  const malformedConsistencyApi = new ApiClient({
    fetch: async (input, init) => {
      if (input.includes('/log/proof/consistency')) {
        return new Response(JSON.stringify({ old_size: board.tree.size - 1, new_size: board.tree.size, path: ['@@@invalid-base64@@@'] }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return board.fetch(input, init);
    },
    sleep: async () => undefined,
  });

  const signer = await createSigner(sim.voters[0]!.secretKey.slice());
  const ctl = new BallotController({
    ctx: ctxRes.value, apiElectionId: board.apiId, origin: board.origin, signer,
    api: malformedConsistencyApi, sealer: inlineSealer, storage,
    rng: streamRng('malformed-cons'), logPk: board.logKey.publicKey, supersedes: NO_SUPERSEDES,
    clientBuild: 'test', now: () => 1_790_000_100,
  });
  ctl.select({ budget: ['yes'], board: ['p'] });
  ctl.review();
  await ctl.seal();
  ctl.codeRendered();
  const rep = await ctl.cast();
  assert.equal(rep?.error?.ux, 'E-BOARD-INCL-FAIL');
});

test('BallotController.newSeal clears lastAudit completely so audited selections do not linger in memory', async () => {
  const sim = await sharedSim();
  const board = new FakeBoard(sim);
  const api = new ApiClient({ fetch: board.fetch, sleep: async () => undefined });
  const all = await api.allEntries(board.apiId);
  const ctxRes = await deriveElectionContext(all.entries.map((e) => ({ seq: e.seq, record: entryRecord(e) })));
  assert.ok(ctxRes.ok);

  const ctl = new BallotController({
    ctx: ctxRes.value, apiElectionId: board.apiId, origin: board.origin,
    signer: await createSigner(sim.voters[1]!.secretKey.slice()),
    api, sealer: inlineSealer, storage: new MemoryStorage(),
    rng: streamRng('audit-clear'), logPk: board.logKey.publicKey, supersedes: NO_SUPERSEDES,
    clientBuild: 'test', now: () => 1_790_000_100,
  });
  ctl.select({ budget: ['yes'], board: ['p', 'q'] });
  ctl.review();
  await ctl.seal();
  ctl.codeRendered();
  const auditRes = await ctl.audit({ post: false, publishReveal: false });
  assert.ok(auditRes?.ok);
  assert.deepEqual(ctl.lastAudit?.result.selections.budget, ['yes']);
  ctl.newSeal();
  assert.equal(ctl.lastAudit, undefined, 'newSeal must clear lastAudit completely including result.selections');
});

test('lookupBallotCode, checkBallotCodeEntry, and checkInclusion forward AbortSignal to ApiClient reads', async () => {
  const ctx = new Uint8Array(32).fill(6);
  const origin = 'quietvote/v1/' + 'd'.repeat(26);
  const logKey = ed25519Keypair(new Uint8Array(32).fill(13));
  const voter = ed25519Keypair(new Uint8Array(32).fill(14));
  const body: BallotBody = { proto: PROTO_ID, type: 'ballot', ctx: bytesToHex(ctx), voter: bytesToHex(voter.publicKey), supersedes: NO_SUPERSEDES, contests: [] };
  const code = ballotCode(ctx, body);
  const rec = { intent: 'cast' as const, body, sig: bytesToHex(ed25519Sign(voter.secretKey, castDigest(ctx, code))) };
  const e = buildEntry({ origin, type: 'ballot', secretKey: voter.secretKey, publicKey: voter.publicKey, nonce: new Uint8Array(16).fill(1), createdAt: 123, body: jcs(rec) });
  const tree = new MerkleTree();
  tree.appendLeafHash(e.leafHash);
  const row: EntryView = { seq: 0, type: 'ballot', leaf_hash: b64uEncode(e.leafHash), header_b64u: b64uEncode(e.headerBytes), body_b64u: b64uEncode(e.body) };
  const note = signCheckpoint(origin, 1, tree.root(1), logKey.secretKey, logKey.publicKey);

  // Mid-flight abort during each endpoint called by lookupBallotCode / checkBallotCodeEntry / checkInclusion.
  for (const stallOn of ['/log/entries?', '/log/entries/0', '/log/checkpoint', '/log/proof/inclusion'] as const) {
    const ctl = new AbortController();
    let stalledSignal: AbortSignal | null | undefined;
    const api = new ApiClient({
      fetch: async (input, init) => {
        if (input.includes(stallOn)) {
          stalledSignal = init?.signal;
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
          });
        }
        const u = new URL(input, 'http://board.test');
        if (u.pathname.endsWith('/log/entries')) return new Response(JSON.stringify({ entries: [row], from: 0, next_from: null, tree_size: 1 }));
        if (u.pathname.endsWith('/log/entries/0')) return new Response(JSON.stringify(row));
        if (u.pathname.endsWith('/log/checkpoint')) return new Response(note);
        if (u.pathname.endsWith('/log/proof/inclusion')) return new Response(JSON.stringify({ seq: 0, leaf_hash: row.leaf_hash, tree_size: 1, path: tree.inclusionProof(0).map(b64) }));
        throw new Error(`unexpected ${input}`);
      },
      timeoutMs: 250,
    });
    const p = stallOn === '/log/proof/inclusion'
      ? checkInclusion({ api, apiElectionId: 'd'.repeat(26), logPk: logKey.publicKey, leafHash: e.leafHash, seq: 0, pinned: undefined, expectedOrigin: origin, signal: ctl.signal })
      : stallOn === '/log/entries/0'
        ? checkBallotCodeEntry({ api, apiElectionId: 'd'.repeat(26), ctx, logPk: logKey.publicKey, expectedOrigin: origin, pinned: undefined, seq: 0, code: bytesToHex(code), signal: ctl.signal })
        : lookupBallotCode({ input: bytesToHex(code), api, apiElectionId: 'd'.repeat(26), ctx, logPk: logKey.publicKey, expectedOrigin: origin, pinned: undefined, signal: ctl.signal });
    await until(() => stalledSignal !== undefined, `wait for ${stallOn}`);
    assert.equal(stalledSignal!.aborted, false);
    ctl.abort();
    assert.equal(stalledSignal!.aborted, true, `${stallOn} fetch signal must abort synchronously on ctl.abort()`);
    await assert.rejects(p, (err: unknown) => err instanceof ApiError && err.code === TIMEOUT);
  }
});

// ---------------------------------------------------------------------------
// UI tests via startApp + a8-dom: receipt announcements, error preservation, cancel focus + abort
// ---------------------------------------------------------------------------

test('receipt view announces not-found, invalid-code, ambiguous, and saved-receipt not-found via polite live region', async () => {
  const fixture = await standingFixture('voter-hardening-receipt');
  const api = standingApi(fixture.sim, fixture.election);
  const saved = api.receiptFile(fixture.old);
  let override: FetchLike | undefined;

  resetDom();
  const location = installDom('https://quietvote.test', async (input, init) => {
    const url = new URL(input, 'https://quietvote.test');
    if (url.pathname.endsWith('/events')) return openStream(init);
    if (override) {
      const handled = await override(input, init);
      if (handled) return handled;
    }
    return api.fetch(input, init);
  });
  const storage = new MemoryStorage();
  await storage.putReceipt({ electionId: api.apiId, code: fixture.old.code, seq: fixture.old.seq, json: JSON.stringify(saved) });
  location.pathname = `/e/${api.apiId}/receipt`;
  startApp({ root: root as unknown as HTMLElement, storage, build: { version: 'test', id: 'hardening' } });
  await until(() => hasButton('Check ballot code') && !button('Check ballot code').disabled, 'receipt view ready');
  await drain();

  const codeInput = (): Element => root.find((e) => e.tag === 'input' && e.attrs.get('type') === 'text')[0]!;
  const polite = (): Element => live('polite');

  // 1. invalid-code announcement
  polite().writes.length = 0;
  codeInput().value = 'not-a-valid-code';
  codeInput().dispatch('input');
  button('Check ballot code').click();
  await until(() => !button('Check ballot code').disabled, 'invalid-code finish');
  await drain();
  assert.ok(polite().writes.includes(EN['qv.receipt.invalidCode'].message), `expected invalidCode announcement, got ${JSON.stringify(polite().writes)}`);

  // 2. not-found announcement (typed code)
  polite().writes.length = 0;
  codeInput().value = 'ab'.repeat(32);
  codeInput().dispatch('input');
  button('Check ballot code').click();
  await until(() => !button('Check ballot code').disabled, 'not-found finish');
  await drain();
  assert.ok(polite().writes.includes(EN['qv.receipt.notFound'].message), `expected notFound announcement, got ${JSON.stringify(polite().writes)}`);

  // 3. ambiguous announcement (duplicate cast entry at two distinct seqs)
  polite().writes.length = 0;
  override = async (input, init) => {
    const u = new URL(input, 'https://quietvote.test');
    if (u.pathname.endsWith('/log/entries')) {
      const res = await api.fetch(input, init);
      const page = await res.json() as { entries: EntryView[]; from: number; next_from: number | null; tree_size: number };
      const target = page.entries.find((e) => e.seq === fixture.old.seq)!;
      const dup: EntryView = { ...target, seq: page.tree_size + 5 };
      return new Response(JSON.stringify({ ...page, entries: [...page.entries, dup] }), { headers: { 'Content-Type': 'application/json' } });
    }
    return api.fetch(input, init);
  };
  codeInput().value = fixture.old.code;
  codeInput().dispatch('input');
  button('Check ballot code').click();
  await until(() => !button('Check ballot code').disabled, 'ambiguous finish');
  await drain();
  assert.ok(polite().writes.includes(EN['qv.receipt.ambiguousCode'].message), `expected ambiguousCode announcement, got ${JSON.stringify(polite().writes)}`);

  // 4. saved-receipt check producing not-found (inclusion 404) announces notFound politely
  polite().writes.length = 0;
  override = async (input, init) => {
    const u = new URL(input, 'https://quietvote.test');
    if (u.pathname.includes('/log/proof/inclusion')) {
      return new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404, headers: { 'Content-Type': 'application/problem+json' } });
    }
    return api.fetch(input, init);
  };
  button('Check').click();
  await until(() => !button('Check').disabled, 'saved not-found finish');
  await drain();
  assert.ok(polite().writes.includes(EN['qv.receipt.notFound'].message), `expected saved check notFound announcement, got ${JSON.stringify(polite().writes)}`);
});

test('receipt view catch preserves specific error announcements (E-BOARD-FORK, E-NET-OFFLINE) instead of overwriting with E-BOARD-INCL-FAIL', async () => {
  const fixture = await standingFixture('voter-hardening-errors');
  const api = standingApi(fixture.sim, fixture.election);
  const saved = api.receiptFile(fixture.old);
  let override: FetchLike | undefined;

  resetDom();
  const location = installDom('https://quietvote.test', async (input, init) => {
    const url = new URL(input, 'https://quietvote.test');
    if (url.pathname.endsWith('/events')) return openStream(init);
    if (override) return override(input, init);
    return api.fetch(input, init);
  });
  const storage = new MemoryStorage();
  await storage.putReceipt({ electionId: api.apiId, code: fixture.old.code, seq: fixture.old.seq, json: JSON.stringify(saved) });
  // Pin a head of the same size with a different root to trigger E-BOARD-FORK.
  const forkKey = fixture.sim.coord[0]!;
  void forkKey;
  const parsedSize = api.head.size;
  const forkedHeadNote = api.head.note.replace(/^([A-Za-z0-9+/=]{43,44})$/m, (m) => (m[0] === 'A' ? 'B' : 'A') + m.slice(1));
  await storage.putHead({ electionId: api.apiId, size: parsedSize, note: forkedHeadNote });
  location.pathname = `/e/${api.apiId}/receipt`;
  startApp({ root: root as unknown as HTMLElement, storage, build: { version: 'test', id: 'hardening-err' } });
  await until(() => hasButton('Check') && !button('Check').disabled, 'receipt ready');
  await drain();

  const urgent = (): Element => live('urgent');

  // 1. E-BOARD-FORK must announce E-BOARD-FORK.title and NOT E-BOARD-INCL-FAIL.title.
  urgent().writes.length = 0;
  button('Check').click();
  await until(() => !button('Check').disabled, 'fork check done');
  await drain();
  assert.equal(urgent().textContent, EN['qv.err.E-BOARD-FORK.title'].message);
  assert.ok(!urgent().writes.includes(EN['qv.err.E-BOARD-INCL-FAIL.title'].message), `must not overwrite with E-BOARD-INCL-FAIL, writes=${JSON.stringify(urgent().writes)}`);

  // 2. Network error must announce E-NET-OFFLINE.title and NOT E-BOARD-INCL-FAIL.title.
  urgent().writes.length = 0;
  override = async (input, init) => {
    if (input.includes('/log/entries/')) throw new TypeError('offline');
    return api.fetch(input, init);
  };
  button('Check').click();
  await until(() => !button('Check').disabled, 'network check done');
  await drain();
  assert.equal(urgent().textContent, EN['qv.err.E-NET-OFFLINE.title'].message);
  assert.ok(!urgent().writes.includes(EN['qv.err.E-BOARD-INCL-FAIL.title'].message), `must not overwrite with E-BOARD-INCL-FAIL, writes=${JSON.stringify(urgent().writes)}`);
});

test('receipt view cancel restores focus to triggering control (saved Check button or file input) and aborts in-flight HTTP read', async () => {
  const fixture = await standingFixture('voter-hardening-cancel');
  const api = standingApi(fixture.sim, fixture.election);
  const saved = api.receiptFile(fixture.old);
  let stalledSignal: AbortSignal | null | undefined;
  let stall = false;

  resetDom();
  const location = installDom('https://quietvote.test', async (input, init) => {
    const url = new URL(input, 'https://quietvote.test');
    if (url.pathname.endsWith('/events')) return openStream(init);
    if (stall && url.pathname.endsWith(`/log/entries/${fixture.old.seq}`)) {
      stalledSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    }
    return api.fetch(input, init);
  });
  const storage = new MemoryStorage();
  await storage.putReceipt({ electionId: api.apiId, code: fixture.old.code, seq: fixture.old.seq, json: JSON.stringify(saved) });
  location.pathname = `/e/${api.apiId}/receipt`;
  startApp({ root: root as unknown as HTMLElement, storage, build: { version: 'test', id: 'hardening-cancel' } });
  await until(() => hasButton('Check') && !button('Check').disabled, 'receipt ready');
  await drain();

  // 1. Trigger via saved receipt Check button -> Cancel aborts HTTP read and restores focus to that Check button.
  stall = true;
  stalledSignal = undefined;
  const savedBtn = button('Check');
  savedBtn.click();
  await until(() => stalledSignal !== undefined, 'saved entry fetch started');
  assert.equal(stalledSignal!.aborted, false);
  button('Cancel').click();
  await drain();
  assert.equal(stalledSignal!.aborted, true, 'cancel must abort in-flight entry read');
  assert.equal(dom.focused, savedBtn, 'cancel must restore focus to triggering saved Check button');

  // 2. Trigger via file input -> Cancel aborts HTTP read and restores focus to file input.
  stalledSignal = undefined;
  const fileEl = get((e) => e.tag === 'input' && e.attrs.get('type') === 'file') as Element & { files: { size: number; text(): Promise<string> }[] };
  const jsonText = JSON.stringify(saved);
  fileEl.files = [{ size: jsonText.length, text: async () => jsonText }];
  fileEl.dispatch('change');
  await until(() => stalledSignal !== undefined, 'file entry fetch started');
  assert.equal(stalledSignal!.aborted, false);
  button('Cancel').click();
  await drain();
  assert.equal(stalledSignal!.aborted, true, 'cancel must abort in-flight file check read');
  assert.equal(dom.focused, fileEl, 'cancel must restore focus to triggering file input');
});

test('vote view: audited table has translate="no" and failed-cast Check inclusion now links to receipt view', async () => {
  const { board, apiId } = await startVoterBallot('voter-hardening-vote');
  field('YES').toggle(true);
  button('Review my choices').click();
  await drain();
  button('Seal my ballot').click();
  await until(() => hasButton('Double-check this vote') && !button('Double-check this vote').disabled, 'sealed ready');

  // 1. Audit -> table has translate="no".
  button('Double-check this vote').click();
  await until(() => main().textContent.includes(EN['qv.audit.title'].message), 'audited view');
  const auditTable = get((e) => e.tag === 'table', 'audit table');
  assert.equal(auditTable.attrs.get('translate'), 'no', 'audited choice table must set translate="no"');

  // 2. Seal a new ballot, fail cast with network fault -> Check inclusion now link points to /receipt, not /vote.
  button('Seal a new ballot').click();
  await drain();
  button('Seal my ballot').click();
  await until(() => hasButton('Send my vote') && !button('Send my vote').disabled, 're-sealed ready');
  board.faults = ['network'];
  button('Send my vote').click();
  await until(() => main().find((e) => e.tag === 'a' && e.textContent === EN['qv.receipt.checkNow'].message).length === 1, 'failed cast view');
  const checkLink = main().find((e) => e.tag === 'a' && e.textContent === EN['qv.receipt.checkNow'].message)[0]!;
  assert.equal(checkLink.attrs.get('href'), `/e/${apiId}/receipt`);
  void events;
});
