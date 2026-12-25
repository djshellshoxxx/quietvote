// QV-31 §5 health endpoints (QV-31-REQ-005/011) and the aggregate load level at /status (QV-29 §9). Bodies carry no ids, counts or
// error text, and do not depend on the caller. Not implemented: a clock offset check (the server has no reference clock, so the
// `clock` reason is never produced) and `tree_size`/`sth_age_s` (there is one log per election, not one per instance).
import { accessSync, constants, existsSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import type { Env } from './env.ts';
import { guardState } from './witness-watch.ts';
import type { Reply, Route } from './http.ts';

export type ReadyReason = 'db' | 'log' | 'disk' | 'key';

/** The first failing readiness check, or undefined. */
export function readyFailure(env: Env): ReadyReason | undefined {
  const { dataDir, minFreeBytes } = env.cfg;
  try {
    env.control.tx(() => env.control.instanceId());
  } catch {
    return 'db';
  }
  try {
    accessSync(dataDir, constants.W_OK);
    const elections = join(dataDir, 'elections');
    if (existsSync(elections)) accessSync(elections, constants.W_OK);
  } catch {
    return 'log';
  }
  if (minFreeBytes > 0) {
    // The same floor that stops appends (election.ts).
    try {
      const s = statfsSync(dataDir, { bigint: true });
      if (s.bavail * s.bsize < BigInt(Math.ceil(minFreeBytes)) || s.bavail * 20n < s.blocks) return 'disk';
    } catch {
      return 'disk';
    }
  }
  return env.kek.unsafeExport().length === 32 ? undefined : 'key';
}

const unready = (reason: ReadyReason): Reply => ({ status: 503, json: { status: 'unready', reason }, cache: 'no-store' });

export function healthRoutes(env: Env, loadLevel: () => number): Route[] {
  const route = (path: string, handler: () => Reply): Route => ({ method: 'GET', path, cls: 'R', auth: 'none', handler });
  return [
    route('/health/live', () => ({ status: 200, json: { status: 'ok' } })),
    route('/health/ready', () => {
      const reason = readyFailure(env);
      return reason === undefined ? { status: 200, json: { status: 'ready' } } : unready(reason);
    }),
    // Reports recorded integrity failures (self-audit, gossip, startup checks); it does not run an audit per request.
    route('/health/integrity', () => {
      try {
        return { status: 200, json: { consistent: env.control.quarantinedElections().length === 0 } };
      } catch {
        return unready('db');
      }
    }),
    // `rollback_guard` appears only when witnesses or mirrors are configured (QV-18-REQ-053).
    route('/status', () => {
      const guard = guardState(env);
      return { status: 200, json: { load_level: `L${loadLevel()}`, ...(guard === 'not_configured' ? {} : { rollback_guard: guard }) } };
    }),
  ];
}
