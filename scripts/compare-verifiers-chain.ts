// Voter-side receipt chain (QV-05 §4.3, QV-18 §7): both implementations judge the same evidence.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { MerkleTree, cosignLine } from '@quietvote/board';
import { verifyReceiptChain, type ReceiptChainInput } from '@quietvote/protocol';
import { kp } from '../packages/protocol/test/helpers/sim.ts';

export type ChainRow = {
  id: string; group: 'receipt-chain'; scope: 'receipt-chain'; ts_verdict: string; python_verdict: string;
  compared: string[]; skipped: string[]; differences: string[];
};

type Fixture = {
  bundle: { manifest: { body: ReceiptChainInput['manifest'] } };
  board: { entries: { header_b64u: string }[]; checkpoints: string[] };
  vectors: { id: string; input: { receipts?: { receipt: { seq: number; inclusion: { tree_size: number; path: string[] } }; voter: string }[] } }[];
};

export function compareReceiptChains(root: string): ChainRow[] {
  const read = <T>(name: string): T => JSON.parse(readFileSync(`${root}/test-vectors/v1/elections/log-layer-4v/${name}`, 'utf8')) as T;
  const manifest = read<Fixture['bundle']>('bundle.json').manifest.body;
  const board = read<Fixture['board']>('board.json');
  const claim = read<{ vectors: Fixture['vectors'] }>('vectors.json').vectors
    .find((v) => v.id === 'receipt-inclusion-older-head')!.input.receipts![0]!;
  const headers = board.entries.map((e) => Buffer.from(e.header_b64u, 'base64url'));
  const tree = new MerkleTree();
  for (const h of headers) tree.appendLeaf(h);
  const head = (size: number): string => board.checkpoints.find((n) => n.split('\n')[1] === String(size))!;
  const latest = head(headers.length);
  const consistency = tree.consistencyProof(claim.receipt.inclusion.tree_size).map((p) => Buffer.from(p).toString('base64'));
  const seq = claim.receipt.seq;

  type Input = { manifest: unknown; receipt: unknown; latest: string; consistency: unknown; header: string | null; voter: string | null };
  const honest: Input = { manifest, receipt: claim.receipt, latest, consistency, header: headers[seq]!.toString('hex'), voter: claim.voter };
  const { inclusion, ...bare } = claim.receipt;
  /** The later head cosigned again: `day` moves a witness's time by whole days (the receipt head was cosigned hours before). */
  const cosigned = (day: Record<string, number>): string => {
    const text = latest.slice(0, latest.indexOf('\n\n') + 1);
    const lines = latest.split('\n').slice(4, -1);
    const ts = Number(Buffer.from(lines[1]!.split(' ')[2]!, 'base64').readBigUInt64BE(4));
    return `${text}\n${lines[0]}\n${Object.entries(day).map(([n, d]) => { const w = kp('vec-log-layer', n); return cosignLine(n, w.secretKey, w.publicKey, text, ts + d * 86_400); }).join('')}`;
  };
  const cases: [id: string, expected: string, change: Partial<Input>][] = [
    ['honest', 'OK', {}],
    ['quorum-zero', 'OK', { manifest: { ...manifest, bb: { ...manifest.bb, witness_quorum: 0 } } }],
    ['unbound-without-header', 'OK', { header: null, voter: null }],
    ['no-inclusion', 'E_LOG_RECEIPT', { receipt: bare }],
    ['inclusion-path-truncated', 'E_LOG_RECEIPT', { receipt: { ...bare, inclusion: { ...inclusion, path: inclusion.path.slice(1) } } }],
    ['other-entry', 'E_LOG_RECEIPT_CLASH', { header: headers[seq - 1]!.toString('hex') }],
    ['other-voter', 'E_LOG_RECEIPT_CLASH', { voter: '00'.repeat(32) }],
    ['voter-without-header', 'E_LOG_RECEIPT_CLASH', { header: null }],
    ['rollback', 'E_LOG_ROLLBACK', { latest: head(16) }],
    ['consistency-missing', 'E_LOG_FORK', { consistency: [] }],
    ['latest-head-edited', 'E_LOG_CHECKPOINT', { latest: latest.replace(`\n${headers.length}\n`, `\n${headers.length + 1}\n`) }],
    ['latest-head-unwitnessed', 'E_LOG_WITNESS', { latest: `${latest.split('\n').slice(0, 5).join('\n')}\n` }],
    ['witness-times-decrease', 'E_LOG_WITNESS', { latest: cosigned({ w1: -30, w2: -30 }) }],
    ['witness-times-decrease-quorum-lost', 'E_LOG_WITNESS', { latest: cosigned({ w1: -30, w2: 0 }) }],
    ['witness-times-decrease-quorum-left', 'OK', { latest: cosigned({ w1: -30, w2: 0, w3: 0 }) }],
    ['log-id-unbound', 'E_LOG_BINDING', { manifest: { ...manifest, bb: { ...manifest.bb, log_id: '00'.repeat(32) } } }],
  ];
  const inputs = cases.map(([, , change]) => ({ ...honest, ...change }));

  const py = spawnSync(process.env.QV_PYTHON ?? 'python3', ['-I', '-B', '-c', String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
from qv_verifier.errors import QVError
from qv_verifier.receiptchain import verify_receipt_chain
rows = []
for i in json.load(sys.stdin):
    try:
        value = verify_receipt_chain(i["manifest"], i["receipt"], i["latest"], i["consistency"],
            header=None if i["header"] is None else bytes.fromhex(i["header"]), voter=i["voter"])
        rows.append({"outcome": "OK", "value": value})
    except QVError as exc:
        rows.append({"outcome": exc.code})
    except Exception as exc:
        rows.append({"outcome": "THROW " + repr(exc)})
json.dump(rows, sys.stdout)
`, `${root}/verifier-py`], { input: JSON.stringify(inputs), encoding: 'utf8', timeout: 600_000 });
  if (py.error || py.status !== 0) throw new Error(`Python receipt-chain process failed: ${py.error?.message ?? py.stderr}`);
  const python = JSON.parse(py.stdout) as { outcome: string; value?: unknown }[];

  return cases.map(([id, expected], n) => {
    const { header, voter, ...rest } = inputs[n]!;
    const ts = verifyReceiptChain({
      ...rest, ...(header !== null && { header: Buffer.from(header, 'hex') }), ...(voter !== null && { voter }),
    } as ReceiptChainInput);
    const outcome = ts.ok ? 'OK' : ts.error;
    const p = python[n];
    const differences: string[] = [];
    if (outcome !== expected) differences.push(`TS: outcome ${outcome} differs from the expectation ${expected}`);
    if (p?.outcome !== expected) differences.push(`Python: outcome ${p?.outcome} differs from the expectation ${expected}`);
    if (ts.ok && !isDeepStrictEqual(ts.value, p?.value)) differences.push(`value: TS=${JSON.stringify(ts.value)} Python=${JSON.stringify(p?.value)}`);
    return {
      id: `receipt-chain/${id}`, group: 'receipt-chain', scope: 'receipt-chain', ts_verdict: outcome,
      python_verdict: p?.outcome ?? 'THROW', compared: ts.ok ? ['outcome', 'value'] : ['outcome'], skipped: [], differences,
    };
  });
}
