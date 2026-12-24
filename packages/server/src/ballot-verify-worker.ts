// Verification worker: answers each request with the verdict and the digests of exactly the bytes it checked.
import { parentPort } from 'node:worker_threads';
import { parseQvJson, pointFromBytes } from '@quietvote/crypto';
import { bodyDigest, checkBallot, paramsDigest } from './ballot-verify.ts';
import type { VerifyRequest, VerifyReply } from './verify-pool.ts';

parentPort!.on('message', (m: VerifyRequest) => {
  const rec = parseQvJson(m.body) as { body: { voter: string } };
  const p = m.params;
  // The main thread has already checked the roll; here only the envelope's own voter is admitted.
  const verdict = checkBallot({ manifest: p.manifest, mh: p.mh, K: pointFromBytes(p.K), ctx: p.ctx }, new Set([rec.body.voter]), rec);
  const reply: VerifyReply = { id: m.id, body: bodyDigest(m.body), params: paramsDigest(p), verdict };
  parentPort!.postMessage(reply);
});
