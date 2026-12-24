// SPDX-License-Identifier: AGPL-3.0-or-later
// Dedicated ApiClient contract test suite (QV-09-REQ-005, QV-09-REQ-020).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorKeyId, b64u } from '@quietvote/board';
import { logOrigin } from '@quietvote/protocol';
import { ApiClient, type FetchLike } from '../src/api/client.ts';
import { ApiError, BAD_RESPONSE, NETWORK, TIMEOUT } from '../src/api/errors.ts';
import type { EntryView, RegistrationBody } from '../src/api/types.ts';

interface Captured {
  url: string;
  init: RequestInit | undefined;
}

const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const row = (seq: number): EntryView => ({
  seq, type: 'ballot', leaf_hash: 'AA', header_b64u: 'AA', body_b64u: 'AA',
});

test('ApiClient read endpoints: instance, state, voter, exportJson, tallyDraft, baseUrl trimming and encoding', async () => {
  const seen: Captured[] = [];
  const fetch: FetchLike = async (url, init) => {
    seen.push({ url, init });
    if (url.endsWith('/api/v1/instance')) {
      return jsonRes({ instance_id: 'inst-1', api_versions: ['1.0'], server_version: '0.1.0', protocol_suites: ['qv1-r255-sha2'], registration_mode: 'token', logging: { ip: false, user_agent: false } });
    }
    if (url.endsWith('/state')) return jsonRes({ election_id: 'el/1', phase: 'open', tree_size: 12, witnessed: false, integrity: 'ok' });
    if (url.includes('/voters/')) return jsonRes({ registered: true, status: 'approved', ballot_count: 1 });
    if (url.endsWith('/export.json')) return jsonRes({ manifest: { election_id: 'e1' }, log: [] });
    if (url.endsWith('/tally/draft')) return jsonRes({ body: { type: 'tally', results: [{ contest: 'c1' }] } });
    throw new Error(`unexpected ${url}`);
  };
  const api = new ApiClient({ baseUrl: 'https://board.example///', fetch });

  const inst = await api.instance();
  assert.equal(inst.instance_id, 'inst-1');
  const st = await api.state('el/1');
  assert.equal(st.phase, 'open');
  assert.equal(st.tree_size, 12);
  const voter = await api.voter('el/1', 'kid+a/b');
  assert.equal(voter.status, 'approved');
  const exp = await api.exportJson('el/1');
  assert.deepEqual(exp, { manifest: { election_id: 'e1' }, log: [] });
  const draft = await api.tallyDraft('el/1');
  assert.deepEqual(draft, { type: 'tally', results: [{ contest: 'c1' }] });

  assert.deepEqual(seen.map((c) => c.url), [
    'https://board.example/api/v1/instance',
    'https://board.example/api/v1/elections/el%2F1/state',
    'https://board.example/api/v1/elections/el%2F1/voters/kid%2Ba%2Fb',
    'https://board.example/api/v1/elections/el%2F1/export.json',
    'https://board.example/api/v1/elections/el%2F1/tally/draft',
  ]);
  for (const c of seen) {
    assert.equal(c.init?.method, 'GET');
  }
});

