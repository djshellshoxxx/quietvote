// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Io } from './io.ts';
import { runInstalledCommand, type InstalledCommand } from './installed-command.ts';

const SERVER: InstalledCommand = {
  binary: 'qv-server', packageName: '@quietvote/server',
  unavailable: 'qv: cannot start qv-server; install the server command on PATH to run a witness.\n',
};

/** QV-18-REQ-024: the witness listens for HTTP, which only the server package may do, so `qv` delegates to it. */
export async function cmdWitnessServe(argv: string[], io: Io): Promise<number> {
  return runInstalledCommand(SERVER, ['witness', 'serve', ...argv], io);
}
