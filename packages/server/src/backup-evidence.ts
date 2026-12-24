// The completed backups this instance can show evidence of. `doctor` and the backup-age metric both read it from here.
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface BackupEvidence {
  /** `created_at` of the newest all-scope manifest, epoch milliseconds. */
  at: number;
  /** Every listed file is a regular file of the recorded size. Checksums and restorability are not checked. */
  complete: boolean;
}

export function latestBackup(dataDir: string): BackupEvidence | undefined {
  const root = join(dataDir, 'backups');
  let latest: { at: number; dir: string; files: { name: string; bytes: number }[] } | undefined;
  for (const name of existsSync(root) ? readdirSync(root) : []) {
    try {
      const path = join(root, name, 'manifest.json');
      if (statSync(path).size > 1_048_576) continue;
      const m = JSON.parse(readFileSync(path, 'utf8')) as { format?: unknown; scope?: unknown; created_at?: unknown; files?: unknown };
      const at = typeof m.created_at === 'string' ? Date.parse(m.created_at) : NaN;
      if (m.format !== 'qv-backup/v1' || m.scope !== 'all' || !Number.isFinite(at) || !Array.isArray(m.files)) continue;
      if (latest === undefined || at > latest.at) latest = { at, dir: join(root, name), files: m.files as { name: string; bytes: number }[] };
    } catch { /* not a completed backup */ }
  }
  if (latest === undefined) return undefined;
  const { at, dir, files } = latest;
  const complete = files.length > 0 && files.every((f) => {
    if (typeof f?.name !== 'string' || !/^(control\.sqlite|elections-[0-9a-f]{32}\.sqlite)$/.test(f.name)) return false;
    try { const st = lstatSync(join(dir, f.name)); return st.isFile() && st.size === f.bytes; } catch { return false; }
  });
  return { at, complete };
}
