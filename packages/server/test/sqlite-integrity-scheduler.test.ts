// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-28-REQ-020
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, clearQuarantine, selfAuditWork } from '../src/admin.ts';
import { ApiError } from '../src/problem.ts';
import { JobError } from '../src/jobs.ts';
import { SQLITE_QUICK_CHECK_INTERVAL_MS } from '../src/self-audit.ts';
import { World } from './helpers/world.ts';

const HOUR = 60 * 60 * 1000;
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function observeChecks(t: TestContext, w: World) {
  const c = w.server.env.control;
  const created: string[] = [];
  const completed: string[] = [];
  const waiters = new Map<number, (id: string) => void>();
  const create = c.createJob.bind(c), finish = c.finishJob.bind(c);
  t.mock.method(c, 'createJob', (spec: Parameters<typeof c.createJob>[0]) => {
    const row = create(spec);
    if (spec.kind === 'self_audit' && JSON.parse(spec.params).check === 'sqlite_quick') created.push(row.job_id);
    return row;
  });
  t.mock.method(c, 'finishJob', (...args: Parameters<typeof c.finishJob>) => {
    finish(...args);
    if (created.includes(args[0])) {
      completed.push(args[0]);
      waiters.get(completed.length - 1)?.(args[0]);
    }
  });
  const done = (index = 0): Promise<string> => completed[index] !== undefined
    ? Promise.resolve(completed[index]!) : new Promise((resolve) => { waiters.set(index, resolve); });
  return { created, done };
}

test('SQLite quick-check: hourly checks detect non-log corruption and retain quarantine after repair/restart', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = new World({ seed: 'sqlite-quick-corruption', n: 3, t: 2, voters: 0, server: { retentionSweepMs: 0 } });
  await w.start();
  try {
    assert.equal(SQLITE_QUICK_CHECK_INTERVAL_MS, HOUR);
    await w.setupOrgAndElection();
    const rt = (await w.server.pool.get(w.electionId))!;
    const checks = observeChecks(t, w);
    // SQLite reports this CHECK violation, although every signed log byte is unchanged.
    rt.edb.db.exec('CREATE TABLE integrity_probe(value INTEGER CHECK(value = 1)) STRICT; PRAGMA ignore_check_constraints=ON; INSERT INTO integrity_probe VALUES (2); PRAGMA ignore_check_constraints=OFF');
    t.mock.timers.tick(HOUR - 1);
    assert.equal(checks.created.length, 0);
    t.mock.timers.tick(1);
    assert.equal(checks.created.length, 1, 'a quick check is due after one hour');
    const job = w.server.env.control.job(await checks.done())!;
    assert.equal(job.state, 'done');
    assert.deepEqual(JSON.parse(job.result!), { ok: false, checked: 1, mismatched: 1, unavailable: 0 });
    assert.equal(JSON.parse(rt.forcedQuarantine!).code, 'SQLITE_INTEGRITY');
    assert.ok(w.server.env.control.quarantinedElections().some((row) => row.election_id === rt.id));
    rt.edb.db.exec('DELETE FROM integrity_probe');
    await tick();
    await w.server.stop();
    await w.start();
    assert.equal(JSON.parse((await w.server.pool.get(w.electionId))!.forcedQuarantine!).code, 'SQLITE_INTEGRITY');
  } finally { await w.stop(); t.mock.timers.reset(); }
});

