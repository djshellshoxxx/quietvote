// Real HTTP acceptance of the browser's DOM-free organizer adapter. Trustee and
// voter crypto comes from World; this is distinct from all-executable acceptance.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytesToHex } from '@quietvote/crypto';
import { expectedLogId, logOrigin, verifyElection, type ElectionBundle } from '@quietvote/protocol';
import { World, T_VOTING } from '../../server/test/helpers/world.ts';
import { ApiClient } from '../src/api/client.ts';
import { adminSnapshot, prepareAdminAction, reviewSavedAdminPacket, submitAdminPacket, type AdminAction } from '../src/flow/admin.ts';
import { prepareControl, type WebControl } from '../src/flow/control.ts';
import { inviteCounts, inviteRequest, issueInvites, listAllInvites, revokeInvites, unusedIds } from '../src/flow/invite-manage.ts';
import { inspectOrganization } from '../src/flow/org.ts';
import { entryRecord } from '../src/flow/entries.ts';
import { RelayRefusal, checkTrusteeRelay } from '../src/flow/relay.ts';
import { organizerStatus } from '../src/flow/status.ts';
import { b64uDecode, b64uEncode } from '../src/util/hex.ts';
import { createSigner } from '../src/key/signer.ts';

test('organizer adapter drives ceremony, roll, opening, closing and verified tally over actual HTTP', { timeout: 180000 }, async () => {
  const w = new World({ seed: 'web-organizer-http', n: 3, t: 2, voters: 3 });
  const build = w.buildManifest.bind(w);
  w.buildManifest = () => { const m = build(); m.coordinator.m = 1; m.bb.log_id = expectedLogId(logOrigin(m)); return m; };
  // As in the web client, one organizer key owns the organization and coordinates the election.
  w.coord[0] = w.owner;
  await w.start();
  try {
    await w.setupOrgAndElection(); await w.registerVoters(); assert.equal((await w.publishManifest()).status, 201);
    const api = new ApiClient({ baseUrl: w.base });
    const snapshot = async () => adminSnapshot(await api.exportJson(w.electionId), bytesToHex(w.mh), w.electionId);
    const actions: string[] = [];
    const status = async () => organizerStatus(await snapshot(), {
      now: w.nowSec, decryptionRecords: (await api.entries(w.electionId, { type: 'decryption_share' })).entries.map(entryRecord),
    });
    // Every trustee record reaches the server only through the web relay check, exactly as a saved CLI packet would.
    const relayed: string[] = [];
    const post = w.post.bind(w);
    w.post = async (type, who, rec, ...rest) => {
      if (!['dkg_round1', 'dkg_round2', 'dkg_complaint', 'key_confirm', 'decryption_share'].includes(type)) return post(type, who, rec, ...rest);
      const e = w.entry(type, who, rec), s = await snapshot();
      const checked = await checkTrusteeRelay(JSON.stringify({ header: b64uEncode(e.headerBytes), body: b64uEncode(e.body) }), s);
      const result = await submitAdminPacket(api, w.electionId, checked.packet, s);
      relayed.push(type);
      return { status: 201, headers: new Headers(), json: result, text: JSON.stringify(result) };
    };
    const send = async (action: AdminAction) => {
      const s = await snapshot(), signer = await createSigner(w.coord[0]!.secretKey.slice());
      try {
        const made = await prepareAdminAction({ snapshot: s, action, signer, now: w.nowSec, tally: action === 'tally' ? await api.tallyDraft(w.electionId) : undefined });
        assert.equal(made.quorum, true);
        const result = await submitAdminPacket(api, w.electionId, made.packet, s);
        actions.push(action); w.tick();
        return { result, made, s };
      } finally { signer.lock(); }
    };
    // Only trustee cryptography uses the harness. Every coordinator lifecycle
    // body and framing must come from the shipped browser adapter.
    const ok = w.ok.bind(w);
    w.ok = async (type, who, rec) => {
      const action = (rec as { body?: { type?: string; name?: string } }).body;
      if (['ceremony_start', 'notice', 'joint_key', 'roll_commit'].includes(type)) {
        const { result } = await send((action?.type === 'roll-commit' ? 'roll-commit' : action?.name) as AdminAction);
        return { status: 201, headers: new Headers(), json: result, text: JSON.stringify(result) };
      }
      return ok(type, who, rec);
    };
    const before = await status();
    assert.deepEqual([before.stage, before.next, before.rollCommitted, before.result.state], ['setup', 'dkg-open', false, 'pending']);
    await w.ceremony();
    const ready = await status();
    assert.deepEqual([ready.stage, ready.next], ['ready', undefined], 'opening waits for the signed time');
    assert.deepEqual(ready.records, { commits: 3, dealings: 3, shares: 3, complaints: 0, confirmations: 3, decryptionShares: 0 });
    assert.equal(ready.steps.find((x) => x.action === 'election-open')!.reason, 'notOpenYet');
    w.clock = T_VOTING; const opened = await send('election-open');
    for (let i = 0; i < 3; i++) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
    const open = await status();
    assert.deepEqual([open.stage, open.ballotRecords, open.result.state, open.next], ['open', 3, 'pending', undefined]);
    assert.equal(open.steps.find((x) => x.action === 'election-close')!.reason, 'notCloseYet');
    const control = async (action: WebControl, reason?: 'AVAILABILITY') => {
      const signer = await createSigner(w.coord[0]!.secretKey.slice());
      try {
        const made = await prepareControl({ snapshot: await snapshot(), action, reason, signer, now: w.nowSec });
        await submitAdminPacket(api, w.electionId, made.packet, made.snapshot);
        w.tick();
        return made;
      } finally { signer.lock(); }
    };
    await assert.rejects(control('pause'), { code: 'reason' });
    await assert.rejects(control('resume'), { code: 'state' });
    // Two controls signed from the same snapshot carry the same control_seq; only one can ever be recorded.
    const rival = await (async () => {
      const signer = await createSigner(w.coord[0]!.secretKey.slice());
      try { return await prepareControl({ snapshot: await snapshot(), action: 'pause', reason: 'OTHER', signer, now: w.nowSec }); } finally { signer.lock(); }
    })();
    const paused = await control('pause', 'AVAILABILITY');
    const logSize = async () => (await api.entries(w.electionId)).entries.length;
    const size = await logSize();
    // 409 is always about different bytes: bytes that landed answer with their receipt even after the phase moved on.
    await assert.rejects(submitAdminPacket(api, w.electionId, rival.packet, rival.snapshot), { status: 409 });
    assert.equal((await submitAdminPacket(api, w.electionId, opened.made.packet, opened.s)).receipt.seq, opened.result.receipt.seq);
    assert.equal(await logSize(), size);
    assert.equal(paused.record.body.control_seq, 1);
    assert.equal((await status()).stage, 'paused');
    // Byte-identical retry of an accepted control is harmless.
    await submitAdminPacket(api, w.electionId, paused.packet, paused.snapshot);
    await assert.rejects(control('cancel', 'AVAILABILITY'), { code: 'state' });
    assert.equal((await control('resume')).record.body.control_seq, 2);
    assert.equal((await status()).stage, 'open');
    w.clock = Date.parse(w.manifest.voting_close); await send('election-close');
    const closed = await status();
    assert.deepEqual([closed.stage, closed.next], ['closed', undefined]);
    assert.equal(closed.steps.at(-1)!.reason, 'trusteeShares');
    for (const j of [1, 2]) { assert.equal((await w.trusteeShares(j)).status, 201); w.tick(); }
    assert.equal((await status()).next, 'tally');
    await send('tally');
    const tallied = await status();
    assert.deepEqual([tallied.stage, tallied.result, tallied.records.decryptionShares], ['tallied', { state: 'verified', counted: 3 }, 2]);
    assert.equal(relayed.filter((x) => x === 'decryption_share').length, 2);
    // A record signed for this election is refused when its signed bytes or signer do not fit.
    const stranger = await snapshot();
    const t1 = w.entry('key_confirm', w.coord[1]!, { body: {}, sig: {} });
    await assert.rejects(checkTrusteeRelay(JSON.stringify({ header: b64uEncode(t1.headerBytes), body: b64uEncode(t1.body) }), stranger),
      (e) => e instanceof RelayRefusal && e.reason === 'signer');
    const complete = await api.exportJson(w.electionId) as ElectionBundle;
    // The public export alone is not log evidence; verify the same snapshot with its board records.
    assert.equal((await verifyElection(complete)).verdict, 'INCOMPLETE');
    const withBoard = await api.exportWithBoard(w.electionId) as ElectionBundle & { board: unknown };
    const serverKey = bytesToHex(b64uDecode(((await api.election(w.electionId)) as unknown as { server_pk: string }).server_pk)!);
    // This election has no witnesses: log integrity is checked, witnessing is explicitly not run.
    const report = await verifyElection(withBoard, { allowNoLog: true, log: { board: withBoard.board, extraAuthorKeys: [serverKey] } });
    assert.equal(report.verdict, 'PASS', JSON.stringify(report.findings));
    assert.deepEqual([report.checks['chk.board.append_only'], report.checks['chk.board.witness']], ['pass', 'not_run']);
    assert.equal(report.counts.counted, 3);
    assert.equal(relayed.length >= 14, true);
    assert.deepEqual(actions, ['dkg-open', 'dkg-r1-open', 'dkg-r1-close', 'dkg-r2-close', 'dkg-r3-close', 'dkg-final', 'roll-commit', 'election-open', 'election-close', 'tally']);
    // A saved packet is reloadable after the server moved forward. Replaying its
    // exact header/body returns the original authenticated receipt, without a key.
    const final = await snapshot();
    const restored = await reviewSavedAdminPacket(JSON.stringify(opened.made.packet), final);
    assert.deepEqual(restored.packet, opened.made.packet);
    const duplicate = await submitAdminPacket(api, w.electionId, restored.packet, final);
    assert.equal(duplicate.receipt.seq, opened.result.receipt.seq);
    const voided = await control('invalidate', 'OTHER');
    assert.equal((await status()).stage, 'invalidated');
    assert.equal((await submitAdminPacket(api, w.electionId, voided.packet, voided.snapshot)).receipt.origin, logOrigin(w.manifest));
  } finally { await w.stop(); }
});

