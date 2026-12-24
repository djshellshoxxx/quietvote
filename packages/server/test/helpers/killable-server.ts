// A real server process for crash tests: argv = dataDir, clock start (ms). Prints its base URL, then serves until killed.
import { buildServer } from '../../src/index.ts';

const [dataDir, start] = process.argv.slice(2);
const t0 = Date.now();
const rate = { limit: 1_000_000, windowSec: 60 };
const server = buildServer({
  dataDir: dataDir!, now: () => Number(start) + (Date.now() - t0), logSink: () => {}, minFreeBytes: 0, minBallotIntervalSec: 2,
  keepAliveTimeoutMs: 30_000,
  rate: { read: rate, proof: rate, writeKey: rate, writePre: rate, auth: rate, manage: rate, export: rate, gossip: rate, inviteFail: rate },
});
process.stdout.write((await server.start()).url + '\n');
