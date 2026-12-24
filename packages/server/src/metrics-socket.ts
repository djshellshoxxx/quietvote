// Unix listener sockets (POSIX only): owner-only from the moment they exist, and a socket left behind by a crash is removed
// only when it is provably stale: a socket, owned by this user, that refuses connections. Everything else is left alone.
import { chmodSync, chownSync, lstatSync, unlinkSync, type Stats } from 'node:fs';
import type { Server } from 'node:http';
import { connect } from 'node:net';
import { dirname } from 'node:path';

const look = (path: string): Stats | undefined => {
  try {
    return lstatSync(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
};

/** 'refused' proves no process is listening; 'absent' means it vanished. */
const probe = (path: string): Promise<'live' | 'refused' | 'absent'> =>
  new Promise((resolve, reject) => {
    const s = connect(path);
    s.once('connect', () => { s.destroy(); resolve('live'); });
    s.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'ECONNREFUSED') resolve('refused');
      else if (e.code === 'ENOENT') resolve('absent');
      else reject(e);
    });
  });

export async function removeStaleSocket(path: string, label = 'metrics socketPath'): Promise<void> {
  const st = look(path);
  if (st === undefined) return;
  if (!st.isSocket() || st.uid !== process.getuid!()) throw new Error(`${label} exists and is not a socket owned by this user; it was not removed`);
  const state = await probe(path);
  if (state === 'live') throw new Error(`${label} is in use; it was not removed`);
  const now = look(path);
  if (state === 'refused' && now?.ino === st.ino && now.dev === st.dev) unlinkSync(path);
}

/** Binds with mode 0600. The umask covers the instant between bind and chmod; bind happens inside the listen() call. */
export async function listenOwnerOnly(server: Server, path: string, label?: string): Promise<void> {
  await removeStaleSocket(path, label);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    const mask = process.umask(0o177);
    try {
      server.listen(path, () => resolve());
    } finally {
      process.umask(mask);
    }
  });
  chmodSync(path, 0o600);
}

/** For a socket that another local user (tor, a proxy) must reach: owner-only first, then the one named group. */
export async function listenForGroup(server: Server, path: string, gid: number | undefined): Promise<void> {
  if ((lstatSync(dirname(path)).mode & 0o002) !== 0) throw new Error('the socket directory is world-writable');
  await listenOwnerOnly(server, path, 'onion socketPath');
  if (gid === undefined) return;
  chownSync(path, process.getuid!(), gid);
  chmodSync(path, 0o660);
}
