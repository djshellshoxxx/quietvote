// Test-only driver (B2A-SCHEMAS cross-check). Copied next to PR #71 packages/protocol/src/*.ts
// by protocol/tools/validate_schemas.py --crosscheck; run with node --experimental-strip-types.
import { readFileSync } from 'node:fs';
import { validateManifest } from './manifest.ts';

interface Item { id: string; body: unknown; roll_size: number }
const items = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as Item[];
const out = items.map((it) => {
  try {
    const r = validateManifest(it.body, it.roll_size);
    return r.ok ? { id: it.id, ok: true } : { id: it.id, ok: false, error: r.error, detail: r.detail ?? null };
  } catch (e) {
    return { id: it.id, ok: false, error: 'THROW', detail: String(e) };
  }
});
process.stdout.write(JSON.stringify(out));
