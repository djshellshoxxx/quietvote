"""S1-01 parity: a spoil that re-uses the placeholder (`ph`) ciphertexts of an admitted cast is E_SPOILED_CODE_CAST (CP-01/TR-01).

The TS verifier and server already compare `sel` and `ph` alphas. The Python verifier compared `sel` only, so a spoil reusing
only placeholder ciphertexts passed `chk.benaloh.spoiled`.

Test-only technique: the real tiny-yesno-3v bundle and the real `verify_bundle` flow are used, but `ballot.verify_envelope` is
stubbed for ONE synthetic spoil. A valid spoil with a fresh limit proof cannot be built in Python without a prover, and no vector
is added here (vector set is candidate/unsigned; adding one is a release decision). The stub covers only the spoil's proofs and
signature; the overlap predicate under test is the real one.
"""
import copy
import hashlib
import json
import unittest
from pathlib import Path
from unittest import mock

from qv_verifier import ballot, qvjson
from qv_verifier.election import verify_bundle

ROOT = Path(__file__).resolve().parents[2]
BUNDLE = ROOT / "test-vectors/v1/elections/tiny-yesno-3v/bundle.json"
REAL_VERIFY_ENVELOPE = ballot.verify_envelope
FAKE_SUPERSEDES = "22" * 32


def _fresh_alpha(i: int) -> str:
    return hashlib.sha256(b"s1-01-fresh-%d" % i).hexdigest()


def _bundle_with_spoil(*, reuse: str) -> dict:
    """Real bundle plus one synthetic spoil by the first cast's voter, inserted before the election-close marker.

    reuse = "ph": spoil keeps the cast's placeholder ciphertexts and gets fresh selection ciphertexts.
    reuse = "sel": spoil keeps the cast's selection ciphertexts (control: already detected before the fix).
    """
    bundle = json.loads(BUNDLE.read_text())
    log = bundle["log"]
    cast = next(e["entry"] for e in log if e["entry"].get("intent") == "cast")
    body = copy.deepcopy(cast["body"])
    body["supersedes"] = FAKE_SUPERSEDES
    n = 0
    for c in body["contests"]:
        for s in c["sel"]:
            if reuse == "sel":
                continue
            s["a"] = _fresh_alpha(n)
            n += 1
        if reuse == "sel":
            for s in c.get("ph", []):
                s["a"] = _fresh_alpha(n)
                n += 1
    spoil = {"intent": "spoil", "body": body, "reveal_digest": "00" * 32, "sig": "00" * 64}
    close = next(i for i, e in enumerate(log) if e["entry"].get("body", {}).get("name") == "election-close")
    close_seq = log[close]["seq"]
    for e in log[close:]:
        e["seq"] += 1
    log.insert(close, {"seq": close_seq, "entry": spoil})
    return bundle


def _stub_verify(manifest, K, ctx, roll, env):
    """Signature: verify_envelope(manifest, K, ctx, roll, env). Only the synthetic spoil is stubbed."""
    if isinstance(env, dict) and env.get("intent") == "spoil" and env.get("body", {}).get("supersedes") == FAKE_SUPERSEDES:
        return hashlib.sha256(qvjson.jcs(env["body"])).digest()
    return REAL_VERIFY_ENVELOPE(manifest, K, ctx, roll, env)


class SpoilReusesCastAlphas(unittest.TestCase):
    def _verify(self, bundle: dict) -> dict:
        with mock.patch.object(ballot, "verify_envelope", side_effect=_stub_verify):
            return verify_bundle(bundle)

    def test_control_spoil_reusing_cast_selection_is_flagged(self):
        result = self._verify(_bundle_with_spoil(reuse="sel"))
        self.assertEqual(result["checks"]["chk.benaloh.spoiled"], "fail")
        self.assertIn("E_SPOILED_CODE_CAST", result["codes"])

    def test_spoil_reusing_only_cast_placeholders_is_flagged(self):
        result = self._verify(_bundle_with_spoil(reuse="ph"))
        self.assertEqual(result["checks"]["chk.benaloh.spoiled"], "fail", result["codes"])
        self.assertIn("E_SPOILED_CODE_CAST", result["codes"])


if __name__ == "__main__":
    unittest.main()
