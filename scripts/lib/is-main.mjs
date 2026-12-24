// SPDX-License-Identifier: AGPL-3.0-or-later
// "Was this module started directly?" for every script that is also imported by tests. A wrong answer makes a gate exit 0
// having checked nothing: Node gives import.meta.url the real path but leaves argv[1] as typed, so both are resolved here.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function isMain(moduleUrl) {
  if (!process.argv[1]) return false;
  let started;
  try {
    started = realpathSync.native(process.argv[1]);
  } catch (error) {
    // `node -e` and friends put a plain argument here; a path that names no file started nothing.
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'ENAMETOOLONG') return false;
    throw error;
  }
  return started === realpathSync.native(fileURLToPath(moduleUrl));
}
