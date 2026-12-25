"""Only the exact text of the eight marker names is a marker (QV-16 closed schemas, QV-18 notes X-33)."""
import unittest

from qv_verifier.logcheck import _phases
from qv_verifier.recordfields import MARKER_TYPES, valid_body


def marker(name):
    return {'proto': 'qv1-r255-sha2', 'type': 'marker', 'name': name}


class MarkerNames(unittest.TestCase):
    def test_only_the_named_markers_are_well_formed(self):
        for name in MARKER_TYPES:
            self.assertTrue(valid_body(marker(name)), name)
        for name in ('x', '', 'DKG-OPEN', 'constructor', 5, True, None, {}, [], [{}], ['dkg-r1-open']):
            self.assertFalse(valid_body(marker(name)), repr(name))

    def test_a_name_that_is_not_text_does_not_stop_the_log_step(self):
        records = {0: {}, 1: {'body': marker({})}, 2: {'body': marker(['election-open'])}, 3: {'body': marker('election-open')}}
        self.assertEqual(_phases(records)['open'], 3)


if __name__ == '__main__':
    unittest.main()
