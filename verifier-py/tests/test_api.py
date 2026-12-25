"""Programmatic entry: verify a file, and state what this verifier cannot do."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from qv_verifier import api
from qv_verifier.election import verify_bundle
from qv_verifier.errors import QVError
from qv_verifier.ops import OPS, run_op

ROOT = Path(__file__).resolve().parents[2]
VEC = ROOT / 'test-vectors/v1/elections/log-layer-4v'
CLI = ROOT / 'verifier-py/qv_verifier'


def read(name):
    return json.loads((VEC / name).read_text(encoding='utf-8'))


class ApiTests(unittest.TestCase):
    def test_verify_path_matches_the_library_verifier(self):
        report = api.verify_path(VEC / 'bundle.json', board=VEC / 'board.json')
        self.assertEqual(report, verify_bundle(read('bundle.json'), log={'board': read('board.json')}))
        self.assertEqual(report['verdict'], 'PASS')

    def test_no_log_evidence_never_passes_unless_explicitly_scoped(self):
        self.assertEqual(api.verify_path(VEC / 'bundle.json')['verdict'], 'INCOMPLETE')
        self.assertEqual(api.verify_path(VEC / 'bundle.json', allow_no_log=True)['verdict'], 'PASS')

    def test_refuses_conflicting_or_orphaned_evidence(self):
        with self.assertRaises(api.UsageError):
            api.verify_path(VEC / 'bundle.json', receipts=VEC / 'board.json')
        with self.assertRaises(api.UsageError):
            api.verify_path('election.qvb', board=VEC / 'board.json')
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, 'list.json')
            path.write_text('[]', encoding='utf-8')
            with self.assertRaises(QVError) as caught:
                api.verify_path(path)
            self.assertEqual(caught.exception.code, 'E_SCHEMA')

    def test_capabilities_come_from_the_operation_table(self):
        listed = api.capabilities()
        self.assertEqual(listed['operations'], sorted([*OPS, 'log.verify_election', 'verify.election', 'verify.mutation']))
        unsupported = {row['feature']: row['refusal'] for row in listed['unsupported']}
        self.assertEqual(unsupported['manifest.spoil_trustee_decrypt=true'], 'E_UNSUPPORTED')
        self.assertIn('experimental', listed['status'])

    def test_the_listed_trustee_spoil_refusal_is_real(self):
        vectors = json.loads((ROOT / 'test-vectors/v1/protocol/manifest/manifest.json')
                             .read_text(encoding='utf-8'))['vectors']
        source = next(v for v in vectors if v['expect']['ok'])['input']
        source['manifest']['spoil_trustee_decrypt'] = True
        result = run_op('manifest.validate_hash', source)
        self.assertEqual((result['ok'], result['error']), (False, 'E_UNSUPPORTED'))

    def test_cli_lists_capabilities(self):
        result = subprocess.run([sys.executable, '-I', '-B', str(CLI), 'capabilities'],
                                capture_output=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), api.capabilities())


if __name__ == '__main__':
    unittest.main()