test('organizer console adapters manage invitations, find the organization and cancel over actual HTTP', { timeout: 120000 }, async () => {
  const w = new World({ seed: 'web-organizer-console', n: 3, t: 2, voters: 3 });
  const build = w.buildManifest.bind(w);
  w.buildManifest = () => { const m = build(); m.coordinator.m = 1; m.bb.log_id = expectedLogId(logOrigin(m)); return m; };
  await w.start();
  const owner = await createSigner(w.owner.secretKey.slice());
  try {
    await w.setupOrgAndElection(); assert.equal((await w.publishManifest()).status, 201);
    const api = new ApiClient({ baseUrl: w.base, signing: { signer: owner, audience: w.audience, now: () => w.nowSec } });

    const org = await inspectOrganization(api, ` ${w.orgId} `);
    assert.deepEqual([org.name, org.more, org.elections.map((e) => e.election_id)], ['Riverside Co-op', false, [w.electionId]]);

    const request = inviteRequest(3);
    const first = await issueInvites(api, w.electionId, request);
    assert.equal(first.kind, 'issued');
    // The retry of an answered request issues nothing new and can show no codes.
    assert.deepEqual(await issueInvites(api, w.electionId, request), { kind: 'withheld', count: 3 });
    let items = await listAllInvites(api, w.electionId);
    assert.deepEqual(inviteCounts(items, w.clock), { total: 3, unused: 3, registered: 0, revoked: 0, expired: 0 });
    assert.ok(items.every((i) => !('code' in i) && !('label' in i)));
    const code = first.kind === 'issued' ? first.invites[0]!.code! : '';
    assert.equal((await w.req('POST', `/api/v1/elections/${w.electionId}/registrations`, w.registrationBody(code, w.voters[0]!))).status, 201);
    items = await listAllInvites(api, w.electionId);
    const unused = unusedIds(items);
    assert.equal(unused.length, 2);
    assert.deepEqual(await revokeInvites(api, w.electionId, unused), { revoked: 2 });
    assert.deepEqual(await revokeInvites(api, w.electionId, unused), { revoked: 2 }, 'revocation is idempotent');
    assert.deepEqual(inviteCounts(await listAllInvites(api, w.electionId), w.clock), { total: 3, unused: 0, registered: 1, revoked: 2, expired: 0 });
    assert.throws(() => inviteRequest(1001), RangeError);

    const snapshot = async () => adminSnapshot(await api.exportJson(w.electionId), bytesToHex(w.mh), w.electionId);
    const coordinator = await createSigner(w.coord[0]!.secretKey.slice());
    try {
      const made = await prepareControl({ snapshot: await snapshot(), action: 'cancel', reason: 'OTHER', signer: coordinator, now: w.nowSec });
      await submitAdminPacket(api, w.electionId, made.packet, made.snapshot);
      w.tick();
      const after = await organizerStatus(await snapshot(), { now: w.nowSec });
      assert.equal(after.stage, 'cancelled');
      assert.equal(after.next, undefined);
      assert.ok(after.steps.every((x) => x.state === 'blocked' && x.reason === 'stopped'));
      await assert.rejects(prepareControl({ snapshot: await snapshot(), action: 'cancel', reason: 'OTHER', signer: coordinator, now: w.nowSec }), { code: 'state' });
    } finally { coordinator.lock(); }
    await assert.rejects(issueInvites(api, w.electionId, inviteRequest(1)), { code: 'REGISTRATION_CLOSED' });
  } finally { owner.lock(); await w.stop(); }
});

