// SPDX-License-Identifier: AGPL-3.0-or-later
import { trusteeMain } from '../../src/index.ts';
import { mkDeps, PASS } from './harness.ts';

// Exercise the CLI command in a fresh process while supplying the fixture's
// test-only KDF policy and passphrase through the existing dependency hooks.
process.exitCode = await trusteeMain(process.argv.slice(2), {
  out: text => process.stdout.write(`${text}\n`),
  err: text => process.stderr.write(`${text}\n`),
  promptSecret: async () => PASS,
}, mkDeps('audit-tr03-child'), {});
