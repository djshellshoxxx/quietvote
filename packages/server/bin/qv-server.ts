#!/usr/bin/env node
import { writeSync } from 'node:fs';
import { isMainThread } from 'node:worker_threads';
import type { QuietVoteServer } from '../src/app.ts';
import { readLauncherConfig } from '../src/launcher-config.ts';

const USAGE = 'Usage: qv-server --config FILE [--check-config] [--force-migrate-open]\n       qv-server doctor --config FILE [--json]\n' +
  '       qv-server rebuild-projections --config FILE\n       qv-server audit-schema --data-dir DIR [--registry FILE] [--json]\n       qv-server witness serve --config FILE --key FILE --state-dir DIR\n       qv-server --help\n';
// QV-07-REQ-065: everything this process creates is owner-only (SQLite makes -wal and -shm with the mode of the database).
// Without this the modes come from the caller's umask. Workers inherit the mask and may not set it.
if (isMainThread) process.umask(0o077);
// QV-30-REQ-032: nothing is known about the state after an unhandled error, so end at once: no cleanup (the next start must
// see an unclean stop, and the data lock stays for the operator) and no error text, which can carry ids or secrets.
function fatal(code: 'UNCAUGHT_EXCEPTION' | 'UNHANDLED_REJECTION'): never {
  try { writeSync(2, `qv-server: fatal ${code}; stopping\n`); } catch { /* stderr is gone; still exit */ }
  process.exit(1);
}
process.on('uncaughtException', () => fatal('UNCAUGHT_EXCEPTION'));
process.on('unhandledRejection', () => fatal('UNHANDLED_REJECTION'));
const args = process.argv.slice(2);
// Offline operator commands: they never start a listener.
const command = args[0] === 'doctor' || args[0] === 'rebuild-projections' || args[0] === 'audit-schema' || args[0] === 'witness' ? args.shift() : undefined;
function parse(): { path: string; check: boolean; forceMigrateOpen: boolean } | undefined {
  if (args.length === 1 && args[0] === '--help') { process.stdout.write(USAGE); return undefined; }
  let path: string | undefined;
  let check = false;
  let forceMigrateOpen = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--config' && path === undefined && args[i + 1] && !args[i + 1]!.startsWith('-')) path = args[++i];
    else if (args[i] === '--check-config' && !check) check = true;
    else if (args[i] === '--force-migrate-open' && !forceMigrateOpen) forceMigrateOpen = true;
    else throw new Error('invalid arguments');
  }
  if (!path) throw new Error('--config is required');
  return { path, check, forceMigrateOpen };
}
let server: QuietVoteServer | undefined;
let launching = false;
let stopping: Promise<void> | undefined;
async function stop(): Promise<void> {
  stopping ??= (async () => {
    try { await server?.stop(); }
    finally { if (process.connected) process.disconnect(); }
  })();
  await stopping;
}
try {
  const write = (text: string): void => { process.stdout.write(text); };
  const warn = (text: string): void => { process.stderr.write(text); };
  if (command === 'doctor') process.exitCode = (await import('../src/doctor.ts')).doctorMain(args, write, warn);
  else if (command === 'rebuild-projections') process.exitCode = (await import('../src/rebuild.ts')).rebuildMain(args, write, warn);
  else if (command === 'audit-schema') process.exitCode = (await import('../src/audit-schema.ts')).auditSchemaMain(args, write, warn);
  else if (command === 'witness') process.exitCode = await (await import('../src/witness.ts')).witnessMain(args, write, warn);
  const parsed = command === undefined ? parse() : undefined;
  if (parsed) {
    const options = readLauncherConfig(parsed.path);
    options.forceMigrateOpen = parsed.forceMigrateOpen;
    if (parsed.check) process.stdout.write('configuration valid\n');
    else {
      launching = true;
      const { buildServer } = await import('../src/app.ts');
      server = buildServer(options);
      const starting = server.start();
      const shutdown = (): void => {
        void starting.catch(() => undefined).then(stop).catch(() => {
          process.stderr.write('qv-server: shutdown failed\n'); process.exitCode = 1;
        });
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
      // Only a parent that explicitly created this IPC channel can send control messages.
      // Unlike child.kill('SIGTERM'), IPC permits the same cleanup to run on Windows.
      if (typeof process.send === 'function') {
        process.on('message', (message: unknown) => { if (message === 'qv-server:shutdown') shutdown(); });
      }
      const address = await starting;
      process.stderr.write('Experimental — not for binding elections\n');
      process.stdout.write(JSON.stringify(address.socketPath === undefined ? { event: 'listening', host: address.host, port: address.port } : { event: 'listening', transport: 'unix' }) + '\n');
    }
  }
} catch (error) {
  if (launching) {
    try { await stop(); } catch { /* preserve the startup failure */ }
    // The one startup error with a fixed, content-free text: the operator has to know the runtime is too old.
    const runtime = error instanceof Error && error.message === 'SQLite >= 3.37 (STRICT tables) required' ? `: ${error.message}` : '';
    process.stderr.write(`qv-server: startup failed${runtime}\n`);
    process.exitCode = 1;
  } else {
    // Parser/configuration errors contain field names only, never configuration contents or secrets.
    const message = error instanceof Error && (error.message.startsWith('invalid configuration field:') ||
      error.message.startsWith('configuration ') || error.message === 'unknown configuration field') ? error.message : 'invalid arguments or unreadable configuration';
    process.stderr.write(`qv-server: ${message}\n${USAGE}`);
    process.exitCode = 2;
  }
}
