// The onion-only profile (QV-26-REQ-010): the public listener is one Unix socket that a local tor or proxy user connects to.
// Nothing here manages Tor. Settings that would open or describe a clearnet path are refused rather than ignored.
import { isAbsolute } from 'node:path';

export interface OnionOptions {
  /** Absolute path of the Unix socket. */
  socketPath: string;
  /** '0600': only this user may connect. '0660': also members of `socketGid`. World access cannot be configured. */
  socketMode: '0600' | '0660';
  /** Numeric group of the tor or proxy user; required with '0660' and refused with '0600'. */
  socketGid?: number;
}

/** Version 3 onion address over plain HTTP (the onion layer authenticates and encrypts). */
const ONION_ORIGIN = /^http:\/\/[a-z2-7]{56}\.onion$/;

interface Related {
  publicUrl?: string; host?: string; port?: number; bucketHeader?: string; allowedOrigins?: string[]; metrics?: { port?: number };
}

export function resolveOnion(o: OnionOptions | undefined, related: Related, platform: NodeJS.Platform): OnionOptions | undefined {
  if (o === undefined) return undefined;
  const bad = (what: string): never => { throw new Error(`config onion: ${what}`); };
  if (platform === 'win32') bad('the profile is not supported on Windows');
  if (Object.keys(o).some((k) => !['socketPath', 'socketMode', 'socketGid'].includes(k))) bad('unknown field');
  const { socketPath, socketMode, socketGid } = o;
  if (typeof socketPath !== 'string' || !isAbsolute(socketPath) || socketPath.includes('\0')) bad('socketPath must be absolute');
  if (socketMode !== '0600' && socketMode !== '0660') bad("socketMode must be '0600' or '0660'");
  if (socketMode === '0660' ? !Number.isInteger(socketGid) || socketGid! < 0 : socketGid !== undefined) bad("socketGid is required with '0660' and refused otherwise");
  for (const key of ['host', 'port', 'bucketHeader'] as const) if (related[key] !== undefined) bad(`${key} must not be set`);
  if (related.metrics?.port !== undefined) bad('metrics must use socketPath, not a TCP port');
  if (!ONION_ORIGIN.test(related.publicUrl ?? '')) bad('publicUrl must be http://<56 characters>.onion');
  if ((related.allowedOrigins ?? []).some((origin) => !ONION_ORIGIN.test(origin))) bad('allowedOrigins may only list onion origins');
  return { socketPath, socketMode, ...(socketGid === undefined ? {} : { socketGid }) };
}
