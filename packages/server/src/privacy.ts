// QV-26-REQ-050: the effective log policy, built from the running configuration and the logger's own field allowlist.
import type { ServerConfig } from './config.ts';
import { LOG_ALLOWLIST } from './logger.ts';

const logs = (name: RegExp): boolean => [...LOG_ALLOWLIST].some((field) => name.test(field));

export function privacyPolicy(cfg: ServerConfig): Record<string, unknown> {
  return {
    self_attested: true,
    scope: 'Only what this server process records itself. A reverse proxy, Tor daemon, operating system or host in front of it ' +
      'may log more, including client addresses; this server cannot see or report that.',
    listener: cfg.onion ? 'unix_socket' : 'tcp',
    application_log: {
      fields: [...LOG_ALLOWLIST].sort(),
      time_precision: 'minute',
      client_address: logs(/^ip$|addr/),
      user_agent: logs(/agent/),
      referrer: logs(/refer/),
      retention: null, // decided by whatever collects this process's output
    },
    client_address_use: {
      purpose: 'rate limiting, held in memory only',
      source: cfg.bucketHeader ? 'proxy_header' : cfg.onion ? 'none' : 'peer_address_prefix',
    },
    management_audit: 'management actions are stored with the signing key id',
    metrics_listener: cfg.metrics !== undefined,
  };
}
