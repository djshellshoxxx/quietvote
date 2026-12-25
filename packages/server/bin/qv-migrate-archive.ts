#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
import { archiveMigrationMain } from '../src/archive-migration.ts';
// QV-07-REQ-065: as for qv-server, every file this tool creates is readable by its own user only.
process.umask(0o077);
process.exitCode = archiveMigrationMain(process.argv.slice(2), (text) => { process.stdout.write(text); }, (text) => { process.stderr.write(text); });