test('ApiClient.allEntries paginates across next_from, bounds maxPages, and rejects non-monotonic next_from', async () => {
  const urls: string[] = [];
  const api = new ApiClient({
    fetch: async (url) => {
      urls.push(url);
      const from = Number(new URL(url, 'https://board.test').searchParams.get('from'));
      if (from === 0) return jsonRes({ entries: [row(0), row(1)], from: 0, next_from: 2, tree_size: 4 });
      if (from === 2) return jsonRes({ entries: [row(2), row(3)], from: 2, next_from: null, tree_size: 4 });
      throw new Error(`unexpected from=${from}`);
    },
  });
  const res = await api.allEntries('el1');
  assert.deepEqual(res.entries.map((e) => e.seq), [0, 1, 2, 3]);
  assert.equal(res.treeSize, 4);
  assert.equal(urls.length, 2);

  // Bounded by maxPages against endless pagination.
  let calls = 0;
  const bounded = new ApiClient({
    fetch: async (url) => {
      calls++;
      const from = Number(new URL(url, 'https://board.test').searchParams.get('from'));
      return jsonRes({ entries: [row(from)], from, next_from: from + 1, tree_size: 999 });
    },
  });
  const limited = await bounded.allEntries('el1', 0, 3);
  assert.equal(calls, 3);
  assert.deepEqual(limited.entries.map((e) => e.seq), [0, 1, 2]);

  // Equal or decreasing next_from throws BAD_RESPONSE.
  for (const badNext of [5, 4, 0]) {
    const hostile = new ApiClient({
      fetch: async () => jsonRes({ entries: [row(5)], from: 5, next_from: badNext, tree_size: 10 }),
    });
    await assert.rejects(
      hostile.allEntries('el1', 5),
      (e: unknown) => e instanceof ApiError && e.status === 200 && e.code === BAD_RESPONSE && /pagination/.test(e.message),
    );
  }
});

test('ApiClient.req enforces privacy headers, read key, redirect policy, JSON decoding and unsigned/signed guards', async () => {
  const seen: Captured[] = [];
  const api = new ApiClient({
    readKey: 'rk_secret_123',
    fetch: async (url, init) => {
      seen.push({ url, init });
      if (url.endsWith('/log/checkpoint')) return new Response('note', { status: 200 });
      return jsonRes({ ok: true });
    },
  });

  await api.instance();
  await api.checkpointNote('el1');
  await api.postEntry('el1', 'HDR', 'BDY');

  for (const c of seen) {
    assert.equal(c.init?.credentials, 'omit');
    assert.equal(c.init?.cache, 'no-store');
    assert.equal(c.init?.referrerPolicy, 'no-referrer');
    assert.equal(c.init?.redirect, 'error');
    const headers = c.init?.headers as Record<string, string>;
    assert.equal(headers['QV-Read-Key'], 'rk_secret_123');
    assert.equal('Authorization' in headers, false);
  }
  assert.equal((seen[0]!.init!.headers as Record<string, string>).Accept, 'application/json');
  assert.equal((seen[1]!.init!.headers as Record<string, string>).Accept, 'text/plain');
  assert.equal((seen[2]!.init!.headers as Record<string, string>)['Content-Type'], 'application/json; charset=utf-8');

  // Signed call without signing key configured fails locally before fetch.
  const noKey = new ApiClient({ fetch: async () => { throw new Error('must not call fetch'); } });
  await assert.rejects(
    noKey.putDraft('el1', {}),
    (e: unknown) => e instanceof ApiError && e.status === 0 && e.code === 'UNAUTHENTICATED',
  );

  // Non-JSON 200 response raises BAD_RESPONSE.
  const badJson = new ApiClient({ fetch: async () => new Response('<html>not json</html>', { status: 200 }) });
  await assert.rejects(
    badJson.instance(),
    (e: unknown) => e instanceof ApiError && e.status === 200 && e.code === BAD_RESPONSE,
  );
});

