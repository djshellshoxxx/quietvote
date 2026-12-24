// QV-12-REQ-011 / QV-31-REQ-012: every shipped alert rule uses an emitted, allowlisted metric and fires and clears on
// synthetic samples. The evaluator understands only the expression shape the file uses; it is not a PromQL engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bytesToHex } from '@quietvote/crypto';
import { METRIC_SCHEMA, MetricsRegistry } from '../src/metrics.ts';
import { fullElection, waitJob } from './helpers/full.ts';
import { kp } from './helpers/world.ts';

const FILE = readFileSync(new URL('../../../deploy/alerts.rules.yml', import.meta.url), 'utf8');
const rules = [...FILE.matchAll(/^ {6}- alert: (\w+)\n(?: {8}#.*\n)* {8}expr: (.+)$/gm)].map((m) => ({ name: m[1]!, expr: m[2]! }));
const missing = [...FILE.matchAll(/^# {3}missing: (qv_\w+)/gm)].map((m) => m[1]!);

type Sample = { name: string; labels: Record<string, string>; value: number };
const samples = (page: string): Sample[] => [...page.matchAll(/^(qv_\w+)(?:\{(.*)\})? (\S+)$/gm)].map((m) => ({
  name: m[1]!, value: Number(m[3]), labels: Object.fromEntries([...(m[2] ?? '').matchAll(/(\w+)="([^"]*)"/g)].map((l) => [l[1]!, l[2]!])) }));

/** `or` of `and on()` chains of: `selector OP number [* number]`, `absent(selector)`, `sum(selector) > number`. */
function firing(expr: string, page: string): boolean {
  const all = samples(page);
  const select = (selector: string): Sample[] => {
    const m = /^(qv_\w+)(?:\{(\w+)(=~?)"([^"]*)"\})?$/.exec(selector);
    assert.ok(m, `unsupported selector: ${selector}`);
    return all.filter((s) => s.name === m[1] && (m[2] === undefined ||
      (m[3] === '=' ? s.labels[m[2]] === m[4] : new RegExp(`^(?:${m[4]})$`).test(s.labels[m[2]] ?? ''))));
  };
  const term = (text: string): boolean => {
    const absent = /^absent\((.+)\)$/.exec(text);
    if (absent) return select(absent[1]!).length === 0;
    const m = /^(.+?) (<|>) ([\d.e]+)(?: \* ([\d.e]+))?$/.exec(text);
    assert.ok(m, `unsupported expression: ${text}`);
    const sum = /^sum\((.+)\)$/.exec(m[1]!);
    const found = select(sum ? sum[1]! : m[1]!);
    const values = sum && found.length > 0 ? [found.reduce((total, s) => total + s.value, 0)] : found.map((s) => s.value);
    const limit = Number(m[3]) * Number(m[4] ?? 1);
    return values.some((v) => (m[2] === '<' ? v < limit : v > limit));
  };
  return expr.split(' or ').some((chain) => chain.split(' and on() ').every(term));
}

function page(values: { disk?: number; sth?: number; backup?: number; open?: number; paused?: number }): string {
  const registry = new MetricsRegistry({ kind: ['full'], state: ['OPEN', 'PAUSED'] });
  if (values.disk !== undefined) registry.set('qv_disk_free_bytes', values.disk);
  if (values.sth !== undefined) registry.set('qv_sth_age_seconds', values.sth);
  if (values.backup !== undefined) registry.set('qv_backup_age_seconds', values.backup, { kind: 'full' });
  registry.set('qv_active_elections', values.open ?? 0, { state: 'OPEN' });
  registry.set('qv_active_elections', values.paused ?? 0, { state: 'PAUSED' });
  return registry.render();
}

const healthy = { disk: 21e9, sth: 599, backup: 7199, open: 1 };
const synthetic: Record<string, { fires: Parameters<typeof page>[0][]; clears: Parameters<typeof page>[0][] }> = {
  QuietVoteDiskFreeLow: { fires: [{ ...healthy, disk: 19e9 }], clears: [healthy, {}] },
  QuietVoteCheckpointStale: { fires: [{ ...healthy, sth: 601 }, { open: 1 }], clears: [healthy, { open: 0, paused: 1 }] },
  QuietVoteBackupStale: { fires: [{ backup: 93_601 }, {}], clears: [{ backup: 93_599 }] },
  QuietVoteBackupStaleOpenElection: { fires: [{ backup: 7201, open: 1 }, { backup: 7201, paused: 1 }], clears: [{ backup: 7201 }, healthy, { open: 1 }] },
};

test('each alert rule fires on bad samples and clears on good ones', () => {
  assert.equal(FILE.match(/- alert:/g)!.length, rules.length, 'every rule was parsed');
  assert.deepEqual(rules.map((r) => r.name), Object.keys(synthetic), 'every rule has synthetic data');
  for (const { name, expr } of rules) {
    for (const v of synthetic[name]!.fires) assert.ok(firing(expr, page(v)), `${name} fires: ${JSON.stringify(v)}`);
    for (const v of synthetic[name]!.clears) assert.ok(!firing(expr, page(v)), `${name} clears: ${JSON.stringify(v)}`);
  }
});

test('rules use only metrics the running server emits, and the missing list stays true', { timeout: 120_000 }, async () => {
  const admin = kp('alert-rules', 'instance-admin');
  const w = await fullElection('alert-rules', { stopAt: 'OPEN', server: { metrics: { port: 0 }, adminKeys: [bytesToHex(admin.publicKey)] } });
  try {
    const render = async (): Promise<Sample[]> => samples(await w.server.telemetry!.render());
    const value = async (name: string): Promise<number | undefined> => (await render()).find((s) => s.name === name)?.value;
    assert.equal(await value('qv_backup_age_seconds'), undefined, 'no backup: absent, not zero');
    const made = await w.signed('POST', '/api/v1/admin/backups', { scope: 'all' }, admin, w.idemKey());
    assert.equal((await waitJob(w, made.json.job_id, admin)).state, 'done');
    w.clock += 3_600_000;
    assert.ok((await value('qv_backup_age_seconds'))! >= 3600);
    // A quiet election: every entry is covered, so a day without traffic is not staleness.
    w.clock += 86_400_000;
    assert.equal(await value('qv_sth_age_seconds'), 0);
    assert.ok(!firing(rules.find((r) => r.name === 'QuietVoteCheckpointStale')!.expr, await w.server.telemetry!.render()), 'quiet election');
    // A stuck one: the newest entry has no checkpoint over it.
    const db = new DatabaseSync(join(w.dir, w.server.env.control.election(w.electionId)!.db_path));
    const { seq, at } = db.prepare('SELECT seq, received_at AS at FROM log_entry ORDER BY seq DESC LIMIT 1').get() as { seq: number; at: number };
    db.prepare('DELETE FROM checkpoint WHERE tree_size > ?').run(seq);
    db.close();
    w.clock = at + 700_000;
    assert.equal(await value('qv_sth_age_seconds'), 700);
    assert.ok(firing(rules.find((r) => r.name === 'QuietVoteCheckpointStale')!.expr, await w.server.telemetry!.render()), 'stuck election');

    const emitted = new Set((await render()).map((s) => s.name));
    for (const { expr } of rules) {
      for (const metric of expr.match(/qv_\w+/g)!) {
        assert.ok(Object.hasOwn(METRIC_SCHEMA, metric), `${metric} is not allowlisted`);
        assert.ok(emitted.has(metric), `${metric} is not emitted`);
      }
    }
    assert.equal(missing.length, 2);
    for (const metric of missing) assert.ok(!Object.hasOwn(METRIC_SCHEMA, metric), `${metric} now exists: add its rule`);

    assert.equal((await w.close()).status, 201);
    assert.equal(await value('qv_sth_age_seconds'), undefined, 'no open election: the sample is dropped, not left stale');
  } finally { await w.stop(); }
});
