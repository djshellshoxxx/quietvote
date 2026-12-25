#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
import { backupMain } from '../src/offline-backup.ts';
// QV-07-REQ-065: as for qv-server, every file this tool creates is readable by its own user only.
process.umask(0o077);
process.exitCode = await backupMain(process.argv.slice(2), (s) => { process.stdout.write(s); }, (s) => { process.stderr.write(s); });
