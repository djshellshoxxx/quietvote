// Check my receipt against an exported election. Usage: node check-receipt.ts <export.json|archive.qvb> <receipts.json>
// receipts.json: [{"receipt": {...}, "voter": "<your public key hex>"}]. Exit: 0 PASS, 1 FAIL, 2 usage, 3 INCOMPLETE, 4 unreadable.
import { readFileSync } from 'node:fs';
import { EXIT, verifyBundle } from '@quietvote/verifier';

const [file, receiptFile] = process.argv.slice(2);
if (file === undefined || receiptFile === undefined) process.exit(EXIT.usage);
let bytes: Uint8Array;
let receipts;
try {
  bytes = readFileSync(file);
  receipts = JSON.parse(readFileSync(receiptFile, 'utf8'));
} catch {
  console.error('cannot read the export or the receipts');
  process.exit(EXIT.input);
}
if (!Array.isArray(receipts) || receipts.length === 0) {
  console.error('cannot read receipts: expected a non-empty JSON array');
  process.exit(EXIT.input);
}
const report = await verifyBundle(bytes, { receipts });
const receipt = report.chk['chk.receipts.sample'] ?? 'not_run';
console.log('EXPERIMENTAL AND UNAUDITED: not for real or binding elections');
console.log(`receipt check: ${receipt}; election verdict: ${report.verdict}`);
console.log('A passing receipt shows inclusion in this export only, not the final count or freshness.');
if (receipt === 'fail' || report.verdict === 'FAIL') process.exitCode = EXIT.fail;
else process.exitCode = receipt === 'pass' && report.verdict === 'PASS' ? EXIT.ok : EXIT.incomplete;