test('ApiClient forwards pre-aborted and mid-flight AbortSignal on reads and receiptStatusBundle', async () => {
  // Pre-aborted signal on read methods (entries, allEntries, entry, checkpointNote, inclusion, consistency) and events.
  const pre = new AbortController();
  pre.abort();

  const seenSignals: (AbortSignal | null | undefined)[] = [];
  const abortAwareFetch: FetchLike = async (_url, init) => {
    seenSignals.push(init?.signal);
    assert.equal(init?.signal?.aborted, true, 'pre-aborted signal must already be aborted at fetch time');
    throw new DOMException('Aborted', 'AbortError');
  };
  const api = new ApiClient({ fetch: abortAwareFetch, timeoutMs: 250 });

  const calls: Array<() => Promise<unknown>> = [
    () => api.entries('el1', { signal: pre.signal }),
    () => api.allEntries('el1', 0, 10, pre.signal),
    () => api.entry('el1', 0, pre.signal),
    () => api.checkpointNote('el1', pre.signal),
    () => api.inclusion('el1', { seq: 0, treeSize: 1, signal: pre.signal }),
    () => api.consistency('el1', 1, 2, pre.signal),
    () => api.events('el1', { signal: pre.signal }),
  ];
  for (const call of calls) {
    await assert.rejects(call, (e: unknown) => e instanceof ApiError && e.status === 0 && e.code === TIMEOUT && e.retryable === true);
  }
  assert.equal(seenSignals.length, calls.length);
  assert.ok(seenSignals.every((s) => s?.aborted === true));

  // Pre-aborted receiptStatusBundle throws before even issuing fetch.
  let bundleFetchCalled = false;
  const bundleApi = new ApiClient({ fetch: async () => { bundleFetchCalled = true; return new Response('{}'); } });
  await assert.rejects(bundleApi.receiptStatusBundle('el1', pre.signal));
  assert.equal(bundleFetchCalled, false);

  // Mid-flight abort aborts the inner fetch signal.
  const mid = new AbortController();
  let capturedSignal: AbortSignal | null | undefined;
  const midApi = new ApiClient({
    fetch: async (_url, init) => {
      capturedSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    },
    timeoutMs: 10_000,
  });
  const pending = midApi.checkpointNote('el1', mid.signal);
  await new Promise((r) => setImmediate(r));
  assert.equal(capturedSignal?.aborted, false);
  mid.abort();
  await assert.rejects(pending, (e: unknown) => e instanceof ApiError && e.code === TIMEOUT && e.retryable === true);
  assert.equal(capturedSignal?.aborted, true);

  // Non-abort network failure classifies as NETWORK (not TIMEOUT).
  const netApi = new ApiClient({ fetch: async () => { throw new TypeError('offline'); } });
  await assert.rejects(netApi.instance(), (e: unknown) => e instanceof ApiError && e.status === 0 && e.code === NETWORK && e.retryable === true);
});

test('ApiClient.receiptStatusBundle cancels non-OK error body streams without reading them', async () => {
  let cancelled = false;
  let pulled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull() { pulled = true; },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  const response = new Response(stream, { status: 503, headers: { 'Content-Type': 'text/plain' } });
  const api = new ApiClient({
    fetch: async () => response,
  });
  const ctl = new AbortController();
  await assert.rejects(
    api.receiptStatusBundle('el1', ctl.signal),
    (e: unknown) => e instanceof ApiError && e.status === 503 && e.code === BAD_RESPONSE,
  );
  // Give the detached cancel() promise a turn to settle.
  await new Promise((r) => setImmediate(r));
  assert.equal(cancelled, true, 'error body stream must be cancelled');
  assert.equal(pulled, false, 'error body stream must not be read');
});

