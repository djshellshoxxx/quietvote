// Fail-closed append guards: QV-12-REQ-006 (protocol compatibility) and QV-12-REQ-004 (clock behind the log).
import { PROTO_ID } from '@quietvote/protocol';
import { ApiError } from './problem.ts';

/** The spec's tolerance (QV-12-REQ-004). Not configurable. */
export const MAX_CLOCK_BACKSTEP_SEC = 1;

/** Admission already rejects such a manifest; this covers one that a different build wrote to disk. Reads stay available. */
export function assertProtocolSupported(manifest: { proto: string } | undefined): void {
  if (manifest !== undefined && manifest.proto !== PROTO_ID) {
    throw new ApiError(503, 'LOG_UNAVAILABLE', 'this server build does not support the protocol named in the signed manifest; reads still work',
      { reason: 'E_VERSION', retryable: false });
  }
}

/**
 * Local evidence only: the server time of the last sequenced entry. A clock more than 1 s behind it stops appends
 * until the clock is corrected. This detects a backward step, not absolute offset from a time source.
 */
export function assertClockNotBehindLog(lastSequencedAt: number | undefined, nowSec: number): void {
  if (lastSequencedAt !== undefined && lastSequencedAt - nowSec > MAX_CLOCK_BACKSTEP_SEC) {
    throw new ApiError(503, 'LOG_UNAVAILABLE', 'the server clock is behind the last log entry; correct the clock before appending',
      { reason: 'CLOCK_ROLLBACK' });
  }
}