test('SQLite full audit checks storage outside the log and returns only fixed diagnostics', async () => {
  const w = new World({ seed: 'sqlite-full-corruption', n: 3, t: 2, voters: 0 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    const rt = (await w.server.pool.get(w.electionId))!;
    assert.equal((await auditLog(rt)).ok, true);
    rt.edb.db.exec('CREATE TABLE private_diagnostic_marker(value INTEGER CHECK(value = 1)) STRICT; PRAGMA ignore_check_constraints=ON; INSERT INTO private_diagnostic_marker VALUES (2); PRAGMA ignore_check_constraints=OFF');
    assert.equal((await auditLog(rt)).ok, true, 'the unchanged log itself does not reveal SQLite constraint corruption');
    const outcome = await selfAuditWork(w.server.env, rt, { signal: new AbortController().signal, jobId: 'test', progress() {}, tick });
    const result = outcome.result as { ok: boolean; check: string; failures: unknown[]; incident: string };
    assert.equal(result.ok, false);
    assert.deepEqual(result.failures, [{ rule: 'SQLITE_INTEGRITY', detail: 'SQLite reported inconsistent database storage' }]);
    assert.equal(result.check, 'sqlite_full');
    assert.ok(!JSON.stringify(result).includes('private_diagnostic_marker'));
    await assert.rejects(clearQuarantine(w.server.env, w.server.pool, rt.id, result.incident, ['witness:w1'], 'test'),
      (error: unknown) => error instanceof ApiError && error.code === 'STATE_CONFLICT' && error.message === 'SQLite reported inconsistent database storage');
  } finally { await w.stop(); }
});

test('SQLite quick-check: unavailable checks fail closed, stay sanitized and do not hide later elections', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = new World({ seed: 'sqlite-check-unavailable', n: 3, t: 2, voters: 0, server: { retentionSweepMs: 0 } });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.server.pool.create(w.orgId, 'Second draft', 'public');
    const first = w.server.env.control.listAllElections(undefined, undefined, 100)[0]!.election_id;
    const rt = (await w.server.pool.get(first))!;
    const prepare = rt.edb.db.prepare.bind(rt.edb.db);
    t.mock.method(rt.edb.db, 'prepare', (sql: string) => {
      if (sql === 'PRAGMA quick_check(1)') throw new Error('private SQLite exception marker');
      return prepare(sql);
    });
    const checks = observeChecks(t, w);
    t.mock.timers.tick(HOUR);
    const job = w.server.env.control.job(await checks.done())!;
    assert.equal(job.state, 'done');
    assert.deepEqual(JSON.parse(job.result!), { ok: false, checked: 2, mismatched: 1, unavailable: 0 });
    assert.equal(JSON.parse(rt.forcedQuarantine!).code, 'SQLITE_CHECK_UNAVAILABLE');
    assert.equal(rt.inUse, 0);
    assert.ok(!JSON.stringify(job).includes('private SQLite'));
    assert.ok(!w.logs.join('\n').includes('private SQLite'));
  } finally { await w.stop(); t.mock.timers.reset(); }
});

test('SQLite quick-check: an unwritable election retains its refusal in the independent control registry', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = new World({ seed: 'sqlite-quarantine-write-failure', n: 3, t: 2, voters: 0, server: { retentionSweepMs: 0 } });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.server.pool.create(w.orgId, 'Healthy draft', 'public');
    const first = w.server.env.control.listAllElections(undefined, undefined, 100)[0]!.election_id;
    const rt = (await w.server.pool.get(first))!;
    rt.edb.db.exec('CREATE TABLE integrity_probe(value INTEGER CHECK(value = 1)) STRICT; PRAGMA ignore_check_constraints=ON; INSERT INTO integrity_probe VALUES (2); PRAGMA ignore_check_constraints=OFF');
    const write = t.mock.method(rt.edb, 'setQuarantine', () => { throw new Error('private unwritable database marker'); });
    const checks = observeChecks(t, w);
    t.mock.timers.tick(HOUR);
    const job = w.server.env.control.job(await checks.done())!;
    assert.equal(job.state, 'failed');
    assert.deepEqual(JSON.parse(job.error!), { code: 'SELF_AUDIT_INCOMPLETE', detail: 'one or more election databases could not be checked', checked: 1, mismatched: 0, unavailable: 1 });
    assert.ok(rt.forcedQuarantine);
    assert.equal(w.server.env.control.election(first)!.quarantine, rt.forcedQuarantine);
    assert.throws(() => rt.assertHealthy(), { code: 'QUARANTINED' });
    assert.equal(rt.inUse, 0);
    assert.ok(!JSON.stringify(job).includes('private unwritable'));
    write.mock.restore();
    rt.edb.db.exec('DELETE FROM integrity_probe');
    await tick();
    await w.server.stop();
    await w.start();
    assert.equal(JSON.parse((await w.server.pool.get(first))!.forcedQuarantine!).code, 'SQLITE_INTEGRITY');
  } finally { await w.stop(); t.mock.timers.reset(); }
});

