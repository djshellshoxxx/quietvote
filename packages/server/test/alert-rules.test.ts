// QV-12-REQ-011 / QV-31-REQ-012: every shipped alert rule uses an emitted, allowlisted metric and fires and clears on
// synthetic samples. The evaluator understands only the expression shape the file uses; it is not a PromQL engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { METRIC_SCHEMA, MetricsRegistry } from '../src/metrics.ts';
import { World } from './helpers/world.ts';

const FILE = readFileSync(new URL('../../../deploy/alerts.rules.yml', import.meta.url), 'utf8');
const rules = [...FILE.matchAll(/^ {6}- alert: (\w+)\n(?: {8}#.*\n)* {8}expr: (.+)$/gm)].map((m) => ({ name: m[1]!, expr: m[2]! }));
const missing = [...FILE.matchAll(/^# {3}missing: (qv_\w+)/gm)].map((m) => m[1]!);

/** `metric < factor * size` over a Prometheus text page; an absent series never fires. */
function firing(expr: string, page: string): boolean {
  const m = /^(qv_\w+) < ([\d.e]+) \* ([\d.e]+)$/.exec(expr);
  assert.ok(m, `unsupported expression: ${expr}`);
  const sample = new RegExp(`^${m[1]} (\\S+)$`, 'm').exec(page);
  return sample !== null && Number(sample[1]) < Number(m[2]) * Number(m[3]);
}
function page(metric: string, value: number): string {
  const registry = new MetricsRegistry({});
  registry.set(metric, value);
  return registry.render();
}

const synthetic: Record<string, { fires: number; clears: number }> = {
  QuietVoteDiskFreeLow: { fires: 19e9, clears: 21e9 },
};

test('each alert rule fires on a bad sample, clears on a good one and stays quiet without data', () => {
  assert.equal(FILE.match(/- alert:/g)!.length, rules.length, 'every rule was parsed');
  assert.deepEqual(rules.map((r) => r.name), Object.keys(synthetic), 'every rule has synthetic data');
  for (const { name, expr } of rules) {
    const metric = expr.split(' ')[0]!;
    assert.ok(firing(expr, page(metric, synthetic[name]!.fires)), `${name} fires`);
    assert.ok(!firing(expr, page(metric, synthetic[name]!.clears)), `${name} clears`);
    assert.ok(!firing(expr, ''), `${name} without data`);
  }
});

test('rules use only metrics the running server emits, and the missing list stays true', async () => {
  const w = new World({ seed: 'alert-rules', n: 3, t: 2, voters: 0, server: { metrics: { port: 0 } } });
  await w.start();
  try {
    const emitted = await w.server.telemetry!.render();
    for (const { expr } of rules) {
      for (const metric of expr.match(/qv_\w+/g)!) {
        assert.ok(Object.hasOwn(METRIC_SCHEMA, metric), `${metric} is not allowlisted`);
        assert.match(emitted, new RegExp(`^${metric}[ {]`, 'm'), `${metric} is not emitted`);
      }
    }
    assert.equal(missing.length, 5);
    for (const metric of missing) assert.ok(!Object.hasOwn(METRIC_SCHEMA, metric), `${metric} now exists: add its rule`);
  } finally { await w.stop(); }
});
