// SPDX-License-Identifier: AGPL-3.0-or-later
// QV-08-REQ-020: the docs/08 section 8.2 M-tier rows that one process can measure. Off by default:
//   QV_BENCH=1 node bench/reference-10k.ts                       (10,000 voters; long)
//   QV_BENCH=1 QV_BENCH_VOTERS=20 node bench/reference-10k.ts    (smoke run, not the M tier)
// It reports measurements beside the targets. It does not pass or fail the requirement: no reference hardware or
// regression baseline is defined, and the client runs in this process, so server latency and CPU are upper bounds.
import { statSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, loadavg, totalmem } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseQvJson } from '@quietvote/crypto';
import { makeCast, signRecord, verifyElection } from '@quietvote/protocol';
import { World } from '../packages/server/test/helpers/world.ts';

const M_VOTERS = 10_000;
const RATE = 25;
const INVITE_BATCH = 1000;

async function registerAll(w: World): Promise<void> {
  for (let from = 0; from < w.voters.length; from += INVITE_BATCH) {
    const batch = w.voters.slice(from, from + INVITE_BATCH);
    const inv = await w.signed('POST', `/api/v1/elections/${w.electionId}/invites`, { count: batch.length }, w.owner, w.idemKey());
    if (inv.status !== 201) throw new Error(`invites ${inv.status}`);
    for (const [i, voter] of batch.entries()) {
      const code = (inv.json.invites as { code: string }[])[i]!.code;
      const r = await w.req('POST', `/api/v1/elections/${w.electionId}/registrations`, w.registrationBody(code, voter));
      if (r.status !== 201) throw new Error(`registration ${r.status}`);
    }
  }
  w.rollHex = w.voters.map((v) => Buffer.from(v.publicKey).toString('hex')).sort();
}

const percentile = (values: number[], p: number): number => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]!;
const round = (n: number): number => Math.round(n * 10) / 10;
const ok = (status: number, want: number, what: string): void => { if (status !== want) throw new Error(`${what}: ${status}`); };

async function run(voters: number): Promise<unknown> {
  const w = new World({ seed: 'reference-10k', n: 3, t: 2, voters, witnessQuorum: 0 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await registerAll(w);
    ok((await w.publishManifest()).status, 201, 'manifest');
    await w.ceremony();
    ok((await w.open()).status, 201, 'open');
    const ballots = w.voters.map((v, i) => w.entry('ballot', v, makeCast(w.params, v.secretKey, w.build(i, { budget: ['yes'], chair: ['ann'] }))));

    const loadBefore = loadavg()[0]!;
    const cpu = process.cpuUsage();
    const start = performance.now();
    const latencies = await Promise.all(ballots.map(async (e, i) => {
      await new Promise((r) => setTimeout(r, Math.max(0, start + (i * 1000) / RATE - performance.now())));
      const sent = performance.now();
      ok((await w.submit(e.headerBytes, e.body)).status, 201, 'ballot');
      return performance.now() - sent;
    }));
    const seconds = (performance.now() - start) / 1000;
    const used = process.cpuUsage(cpu);

    const rt = (await w.server.pool.get(w.electionId))!;
    const reads: number[] = [];
    for (let i = 0; i < Math.min(200, voters); i++) {
      const sent = performance.now();
      ok((await w.get(`/api/v1/elections/${w.electionId}/log/proof/inclusion?seq=${(i * 7919) % rt.log.size}`)).status, 200, 'inclusion');
      reads.push(performance.now() - sent);
    }

    ok((await w.close()).status, 201, 'close');
    for (const j of [1, 3]) { ok((await w.trusteeShares(j)).status, 201, 'shares'); w.tick(); }
    const draft = await w.get(`/api/v1/elections/${w.electionId}/tally/draft?decrypters=1,3`);
    const c0 = w.coord[0]!;
    ok((await w.post('tally_result', c0, signRecord(c0.secretKey, c0.publicKey, w.params.ctx, draft.json.body))).status, 201, 'tally');

    const exported = await w.get(`/api/v1/elections/${w.electionId}/export.json`);
    ok(exported.status, 200, 'export');
    const bytes = new TextEncoder().encode(exported.text);
    const verifyStart = performance.now();
    const report = await verifyElection(parseQvJson(bytes));
    const verifySeconds = (performance.now() - verifyStart) / 1000;

    rt.edb.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const storage = statSync(join(w.dir, 'elections', w.electionId.slice(0, 2), `${w.electionId}.sqlite`)).size;
    const row = (target: string, measured: number, unit: string) => ({ target, measured: round(measured), unit });
    return {
      benchmark: 'reference-10k', m_tier_size: voters === M_VOTERS, voters,
      reference_hardware: false, verdict: 'not_evaluated',
      machine: { cpus: availableParallelism(), model: cpus()[0]!.model, memory_gib: round(totalmem() / 2 ** 30), node: process.version,
        load_average_before_ingest: round(loadBefore), load_average_after: round(loadavg()[0]!) },
      metrics: {
        ballot_ingest_sustained: row('25/s', voters / seconds, 'per second (offered at 25/s)'),
        ballot_admission_p95: row('< 500 ms', percentile(latencies, 0.95), 'ms, request to response'),
        cpu_per_ballot: row('about 15 ms (estimate)', (used.user + used.system) / 1000 / voters, 'ms, client and server'),
        inclusion_proof_p95: row('< 50 ms', percentile(reads, 0.95), 'ms, request to response'),
        board_entries: row('about 30k', rt.log.size, 'entries'),
        board_storage: row('about 100 MB', storage / 1e6, 'MB'),
        export_size: row('about 80 MB', bytes.length / 1e6, 'MB'),
        full_verification: row('< 5 min', verifySeconds, 's, one thread'),
      },
      verification_verdict: report.verdict,
      not_measured: ['concurrent elections per instance', 'web ballot construction', 'web bundle size', 'trustee decryption time',
        'checkpoint cadence', 'availability', 'RPO/RTO'],
    };
  } finally { await w.stop(); }
}

if (process.env['QV_BENCH'] !== '1') {
  process.stdout.write('not_run: set QV_BENCH=1 to run the reference benchmark\n');
} else {
  const voters = Number(process.env['QV_BENCH_VOTERS'] ?? M_VOTERS);
  if (!Number.isInteger(voters) || voters < 3 || voters > M_VOTERS) throw new Error(`QV_BENCH_VOTERS must be 3..${M_VOTERS}`);
  const json = JSON.stringify(await run(voters), null, 2) + '\n';
  if (process.env['QV_BENCH_REPORT']) writeFileSync(process.env['QV_BENCH_REPORT'], json);
  process.stdout.write(json);
}
