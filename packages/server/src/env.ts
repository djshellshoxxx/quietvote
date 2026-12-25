import type { WitnessPolicy } from '@quietvote/board';
import type { ServerConfig } from './config.ts';
import type { ControlDb } from './controldb.ts';
import type { ElectionDb, EventRow } from './electiondb.ts';
import type { Logger } from './logger.ts';
import type { FailureCounter, RateLimiter } from './ratelimit.ts';
import type { VerifyPool } from './verify-pool.ts';
import type { Secret } from './secret.ts';

/** Shared process-wide services handed to every component. */
export interface Env {
  cfg: ServerConfig;
  control: ControlDb;
  kek: Secret<Buffer>;
  limiter: RateLimiter;
  exportLimiter: RateLimiter;
  failures: FailureCounter;
  logger: Logger;
  /** Counters exposed for tests (e.g. QV-29-REQ-001: no proof verification before cheap checks pass). */
  stats: { proofVerifications: number; requests: number; appended: number; importVerifications: number };
  inflight: { n: number };
  /** Off-thread ballot verification; absent means verify inline. */
  verifier?: VerifyPool;
  nowMs(): number;
  nowSec(): number;
  witnessPolicy(quorum: number): WitnessPolicy;
  /** Retry committed election events into durable webhook delivery rows. Returns false on storage failure. */
  recoverEvents?: (who: { electionId: string; orgId: string }, db: ElectionDb) => boolean;
  /** Committed outbox events; wired to the webhook dispatcher. */
  onEvent?: (who: { electionId: string; orgId: string }, ev: EventRow) => void;
}
