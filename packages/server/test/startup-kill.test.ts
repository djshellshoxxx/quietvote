// QV-08-REQ-008, limited to process death: SIGKILL (TerminateProcess on Windows) does not exercise fsync or power loss.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MerkleTree, b64, b64u, unb64u } from '@quietvote/board';
import { makeCast } from '@quietvote/protocol';
import { DATA_LOCK_NAME } from '../src/data-lock.ts';
import { checkProjections } from '../src/rebuild.ts';
import { World } from './helpers/world.ts';

const TRIALS = 20;
const PER_TRIAL = 5;
const SEED = Number(process.env['QV_KILL_SEED'] ?? 20261224);
const helper = fileURLToPath(new URL('./helpers/killable-server.ts', import.meta.url));

/** mulberry32: the kill schedule is reproducible from the logged seed (process scheduling itself is not). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function launch(dir: string, clock: number): Promise<{ child: ChildProcess; url: string }> {
  const child = spawn(process.execPath, [helper, dir, String(clock)], { stdio: ['ignore', 'pipe', 'ignore'] });
  const url = await new Promise<string>((resolve, reject) => {
    child.stdout!.setEncoding('utf8').once('data', (line: string) => resolve(line.trim()));
    child.once('exit', (code) => reject(new Error(`server process exited early (${code})`)));
  });
  return { child, url };
}

test('SIGKILL of the server process (not power loss): every returned receipt survives reopen and the tree verifies', { timeout: 120_000 }, async (t) => {
  t.diagnostic(`QV_KILL_SEED=${SEED}`);
  const next = random(SEED);
  const w = new World({ seed: 'kill-durability', n: 3, t: 2, voters: TRIALS * PER_TRIAL, witnessQuorum: 0 });
  let running: ChildProcess | undefined;
  try {
    await w.start();
    await w.setupOrgAndElection();
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    await w.open();
    const ballots = w.voters.map((v, i) => w.entry('ballot', v, makeCast(w.params, v.secretKey, w.build(i, { budget: ['yes'], chair: ['ann'] }))));
    await w.server.stop();

    const receipts = new Map<number, string>();
    const base = `/api/v1/elections/${w.electionId}`;
    const verify = async (): Promise<void> => {
      const entries: { seq: number; leaf_hash: string }[] = [];
      for (let from: number | null = 0; from !== null;) {
        const page = await w.get(`${base}/log/entries?from=${from}&limit=1000`);
        assert.equal(page.status, 200, page.text);
        entries.push(...page.json.entries);
        from = page.json.next_from;
      }
      for (const [seq, leaf] of receipts) assert.equal(entries[seq]?.leaf_hash, leaf, `receipt for seq ${seq} lost or changed`);
      const tree = new MerkleTree();
      for (const [seq, e] of entries.entries()) { assert.equal(e.seq, seq); tree.appendLeafHash(unb64u(e.leaf_hash)!); }
      const state = await w.get(`${base}/state`);
      assert.equal(state.json.integrity, 'ok', state.text);
      assert.equal(state.json.tree_size, entries.length);
      const head = await w.get(`${base}/log/checkpoint`, { accept: 'application/json' });
      assert.equal(head.status, 200, head.text);
      assert.equal(head.json.root, b64(tree.root()), 'checkpoint root does not match the stored leaves');
    };

    let unanswered = 0;
    for (let trial = 0; trial <= TRIALS; trial++) {
      const server = await launch(w.dir, w.clock + (trial + 1) * 60_000);
      running = server.child;
      w.base = server.url;
      await verify();
      const exited = once(server.child, 'exit');
      if (trial < TRIALS) {
        // Kill after a seeded number of responses plus a short seeded delay, with the remaining appends in flight.
        const after = Math.floor(next() * PER_TRIAL);
        const delay = Math.floor(next() * 20);
        let answered = 0;
        let killed = false;
        const kill = (): void => {
          if (killed) return;
          killed = true;
          setTimeout(() => server.child.kill('SIGKILL'), delay);
        };
        const sends = ballots.slice(trial * PER_TRIAL, (trial + 1) * PER_TRIAL).map(async (e) => {
          try {
            const r = await w.submit(e.headerBytes, e.body);
            assert.equal(r.status, 201, r.text);
            receipts.set(r.json.receipt.seq, r.json.receipt.leaf_hash);
            assert.equal(r.json.receipt.leaf_hash, b64u(unb64u(r.json.receipt.leaf_hash)!));
            if (++answered > after) kill();
          } catch (error) {
            if (!killed) throw error;
            unanswered++;
          }
        });
        if (after === 0) kill();
        await Promise.all(sends);
      }
      server.child.kill('SIGKILL');
      await exited;
      running = undefined;
      rmdirSync(join(w.dir, DATA_LOCK_NAME)); // the documented operator step after a killed process
    }
    t.diagnostic(`receipts=${receipts.size} requests_cut_off=${unanswered}`);
    assert.ok(receipts.size > 0 && unanswered > 0, 'the schedule must both deliver receipts and cut appends off');
    assert.deepEqual(checkProjections(w.dir).elections.map((e) => e.status), ['match']);
  } finally {
    running?.kill('SIGKILL');
    await w.stop();
  }
});