test('ApiClient problem() parses structured JSON, X-Request-Id fallback, Retry-After, and non-JSON 404/5xx/4xx', async () => {
  const cases: Array<{
    name: string;
    response: () => Response;
    check: (e: ApiError) => void;
  }> = [
    {
      name: 'structured problem+json with body request_id and Retry-After',
      response: () => new Response(JSON.stringify({ code: 'ENTRY_INVALID', detail: 'bad proof', retryable: false, request_id: 'req-body', reason: 'E_SIG' }), {
        status: 422, headers: { 'Content-Type': 'application/problem+json', 'X-Request-Id': 'req-hdr', 'Retry-After': '7' },
      }),
      check: (e) => {
        assert.equal(e.status, 422);
        assert.equal(e.code, 'ENTRY_INVALID');
        assert.equal(e.detail, 'bad proof');
        assert.equal(e.retryable, false);
        assert.equal(e.requestId, 'req-body');
        assert.equal(e.reason, 'E_SIG');
        assert.equal(e.retryAfter, 7);
      },
    },
    {
      name: 'falls back to X-Request-Id header and ignores non-positive Retry-After',
      response: () => new Response(JSON.stringify({ code: 'RATE_LIMITED' }), {
        status: 429, headers: { 'Content-Type': 'application/problem+json', 'X-Request-Id': 'req-from-header', 'Retry-After': '0' },
      }),
      check: (e) => {
        assert.equal(e.status, 429);
        assert.equal(e.code, 'RATE_LIMITED');
        assert.equal(e.retryable, true);
        assert.equal(e.requestId, 'req-from-header');
        assert.equal(e.retryAfter, undefined);
      },
    },
    {
      name: 'non-JSON 404 maps to NOT_FOUND with X-Request-Id',
      response: () => new Response('not found', { status: 404, headers: { 'X-Request-Id': 'req-404' } }),
      check: (e) => {
        assert.equal(e.status, 404);
        assert.equal(e.code, 'NOT_FOUND');
        assert.equal(e.retryable, false);
        assert.equal(e.requestId, 'req-404');
      },
    },
    {
      name: 'non-JSON 500 maps to INTERNAL (non-retryable)',
      response: () => new Response('boom', { status: 500 }),
      check: (e) => {
        assert.equal(e.status, 500);
        assert.equal(e.code, 'INTERNAL');
        assert.equal(e.retryable, false);
      },
    },
    {
      name: 'non-JSON 503 maps to INTERNAL (retryable)',
      response: () => new Response('unavailable', { status: 503, headers: { 'Retry-After': '12' } }),
      check: (e) => {
        assert.equal(e.status, 503);
        assert.equal(e.code, 'INTERNAL');
        assert.equal(e.retryable, true);
        assert.equal(e.retryAfter, 12);
      },
    },
    {
      name: 'non-JSON 400 maps to BAD_REQUEST (non-retryable)',
      response: () => new Response('bad request', { status: 400 }),
      check: (e) => {
        assert.equal(e.status, 400);
        assert.equal(e.code, 'BAD_REQUEST');
        assert.equal(e.retryable, false);
      },
    },
  ];

  for (const tc of cases) {
    const api = new ApiClient({ fetch: async () => tc.response() });
    await assert.rejects(api.instance(), (e: unknown) => {
      assert.ok(e instanceof ApiError, tc.name);
      tc.check(e);
      return true;
    });
  }
});

test('ApiClient.register enforces election_id, origin, registration_scheme, pk length, voter_kid and status guards', async () => {
  const id = 'a'.repeat(32);
  const origin = logOrigin({ election_id: id });
  const key = new Uint8Array(32).fill(7);
  const pk = b64u(key);
  const kid = b64u(authorKeyId('ed25519', key));
  const body: RegistrationBody = { invite_code: 'INV123', pk, alg: 'ed25519', pop: 'sig' };
  const validElection = { election_id: id, origin, registration_scheme: 'hashed-pop-v1', log_pk: pk, state: 'ENROLLMENT', title: 'T' };

  // Happy path for both 'pending' and 'approved'.
  for (const status of ['pending', 'approved'] as const) {
    const api = new ApiClient({
      fetch: async (url) => url.endsWith('/registrations') ? jsonRes({ voter_kid: kid, status, extra: 'ignored' }) : jsonRes(validElection),
    });
    assert.deepEqual(await api.register(id, body), { voter_kid: kid, status });
  }

  // Election summary guards fail before POSTing.
  for (const patch of [
    { election_id: 'b'.repeat(32) },
    { origin: 'quietvote/v1/other' },
    { registration_scheme: 'other-scheme' },
  ]) {
    let posted = false;
    const api = new ApiClient({
      fetch: async (url) => {
        if (url.endsWith('/registrations')) { posted = true; return jsonRes({ voter_kid: kid, status: 'approved' }); }
        return jsonRes({ ...validElection, ...patch });
      },
    });
    await assert.rejects(api.register(id, body), (e: unknown) => e instanceof ApiError && e.status === 409 && e.code === 'REGISTRATION_UNAVAILABLE');
    assert.equal(posted, false);
  }

  // Malformed or short pk fails before POSTing.
  for (const badPk of ['not!b64u', b64u(new Uint8Array(31))]) {
    let posted = false;
    const api = new ApiClient({
      fetch: async (url) => {
        if (url.endsWith('/registrations')) { posted = true; return jsonRes({ voter_kid: kid, status: 'approved' }); }
        return jsonRes(validElection);
      },
    });
    await assert.rejects(api.register(id, { ...body, pk: badPk }), (e: unknown) => e instanceof ApiError && e.status === 400 && e.code === BAD_RESPONSE);
    assert.equal(posted, false);
  }

  // Mismatched voter_kid or unexpected status fails with BAD_RESPONSE.
  for (const badResp of [
    { voter_kid: 'wrong-kid', status: 'approved' },
    { voter_kid: kid, status: 'rejected' },
  ]) {
    const api = new ApiClient({
      fetch: async (url) => url.endsWith('/registrations') ? jsonRes(badResp) : jsonRes(validElection),
    });
    await assert.rejects(api.register(id, body), (e: unknown) => e instanceof ApiError && e.status === 200 && e.code === BAD_RESPONSE);
  }
});