test('organizer console abandons an unfinished trustee ceremony over actual HTTP', { timeout: 60000 }, async () => {
  const w = new World({ seed: 'web-organizer-abort', n: 3, t: 2, voters: 3 });
  const build = w.buildManifest.bind(w);
  w.buildManifest = () => { const m = build(); m.coordinator.m = 1; m.bb.log_id = expectedLogId(logOrigin(m)); return m; };
  await w.start();
  const coordinator = await createSigner(w.coord[0]!.secretKey.slice());
  try {
    await w.setupOrgAndElection(); assert.equal((await w.publishManifest()).status, 201);
    const api = new ApiClient({ baseUrl: w.base });
    const snapshot = async () => adminSnapshot(await api.exportJson(w.electionId), bytesToHex(w.mh), w.electionId);
    await assert.rejects(prepareControl({ snapshot: await snapshot(), action: 'abort', reason: 'OTHER', signer: coordinator, now: w.nowSec }), { code: 'state' });
    const first = await snapshot();
    const opened = await prepareAdminAction({ snapshot: first, action: 'dkg-open', signer: coordinator, now: w.nowSec });
    await submitAdminPacket(api, w.electionId, opened.packet, first); w.tick();
    const made = await prepareControl({ snapshot: await snapshot(), action: 'abort', reason: 'OTHER', signer: coordinator, now: w.nowSec });
    await submitAdminPacket(api, w.electionId, made.packet, made.snapshot); w.tick();
    const after = await organizerStatus(await snapshot(), { now: w.nowSec });
    assert.deepEqual([after.stage, after.next], ['aborted', undefined]);
  } finally { coordinator.lock(); await w.stop(); }
});