test('SQLite quick-check: repeated ticks queue one quick sweep and retain the due full audit', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = new World({ seed: 'sqlite-quick-fifo', n: 3, t: 2, voters: 0, server: { retentionSweepMs: 0 } });
  await w.start();
  const release = deferred(), entered = deferred();
  try {
    w.server.jobs.submit('admin', 4, { kind: 'backup', election_id: null, params: {}, created_by: 'system' }, async () => {
      entered.resolve(); await release.promise; return {};
    });
    await entered.promise;
    const checks = observeChecks(t, w);
    t.mock.timers.tick(5 * HOUR);
    assert.equal(checks.created.length, 1);
    assert.equal(w.server.jobs.active('periodic-sqlite-quick-check'), 1);
    assert.equal(w.server.jobs.active('periodic-self-audit'), 0);
    t.mock.timers.tick(HOUR);
    assert.equal(w.server.jobs.active('periodic-self-audit'), 1, 'a pending quick check cannot suppress the full audit');
    t.mock.timers.tick(12 * HOUR);
    assert.equal(checks.created.length, 1);
    assert.equal(w.server.jobs.active('periodic-self-audit'), 1);
    const stopping = w.server.stop();
    assert.equal(JSON.parse(w.server.env.control.job(await checks.done())!.error!).code, 'CANCELLED');
    release.resolve();
    await stopping;
    t.mock.timers.tick(2 * HOUR);
    assert.equal(checks.created.length, 1);
  } finally { release.resolve(); await w.stop(); t.mock.timers.reset(); }
});

test('SQLite quick-check: cancellation during acquisition performs no check or later audit', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = new World({ seed: 'sqlite-quick-cancel', n: 3, t: 2, voters: 0, server: { retentionSweepMs: 0 } });
  await w.start();
  const release = deferred(), entered = deferred();
  try {
    await w.setupOrgAndElection();
    const rt = (await w.server.pool.get(w.electionId))!;
    const checks = observeChecks(t, w);
    t.mock.method(w.server.pool, 'get', async () => { entered.resolve(); await release.promise; return rt; });
    t.mock.timers.tick(HOUR);
    await entered.promise;
    const stopping = w.server.stop();
    release.resolve();
    const job = w.server.env.control.job(await checks.done())!;
    assert.equal(JSON.parse(job.error!).code, 'CANCELLED');
    assert.equal(w.server.env.control.auditRows().filter((row) => row.action === 'election.sqlite_quick_check').length, 0);
    assert.equal(rt.inUse, 0);
    await stopping;
  } finally { release.resolve(); await w.stop(); t.mock.timers.reset(); }
});

test('SQLite quick-check: failed admission logs a fixed code and retries at the next hourly boundary', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = new World({ seed: 'sqlite-quick-admission', n: 3, t: 2, voters: 0, server: { retentionSweepMs: 0 } });
  await w.start();
  try {
    const checks = observeChecks(t, w);
    const submit = w.server.jobs.submit.bind(w.server.jobs);
    let fail = true;
    t.mock.method(w.server.jobs, 'submit', (...args: Parameters<typeof submit>) => {
      if (fail) { fail = false; throw new Error('private queue failure marker'); }
      return submit(...args);
    });
    t.mock.timers.tick(HOUR);
    assert.equal(checks.created.length, 0);
    assert.ok(w.logs.some((line) => JSON.parse(line).code === 'SQLITE_QUICK_CHECK_SCHEDULE_FAILED'));
    assert.ok(!w.logs.join('\n').includes('private queue'));
    t.mock.timers.tick(HOUR);
    const job = w.server.env.control.job(await checks.done())!;
    assert.equal(job.state, 'done');
    assert.deepEqual(JSON.parse(job.result!), { ok: true, checked: 0, mismatched: 0, unavailable: 0 });
  } finally { await w.stop(); t.mock.timers.reset(); }
});

test('SQLite audits: cancelled operator work never scans storage or writes an integrity incident', async (t) => {
  const w = new World({ seed: 'sqlite-operator-preabort', n: 3, t: 2, voters: 0 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    const rt = (await w.server.pool.get(w.electionId))!;
    const shutdown = new AbortController(); shutdown.abort();
    const prepare = t.mock.method(rt.edb.db, 'prepare');
    const quarantine = t.mock.method(rt, 'markQuarantine');
    const audit = t.mock.method(w.server.env.control, 'audit');
    for (const quick of [false, true]) {
      await assert.rejects(selfAuditWork(w.server.env, rt, { signal: shutdown.signal, jobId: 'test', progress() {}, tick }, quick),
        (error: unknown) => error instanceof JobError && error.code === 'CANCELLED');
    }
    assert.equal(prepare.mock.callCount(), 0);
    assert.equal(quarantine.mock.callCount(), 0);
    assert.equal(audit.mock.callCount(), 0);
    assert.equal(rt.inUse, 0);
  } finally { await w.stop(); }
});
