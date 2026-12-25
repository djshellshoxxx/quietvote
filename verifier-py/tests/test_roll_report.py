# @verifies QV-07-REQ-033
import json
import unittest
from pathlib import Path

from qv_verifier.election import verify_bundle

BUNDLE = Path(__file__).resolve().parents[2] / "test-vectors/v1/elections/tiny-yesno-3v/bundle.json"


class RollReport(unittest.TestCase):
    def test_roll_size_superseded_and_overclaim(self):
        bundle = json.loads(BUNDLE.read_text())
        honest = verify_bundle(bundle, allow_no_log=True)
        self.assertEqual(honest["roll"], {"size": len(bundle["roll"]), "superseded": 0, "exceeded": False})
        for item in bundle["log"]:
            body = item["entry"].get("body")
            if isinstance(body, dict) and body.get("type") == "tally":
                body["n_counted"] = len(bundle["roll"]) + 1
        inflated = verify_bundle(bundle, allow_no_log=True)
        self.assertEqual(inflated["verdict"], "FAIL")
        self.assertTrue(inflated["roll"]["exceeded"])
        self.assertTrue(any("but the roll has" in f["detail"] for f in inflated["findings"]))


if __name__ == "__main__":
    unittest.main()
