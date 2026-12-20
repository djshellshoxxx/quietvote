"""Malformed QVB text must be an input refusal, using real signed fixtures."""
import json
from pathlib import Path
import tempfile
import unittest

from qv_verifier import archive
from qv_verifier.errors import QVError
from .test_archive import VEC, checksummed, encode, pack, source_files


class ArchiveEncodingTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name, 'snapshot.qvb')

    def load(self, members):
        self.path.write_bytes(pack(checksummed(members)))
        return archive.load_archive(self.path)

    def assert_archive_error(self, members):
        with self.assertRaises(QVError) as rejected:
            self.load(members)
        self.assertEqual(rejected.exception.code, 'E_ARCHIVE')

    def test_valid_checksummed_archive_retains_the_complete_election(self):
        result = self.load(source_files())
        expected = json.loads((VEC / 'bundle.json').read_bytes())
        for field in ('manifest', 'manifest_hash', 'roll', 'log'):
            self.assertEqual(result[field], expected[field], field)
        board = json.loads((VEC / 'board.json').read_bytes())
        self.assertEqual(result['board']['entries'], board['entries'])

    def test_non_ascii_member_name_with_valid_ustar_checksum_is_refused(self):
        raw = bytearray(pack(checksummed(source_files())))
        raw[0] = 0xff
        raw[148:156] = b' ' * 8
        raw[148:156] = f'{sum(raw[:512]):06o}\0 '.encode('ascii')
        self.path.write_bytes(raw)
        with self.assertRaises(QVError) as rejected:
            archive.load_archive(self.path)
        self.assertEqual(rejected.exception.code, 'E_ARCHIVE')

    def test_malformed_manifest_log_key_shapes_are_refused(self):
        # These remain valid QV-JSON; null is already refused by that parser.
        for manifest in ([], 'not a manifest', {'body': []}, {'body': {'bb': {}}}):
            with self.subTest(manifest=manifest):
                members = source_files()
                election = json.loads(members['election.json'])
                election['manifest'] = manifest
                members['election.json'] = encode(election)
                self.assert_archive_error(members)

    def test_invalid_utf8_checkpoint_with_valid_member_checksum_is_refused(self):
        members = source_files()
        name = next(name for name in members if name.startswith('log/checkpoints/'))
        members[name] += b'\xff'
        self.assert_archive_error(members)

    def test_valid_utf8_checkpoints_preserve_all_original_signed_notes(self):
        members = source_files()
        notes = [value.decode('utf-8') for name, value in members.items()
                 if name.startswith('log/checkpoints/')]
        self.assertTrue(notes)
        result = self.load(members)
        self.assertEqual(result['board']['checkpoints'],
                         sorted(notes, key=lambda note: int(note.split('\n')[1])))
        self.assertEqual(result['board']['checkpoints'],
                         json.loads((VEC / 'board.json').read_bytes())['checkpoints'])
