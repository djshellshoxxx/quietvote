// Offline receipt checking; trust anchors must come from the caller, never the receipt.
import { judgeReceipt, promiseFromJson } from '@quietvote/board';
import { bytesToHex, hexToBytes, parseQvJson } from '@quietvote/crypto';
import { InputError, UsageError, needFlag, needPositional, parseArgs } from './args.ts';
import { isHex, printJson, readFile } from './common.ts';
import { EXIT, type Io } from './io.ts';

export async function cmdVerifyReceipt(argv: string[], io: Io): Promise<number> {
  const p = parseArgs(argv, { 'log-key': 'value', origin: 'value', 'leaf-hash': 'value', json: 'bool' });
  const [file] = needPositional(p, 1, 'verify-receipt <receipt.json>');
  const key = needFlag(p, 'log-key'), leaf = needFlag(p, 'leaf-hash'), origin = needFlag(p, 'origin');
  if (!isHex(key, 32) || !isHex(leaf, 32)) throw new UsageError('--log-key and --leaf-hash must be 64 lower-case hex digits');
  let value: unknown;
  try { value = parseQvJson(readFile(file!)); }
  catch { throw new InputError('receipt is not readable strict QV-JSON'); }
  if (!promiseFromJson(value).ok) throw new InputError('malformed receipt');
  // The promise is judged alone: the inclusion proof is unsigned, so a bad one must not make a signed promise look void.
  const judged = judgeReceipt(value, hexToBytes(key));
  const promised = judged.ok && judged.value.receipt.origin === origin && bytesToHex(judged.value.receipt.leafHash) === leaf;
  const promise = promised ? 'VERIFIED' : 'FAILED';
  const inclusion = !promised ? 'FAILED' : judged.value.inclusion === 'ABSENT' ? 'INCOMPLETE' : judged.value.inclusion;
  const deadline = !promised ? 'FAILED' : judged.value.deadline ? 'VERIFIED' : 'FAILED';
  const failed = [promise, inclusion, deadline].includes('FAILED');
  if (p.has('json')) printJson(io, { promise, inclusion, deadline, origin, leaf_hash: leaf,
    scope: 'receipt only; no witness quorum, freshness, election tally or ballot-counting verdict' });
  else {
    io.out(`RECEIPT PROMISE: ${promise}\nRECEIPT INCLUSION: ${inclusion}\n`);
    if (promised && deadline === 'FAILED') io.out('The signed deadline is not the one the protocol sets.\n');
    if (promised && failed) io.out('The log key signed this promise, so it stays evidence: keep the file.\n');
    io.out('Receipt only; witness quorum, freshness and ballot counting are not checked.\n');
  }
  return failed ? EXIT.fail : inclusion === 'INCOMPLETE' ? EXIT.incomplete : EXIT.ok;
}
