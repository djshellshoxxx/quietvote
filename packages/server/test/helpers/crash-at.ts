// SPDX-License-Identifier: AGPL-3.0-or-later
// A real server process that SIGKILLs itself at one named step of the next append: argv = dataDir, clock (ms),
// election id, step. Process death only; it does not exercise fsync or power loss.
import { buildServer } from '../../src/index.ts';

export const CRASH_STEPS = ['written-not-committed', 'committed', 'anchored', 'applied', 'completed', 'published'] as const;

if (process.argv[1]?.endsWith('crash-at.ts')) {
  const [dataDir, clock, electionId, step] = process.argv.slice(2);
  const rate = { limit: 1_000_000, windowSec: 60 };
  const server = buildServer({
    dataDir: dataDir!, now: () => Number(clock), logSink: () => {}, minFreeBytes: 0, minBallotIntervalSec: 2,
    rate: { read: rate, proof: rate, writeKey: rate, writePre: rate, auth: rate, manage: rate, export: rate, gossip: rate, inviteFail: rate },
  });
  const { url } = await server.start();
  const rt = (await server.pool.get(electionId!))! as unknown as Record<string, any>;
  let inAppend = false;
  const die = (here: typeof CRASH_STEPS[number]): void => {
    if (here !== step || !inAppend) return;
    process.stdout.write('dying\n');
    process.kill(process.pid, 'SIGKILL');
  };
  const before = (owner: Record<string, any>, name: string, hook: () => void): void => {
    const real = owner[name].bind(owner);
    owner[name] = (...args: unknown[]) => { hook(); return real(...args); };
  };
  const tx = rt.edb.tx.bind(rt.edb);
  rt.edb.tx = (fn: () => unknown) => tx(() => {
    const size = rt.edb.store.size();
    const value = fn();
    if (rt.edb.store.size() > size) { inAppend = true; die('written-not-committed'); }
    return value;
  });
  before(rt, 'persistRuntimeAnchor', () => die('committed'));
  before(rt, 'apply', () => die('anchored'));
  before(rt, 'completeAppendEvents', () => die('applied'));
  before(rt, 'publish', () => die('completed'));
  before(rt, 'outcomeFor', () => die('published'));
  process.stdout.write(url + '\n');
}
