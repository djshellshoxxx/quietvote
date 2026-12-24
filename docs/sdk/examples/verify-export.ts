// Verify an exported election offline. Usage: node verify-export.ts <export.json|archive.qvb>
// Exit: 0 PASS, 1 FAIL, 2 usage, 3 INCOMPLETE, 4 unreadable.
import { readFileSync } from 'node:fs';
import { EXIT, printable, verifyBundle } from '@quietvote/verifier';

const [file] = process.argv.slice(2);
if (file === undefined) process.exit(EXIT.usage);
let bytes: Uint8Array;
try {
  bytes = readFileSync(file);
} catch {
  console.error('cannot read the export');
  process.exit(EXIT.input);
}
const report = await verifyBundle(bytes);
console.log('EXPERIMENTAL AND UNAUDITED: not for real or binding elections');
console.log(`verdict: ${report.verdict}`);
for (const f of report.findings) console.log(printable(`finding: ${f.code}`));
console.log('The election identity was not pinned: compare it with a source you trust.');
process.exitCode = report.verdict === 'PASS' ? EXIT.ok : report.verdict === 'FAIL' ? EXIT.fail : EXIT.incomplete;
