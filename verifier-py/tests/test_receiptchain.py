"""Voter-side receipt chain: QV-05 §4.3 and QV-18 §7, fail closed on every step."""
import base64
import copy
import json
from pathlib import Path
import unittest

from qv_verifier import merkle
from qv_verifier.errors import QVError
from qv_verifier.logwire import b64_decode
from qv_verifier.receiptchain import verify_receipt_chain

FIXTURE = Path(__file__).resolve().parents[2] / 'test-vectors/v1/elections/log-layer-4v'


def read(name):
    return json.loads((FIXTURE / name).read_text(encoding='utf-8'))


def b64(value):
    return base64.b64encode(value).decode()


def proof(old, leaves):
    """Independent test encoder of RFC 9162 §2.1.4.1 PROOF(m, D_n)."""
    def sub(m, part, complete):
        if m == len(part):
            return [] if complete else [merkle.mth_from_leaf_hashes(part)]
        k = 1
        while k * 2 < len(part):
            k *= 2
        if m <= k:
            return sub(m, part[:k], complete) + [merkle.mth_from_leaf_hashes(part[k:])]
        return sub(m - k, part[k:], False) + [merkle.mth_from_leaf_hashes(part[:k])]
    return [b64(p) for p in sub(old, leaves, True)]


class ReceiptChainTests(unittest.TestCase):
    def setUp(self):
        self.manifest = read('bundle.json')['manifest']['body']
        board = read('board.json')
        headers = [b64_decode(e['header_b64u'], url=True, max_bytes=2048) for e in board['entries']]
        leaves = [merkle.leaf_hash(h) for h in headers]
        vectors = {v['id']: v for v in read('vectors.json')['vectors']}
        claim = vectors['receipt-inclusion-older-head']['input']['receipts'][0]
        self.receipt, self.voter = claim['receipt'], claim['voter']
        self.header = headers[self.receipt['seq']]
        self.other_header = headers[self.receipt['seq'] - 1]
        self.heads = {int(n.split('\n')[1]): n for n in board['checkpoints']}
        self.first = self.receipt['inclusion']['tree_size']
        self.latest = self.heads[len(leaves)]
        self.consistency = proof(self.first, leaves)

    def run_chain(self, **changes):
        args = {'manifest': self.manifest, 'receipt': self.receipt, 'latest': self.latest,
                'consistency': self.consistency, 'header': self.header, 'voter': self.voter}
        args.update(changes)
        manifest, receipt = args.pop('manifest'), args.pop('receipt')
        latest, consistency = args.pop('latest'), args.pop('consistency')
        return verify_receipt_chain(manifest, receipt, latest, consistency, **args)

    def refused(self, code, **changes):
        with self.assertRaises(QVError) as caught:
            self.run_chain(**changes)
        self.assertEqual(caught.exception.code, code, caught.exception.detail)

    def test_honest_chain_is_witnessed(self):
        self.assertLess(self.first, 24)
        self.assertEqual(self.run_chain(), {'seq': self.receipt['seq'], 'size': 24, 'witnessed': True})

    def test_quorum_zero_is_reported_unwitnessed(self):
        manifest = copy.deepcopy(self.manifest)
        manifest['bb']['witness_quorum'] = 0
        self.assertIs(self.run_chain(manifest=manifest)['witnessed'], False)

    def test_later_head_needs_the_manifest_quorum(self):
        stripped = '\n'.join(self.latest.split('\n')[:5]) + '\n'
        self.refused('E_LOG_WITNESS', latest=stripped)
        manifest = copy.deepcopy(self.manifest)
        manifest['bb']['witness_quorum'] = 9
        self.refused('E_LOG_WITNESS', manifest=manifest)
        del manifest['bb']['witnesses']
        manifest['bb']['witness_quorum'] = 2
        self.refused('E_LOG_WITNESS', manifest=manifest)

    def test_receipt_evidence_is_required_and_authenticated(self):
        bare = {k: v for k, v in self.receipt.items() if k != 'inclusion'}
        self.refused('E_LOG_RECEIPT', receipt=bare)
        self.refused('E_LOG_RECEIPT', receipt={**self.receipt, 'seq': self.receipt['seq'] - 1})
        self.refused('E_LOG_RECEIPT', receipt={**self.receipt, 'checkpoint_deadline': self.receipt['checkpoint_deadline'] + 1})
        inclusion = self.receipt['inclusion']
        for bad in ({**inclusion, 'path': inclusion['path'][1:]}, {**inclusion, 'tree_size': 23},
                    {**inclusion, 'checkpoint_note': 'x'}, {**inclusion, 'extra': 1}, None):
            self.refused('E_LOG_RECEIPT', receipt={**self.receipt, 'inclusion': bad})
        for bad in (None, [], 'receipt'):
            self.refused('E_LOG_RECEIPT', receipt=bad)

    def test_own_entry_and_voter_are_bound(self):
        self.refused('E_LOG_RECEIPT_CLASH', header=self.other_header)
        self.refused('E_LOG_RECEIPT_CLASH', voter='00' * 32)
        self.refused('E_LOG_RECEIPT_CLASH', voter='not-hex')
        self.refused('E_LOG_RECEIPT_CLASH', header=None)
        self.assertTrue(self.run_chain(header=None, voter=None)['witnessed'])

    def test_later_head_must_extend_the_receipt_head(self):
        self.refused('E_LOG_ROLLBACK', latest=self.heads[16])
        self.refused('E_LOG_FORK', consistency=[])
        self.refused('E_LOG_FORK', consistency=['!'] * 2)
        self.refused('E_LOG_FORK', consistency=[b64(bytes(32))] * len(self.consistency))
        self.refused('E_LOG_FORK', consistency=None)
        self.refused('E_LOG_CHECKPOINT', latest=self.latest.replace('\n24\n', '\n25\n'))

    def test_manifest_must_bind_the_log(self):
        for field, value in (('log_id', '00' * 32), ('log_pk', '00' * 32)):
            manifest = copy.deepcopy(self.manifest)
            manifest['bb'][field] = value
            self.refused('E_LOG_BINDING' if field == 'log_id' else 'E_LOG_RECEIPT', manifest=manifest)
        self.refused('E_LOG_RECEIPT', manifest={})


if __name__ == '__main__':
    unittest.main()
