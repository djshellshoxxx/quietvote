// SPDX-License-Identifier: AGPL-3.0-or-later
// Preloaded by deploy/Dockerfile: SQLite and backup files are created 0600 (QV-07-REQ-065). The systemd unit
// does the same with UMask=0077. Worker threads inherit the process mask and may not set it.
import { isMainThread } from 'node:worker_threads';

if (isMainThread) process.umask(0o077);
