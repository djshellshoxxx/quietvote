// Manifest schema layer only (no signature/hash): TS validateManifest(body, roll.length).
// Same call as packages/protocol/src/verify.ts (manifest validation before signature checks).
// Read-only use of an installed build; TS_BUILD must point at a tree with node_modules (npm ci done).
// Usage: TS_BUILD=<root> node protocol/differential/ts/validate.mts <bundle.json>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const build = process.env.TS_BUILD;
if (!build) throw new Error('TS_BUILD not set');
const { validateManifest } = await import(pathToFileURL(`${build}/packages/protocol/src/manifest.ts`).href);
const file = process.argv[2];
const b = JSON.parse(readFileSync(file, 'utf8'));
const r = validateManifest(b.manifest.body, b.roll.length);
console.log(JSON.stringify(r.ok ? { schema: 'accepted' } : { schema: 'rejected', error: r.error }));
