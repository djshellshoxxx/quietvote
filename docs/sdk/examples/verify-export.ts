// Verify an exported election offline. Usage: node verify-export.ts [--manifest-hash <64-hex>] <export.json|archive.qvb>
// Exit: 0 PASS, 1 FAIL, 2 usage, 3 INCOMPLETE, 4 unreadable.
import { readFileSync } from 'node:fs';
import { EXIT, printable, verifyBundle } from '@quietvote/verifier';

const args = process.argv.slice(2);
let file: string | undefined;
let pin: string | undefined;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--manifest-hash' && pin === undefined && i + 1 < args.length) pin = args[++i];
  else if (!args[i]!.startsWith('-') && file === undefined) file = args[i];
  else process.exit(EXIT.usage);
}
if (file === undefined || (pin !== undefined && !/^[0-9a-f]{64}$/.test(pin))) process.exit(EXIT.usage);
let bytes: Uint8Array;
try {
  bytes = readFileSync(file);
} catch {
  console.error('cannot read the export');
  process.exit(EXIT.input);
}
const report = await verifyBundle(bytes, pin === undefined ? {} : { pinnedManifestHash: pin });
console.log('EXPERIMENTAL AND UNAUDITED: not for real or binding elections');
console.log(`verdict: ${report.verdict}`);
for (const f of report.findings) console.log(printable(`finding: ${f.code}`));
console.log(pin === undefined ? 'The election identity was not pinned: compare it with a source you trust.' : `manifest hash pinned: ${pin}`);
process.exitCode = report.verdict === 'PASS' ? EXIT.ok : report.verdict === 'FAIL' ? EXIT.fail : EXIT.incomplete;