test('ApiClient.postEntryWithRetry retries 429/503 with 15s Retry-After cap and never retries 4xx or REVOTE_LIMIT', async () => {
  const waits: number[] = [];
  const callbacks: Array<[number, number, string]> = [];
  const bodies: string[] = [];
  let attempt = 0;
  const responses: Array<() => Response> = [
    () => new Response(JSON.stringify({ code: 'RATE_LIMITED' }), { status: 429, headers: { 'Retry-After': '120' } }),
    () => new Response('down', { status: 503 }),
    () => new Response(JSON.stringify({ code: 'RATE_LIMITED' }), { status: 429, headers: { 'Retry-After': '3' } }),
    () => jsonRes({ receipt: { origin: 'o', seq: 1, leaf_hash: 'AA', promise: { sequenced_at: 1, checkpoint_deadline: 2 }, promise_sig: 'AA' } }),
  ];
  const api = new ApiClient({
    fetch: async (_url, init) => {
      bodies.push(String(init?.body ?? ''));
      return responses[attempt++]!();
    },
    sleep: async (ms) => { waits.push(ms); },
    onRetry: (n, waitMs, err) => { callbacks.push([n, waitMs, err.code]); },
  });

  const result = await api.postEntryWithRetry('el1', 'HDR', 'BDY', 4);
  assert.equal(result.receipt.seq, 1);
  // Attempt 1: Retry-After 120s capped at 15_000 ms.
  // Attempt 2: 503 without Retry-After uses 500 * 2^(2-1) = 1000 ms.
  // Attempt 3: Retry-After 3s = 3000 ms.
  assert.deepEqual(waits, [15_000, 1_000, 3_000]);
  assert.deepEqual(callbacks, [[1, 15_000, 'RATE_LIMITED'], [2, 1_000, 'INTERNAL'], [3, 3_000, 'RATE_LIMITED']]);
  assert.equal(new Set(bodies).size, 1, 'retries resend identical entry bytes');

  // Non-retryable 4xx rejects (400/403/409/422) and 429 REVOTE_LIMIT must never retry.
  for (const [status, code] of [[400, 'MALFORMED_ENTRY'], [403, 'AUTHOR_NOT_AUTHORIZED'], [409, 'WRONG_PHASE'], [422, 'ENTRY_INVALID'], [429, 'REVOTE_LIMIT']] as const) {
    let tries = 0;
    const noRetryWaits: number[] = [];
    const strictApi = new ApiClient({
      fetch: async () => {
        tries++;
        return new Response(JSON.stringify({ code, retryable: false }), { status, headers: { 'Retry-After': '1' } });
      },
      sleep: async (ms) => { noRetryWaits.push(ms); },
    });
    await assert.rejects(strictApi.postEntryWithRetry('el1', 'HDR', 'BDY', 4), (e: unknown) => e instanceof ApiError && e.status === status && e.code === code);
    assert.equal(tries, 1, `status ${status} ${code} must not retry`);
    assert.deepEqual(noRetryWaits, []);
  }
});
