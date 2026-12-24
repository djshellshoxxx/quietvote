"""Parity and hardening regression tests for Python verifier core, API, archive, ops, rules, and CLI."""

from __future__ import annotations

import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from qv_verifier import api, archive, ballot, ed25519, manifest, ops, qvjson, rules
from qv_verifier.election import CHECKS, verify_bundle
from qv_verifier.errors import QVError
from qv_verifier.framed_hash import H256
from qv_verifier.ristretto import G
from tests.test_archive import checksummed, pack, source_files
from tests.test_parity_guards import _build_signed_window_bundle
from tests.test_protocol import DKGFixture, MH, make_manifest

ROOT = Path(__file__).resolve().parents[2]
TREE = ROOT / "test-vectors" / "v1"
TINY = TREE / "elections" / "tiny-yesno-3v" / "bundle.json"
LOG_VEC = TREE / "elections" / "log-layer-4v"
POC_DIR = ROOT / "docs" / "audit" / "2026-10-28" / "poc" / "B1" / "audit-b1-poc" / "out"
CLI = ROOT / "verifier-py" / "qv_verifier"


def _tiny_bundle() -> dict:
    return json.loads(TINY.read_text(encoding="utf-8"))


def _run_cli(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-I", "-B", str(CLI), *args],
        capture_output=True,
        text=True,
        timeout=60,
    )


class TestElectionHardening(unittest.TestCase):
    def test_e_log_order_stops_fail_closed_and_skips_downstream(self):
        for label, mutate in (
            ("duplicate_seq", lambda log: log[-1].__setitem__("seq", log[-2]["seq"])),
            ("decreasing_seq", lambda log: log[-1].__setitem__("seq", 0)),
            ("negative_seq", lambda log: log.insert(0, {"seq": -1, "entry": {}})),
            ("bool_seq", lambda log: log.__setitem__(0, {"seq": True, "entry": {}})),
            ("missing_seq", lambda log: log.__setitem__(0, {"entry": {}})),
            ("non_dict_row", lambda log: log.__setitem__(0, "corrupt")),
        ):
            with self.subTest(case=label):
                bundle = _tiny_bundle()
                mutate(bundle["log"])
                report = verify_bundle(bundle, allow_no_log=True)
                self.assertEqual(report["verdict"], "FAIL")
                self.assertIn("E_LOG_ORDER", report["codes"])
                self.assertEqual(report["checks"]["chk.board.append_only"], "fail")
                self.assertEqual(report["checks"]["chk.board.witness"], "not_run")
                for chk in (
                    "chk.keys.trustees",
                    "chk.ballots.valid",
                    "chk.ballots.latest",
                    "chk.tally.aggregate",
                    "chk.tally.decrypt",
                    "chk.result.rules",
                    "chk.benaloh.spoiled",
                    "chk.encoding.canonical",
                    "chk.time.window",
                ):
                    self.assertEqual(report["checks"][chk], "not_run", chk)
                self.assertEqual(report["counts"], {"cast": 0, "spoiled": 0, "counted": 0})
                self.assertNotIn("results", report)

    def test_missing_entry_key_in_log_does_not_raise_keyerror(self):
        bundle = _tiny_bundle()
        bundle["log"].append({"seq": bundle["log"][-1]["seq"] + 1})
        report = verify_bundle(bundle, allow_no_log=True)
        self.assertEqual(report["verdict"], "PASS")
        self.assertEqual(report["checks"]["chk.encoding.canonical"], "fail")
        self.assertIn("E_SCHEMA", report["codes"])

    def test_e_roll_stops_fail_closed_and_skips_downstream(self):
        bundle = _tiny_bundle()
        bundle["roll"][0] = bundle["roll"][0].upper()
        report = verify_bundle(bundle, allow_no_log=True)
        self.assertEqual(report["verdict"], "FAIL")
        self.assertIn("E_ROLL", report["codes"])
        self.assertEqual(report["checks"]["chk.manifest.sig"], "fail")
        self.assertEqual(report["checks"]["chk.board.witness"], "not_run")
        for chk in (
            "chk.keys.trustees",
            "chk.ballots.valid",
            "chk.ballots.latest",
            "chk.tally.aggregate",
            "chk.tally.decrypt",
            "chk.result.rules",
            "chk.benaloh.spoiled",
            "chk.encoding.canonical",
            "chk.time.window",
        ):
            self.assertEqual(report["checks"][chk], "not_run", chk)
        self.assertEqual(report["counts"], {"cast": 0, "spoiled": 0, "counted": 0})
        self.assertNotIn("results", report)

    def test_witness_check_is_not_run_on_early_stop(self):
        bundle = _tiny_bundle()
        bundle["manifest_hash"] = "00" * 32
        report = verify_bundle(bundle)
        self.assertEqual(report["verdict"], "FAIL")
        self.assertEqual(report["checks"]["chk.manifest.hash"], "fail")
        self.assertEqual(report["checks"]["chk.board.witness"], "not_run")

    def test_open_before_dkg_final_and_close_before_open_are_rejected(self):
        base, _ = _build_signed_window_bundle()
        # Move roll-commit + election-open before dkg-final (keeping roll-commit < election-open
        # and monotonic seqs) so dkg-final < open_seq is exercised directly without E_ROLL first.
        open_before = copy.deepcopy(base)
        idx_fin = next(i for i, r in enumerate(open_before["log"])
                       if r["entry"].get("body", {}).get("name") == "dkg-final")
        idx_rc = next(i for i, r in enumerate(open_before["log"])
                      if r["entry"].get("body", {}).get("type") == "roll-commit")
        rc_row = open_before["log"].pop(idx_rc)
        idx_open = next(i for i, r in enumerate(open_before["log"])
                        if r["entry"].get("body", {}).get("name") == "election-open")
        open_row = open_before["log"].pop(idx_open)
        open_before["log"].insert(idx_fin, open_row)
        open_before["log"].insert(idx_fin, rc_row)
        for new_seq, row in enumerate(open_before["log"], start=1):
            row["seq"] = new_seq
        rep = verify_bundle(open_before, allow_no_log=True)
        self.assertEqual(rep["verdict"], "FAIL")
        self.assertIn("E_MARKERS", rep["codes"])
        self.assertEqual(rep["checks"]["chk.ballots.valid"], "not_run")

        # Swap election-open and election-close so close < open.
        close_before = copy.deepcopy(base)
        idx_open = next(i for i, r in enumerate(close_before["log"])
                        if r["entry"].get("body", {}).get("name") == "election-open")
        idx_close = next(i for i, r in enumerate(close_before["log"])
                         if r["entry"].get("body", {}).get("name") == "election-close")
        close_before["log"][idx_open]["entry"], close_before["log"][idx_close]["entry"] = (
            close_before["log"][idx_close]["entry"],
            close_before["log"][idx_open]["entry"],
        )
        rep2 = verify_bundle(close_before, allow_no_log=True)
        self.assertEqual(rep2["verdict"], "FAIL")
        self.assertIn("E_MARKERS", rep2["codes"])
        self.assertEqual(rep2["checks"]["chk.ballots.valid"], "not_run")

    def test_open_binding_error_emitted_once_not_duplicated(self):
        mutant = json.loads(
            (TREE / "mutations" / "open-manifest-hash-mismatch.json").read_text(encoding="utf-8")
        )["bundle"]
        report = verify_bundle(mutant, allow_no_log=True)
        self.assertEqual(report["verdict"], "FAIL")
        self.assertEqual(report["checks"]["chk.time.window"], "fail")
        marker_findings = [f for f in report["findings"] if f["code"] == "E_MARKERS"]
        self.assertEqual(len(marker_findings), 1, marker_findings)

    def test_tally_spoiled_trustees_mode_rejected_without_flag(self):
        bundle = _tiny_bundle()
        tally_body = next(
            e["entry"]["body"]
            for e in bundle["log"]
            if e["entry"].get("body", {}).get("type") == "tally"
        )
        tally_body["spoiled"].append(
            {"code": "11" * 32, "mode": "trustees", "selections": {"budget": ["yes"]}}
        )
        report = verify_bundle(bundle, allow_no_log=True)
        self.assertEqual(report["checks"]["chk.benaloh.spoiled"], "fail")
        self.assertIn("E_SPOIL_MISMATCH", report["codes"])

    def test_e_below_floor_fails_result_rules_and_leaves_decrypt_not_run(self):
        below_floor = json.loads((POC_DIR / "K-P7-below-floor.bundle.json").read_text(encoding="utf-8"))
        report = verify_bundle(below_floor, allow_no_log=True)
        self.assertEqual(report["verdict"], "FAIL")
        self.assertIn("E_BELOW_FLOOR", report["codes"])
        self.assertEqual(report["checks"]["chk.tally.aggregate"], "pass")
        self.assertEqual(report["checks"]["chk.result.rules"], "fail")
        self.assertEqual(report["checks"]["chk.tally.decrypt"], "not_run")
        self.assertNotIn("results", report)

    def test_in_log_spoil_reveal_rejects_unknown_contest_id(self):
        base, info = _build_signed_window_bundle()
        m = base["manifest"]["body"]
        # Re-derive K and voter 0 key from _build_signed_window_bundle setup.
        # Build a valid spoil envelope whose reveal includes an unknown contest key.
        ctx = info["ctx"]
        dkg_final = next(
            r["entry"]["body"] for r in base["log"] if r["entry"].get("body", {}).get("name") == "dkg-final"
        )
        from qv_verifier.ristretto import decode_hex
        K = decode_hex(dkg_final["K"])
        voter_sk = bytes([0x40]) * 32
        voter_pk = ed25519.public_key(voter_sk)
        xi = b"\x55" * 64
        sels = {"budget": ["yes"], "board": [], "topics": []}
        body = ballot.encrypt(m, K, ctx, voter_pk, ballot.ZERO32, sels, xi)
        code = ballot.ballot_code(ctx, body)
        bad_reveal = {"xi": xi.hex(), "selections": {**sels, "unknown_contest": ["x"]}}
        rd = H256("reveal", ctx, qvjson.jcs(bad_reveal))
        sig = ed25519.sign(voter_sk, ballot.sig_spoil_msg(ctx, code, rd)).hex()
        spoil_env = {
            "intent": "spoil",
            "body": body,
            "reveal_digest": rd.hex(),
            "reveal": bad_reveal,
            "sig": sig,
        }
        # Insert spoil inside the voting window (between open and close).
        close_row = base["log"].pop()
        base["log"].append({"seq": info["open_seq"] + 1, "entry": spoil_env})
        close_row["seq"] = info["open_seq"] + 2
        base["log"].append(close_row)
        report = verify_bundle(base, allow_no_log=True)
        self.assertEqual(report["checks"]["chk.benaloh.spoiled"], "fail")
        self.assertIn("E_SPOIL_MISMATCH", report["codes"])

    def test_tampered_inline_spoil_reveal_still_spoils_code_and_excludes_cast(self):
        base, info = _build_signed_window_bundle()
        m = base["manifest"]["body"]
        ctx = info["ctx"]
        dkg_final = next(
            r["entry"]["body"] for r in base["log"] if r["entry"].get("body", {}).get("name") == "dkg-final"
        )
        from qv_verifier.ristretto import decode_hex
        K = decode_hex(dkg_final["K"])
        voter_sk = bytes([0x40]) * 32
        voter_pk = ed25519.public_key(voter_sk)
        xi = b"\x56" * 64
        sels = {"budget": ["yes"], "board": [], "topics": []}
        body = ballot.encrypt(m, K, ctx, voter_pk, ballot.ZERO32, sels, xi)
        code = ballot.ballot_code(ctx, body)
        orig_reveal = {"xi": xi.hex(), "selections": sels}
        rd = H256("reveal", ctx, qvjson.jcs(orig_reveal))
        spoil_sig = ed25519.sign(voter_sk, ballot.sig_spoil_msg(ctx, code, rd)).hex()
        cast_sig = ed25519.sign(voter_sk, ballot.sig_cast_msg(ctx, code)).hex()
        tampered_reveal = {"xi": xi.hex(), "selections": {"budget": ["no"], "board": [], "topics": []}}
        spoil_env = {
            "intent": "spoil",
            "body": body,
            "reveal_digest": rd.hex(),
            "reveal": tampered_reveal,
            "sig": spoil_sig,
        }
        cast_env = {"intent": "cast", "body": body, "sig": cast_sig}
        close_row = base["log"].pop()
        base["log"].append({"seq": info["open_seq"] + 1, "entry": spoil_env})
        base["log"].append({"seq": info["open_seq"] + 2, "entry": cast_env})
        close_row["seq"] = info["open_seq"] + 3
        base["log"].append(close_row)
        report = verify_bundle(base, allow_no_log=True)
        self.assertEqual(report["checks"]["chk.ballots.valid"], "pass")
        self.assertEqual(report["checks"]["chk.benaloh.spoiled"], "fail")
        self.assertIn("E_SPOIL_MISMATCH", report["codes"])
        self.assertIn("E_SPOILED_CODE_CAST", report["codes"])
        self.assertEqual(report["counts"]["counted"], 0)

    def test_outer_bundle_validation_and_pinned_manifest_hash(self):
        honest = _tiny_bundle()
        for bad in (
            None,
            [],
            "bad",
            {},
            {"manifest": {}, "manifest_hash": "00" * 32, "roll": []},
            {**honest, "manifest_hash": 123},
            {**honest, "roll": "not-a-list"},
            {**honest, "log": "not-a-list"},
            {**honest, "manifest": "not-a-dict"},
        ):
            with self.subTest(bad=repr(type(bad).__name__)):
                report = verify_bundle(bad, allow_no_log=True)
                self.assertEqual(report["verdict"], "FAIL")
                self.assertIn("E_SCHEMA", report["codes"])
                self.assertEqual(report["checks"]["chk.encoding.canonical"], "fail")
                self.assertEqual(report["checks"]["chk.board.witness"], "not_run")

        ok = verify_bundle(honest, allow_no_log=True, pinned_manifest_hash=honest["manifest_hash"])
        self.assertEqual(ok["verdict"], "PASS")

        wrong = verify_bundle(honest, allow_no_log=True, pinned_manifest_hash="00" * 32)
        self.assertEqual(wrong["verdict"], "FAIL")
        self.assertEqual(wrong["checks"]["chk.manifest.hash"], "fail")
        self.assertIn("E_MANIFEST_HASH", wrong["codes"])
        for c in CHECKS:
            if c != "chk.manifest.hash":
                self.assertEqual(wrong["checks"][c], "not_run", c)
        self.assertNotIn("results", wrong)


class TestBallotHardening(unittest.TestCase):
    def _make_spoil_fixture(self):
        m = make_manifest()
        m["contests"] = m["contests"][:1]
        K = G.mul(12345)
        ctx = b"\x33" * 32
        sk = b"\x44" * 32
        pk = ed25519.public_key(sk)
        xi = b"\x55" * 64
        sels = {"budget": ["yes"]}
        body = ballot.encrypt(m, K, ctx, pk, ballot.ZERO32, sels, xi)
        code = ballot.ballot_code(ctx, body)
        reveal = {"xi": xi.hex(), "selections": sels}
        rd = H256("reveal", ctx, qvjson.jcs(reveal))
        sig = ed25519.sign(sk, ballot.sig_spoil_msg(ctx, code, rd)).hex()
        env = {
            "intent": "spoil",
            "body": body,
            "reveal_digest": rd.hex(),
            "reveal": reveal,
            "sig": sig,
        }
        return m, K, ctx, {pk}, env, code

    def test_verify_envelope_checks_inline_reveal_digest(self):
        m, K, ctx, roll, env, code = self._make_spoil_fixture()
        self.assertEqual(ballot.verify_envelope(m, K, ctx, roll, env), code)

        tampered = copy.deepcopy(env)
        tampered["reveal"]["selections"]["budget"] = ["no"]
        with self.assertRaises(QVError) as cm:
            ballot.verify_envelope(m, K, ctx, roll, tampered)
        self.assertEqual(cm.exception.code, "E_SPOIL_MISMATCH")

    def test_schema_envelope_validates_reveal_selections_shape_and_strict_hex(self):
        _, _, _, _, env, _ = self._make_spoil_fixture()
        ballot.schema_envelope(env)
        for bad_sels in (
            {"budget": "yes"},
            {"budget": [1]},
            {"budget": [True]},
            {"budget": [{}]},
        ):
            with self.subTest(bad_sels=bad_sels):
                bad = copy.deepcopy(env)
                bad["reveal"]["selections"] = bad_sels
                with self.assertRaises(QVError) as cm:
                    ballot.schema_envelope(bad)
                self.assertEqual(cm.exception.code, "E_SCHEMA")

        # Trailing newline on hex must be rejected.
        nl = copy.deepcopy(env)
        nl["reveal"]["xi"] += "\n"
        with self.assertRaises(QVError) as cm:
            ballot.schema_envelope(nl)
        self.assertEqual(cm.exception.code, "E_SCHEMA")


class TestManifestSpecSubset(unittest.TestCase):
    def _base_manifest(self) -> dict:
        return copy.deepcopy(_tiny_bundle()["manifest"]["body"])

    def test_roll_root_requires_roll_size(self):
        m = self._base_manifest()
        m["roll"]["root"] = "aa" * 32
        m["roll"].pop("size", None)
        with self.assertRaises(QVError) as cm:
            manifest.validate(m)
        self.assertEqual(cm.exception.code, "E_MANIFEST")

    def test_yes_no_forbids_winners_and_non_yes_no_forbids_rule(self):
        m = self._base_manifest()
        m["contests"][0]["winners"] = 1
        with self.assertRaises(QVError) as cm:
            manifest.validate(m)
        self.assertEqual(cm.exception.code, "E_MANIFEST")

        for method, limit in (("single-choice", 1), ("approval", None), ("k-of-n", 1)):
            with self.subTest(method=method):
                m2 = self._base_manifest()
                c = m2["contests"][0]
                c["method"] = method
                c["options"] = [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}]
                c["tie_break"] = {"type": "declare-tie"}
                if limit is None:
                    c.pop("selection_limit", None)
                else:
                    c["selection_limit"] = limit
                c["rule"] = {"type": "threshold", "num": 1, "den": 2, "basis": "yes+no", "strict": True}
                with self.assertRaises(QVError) as cm:
                    manifest.validate(m2)
                self.assertEqual(cm.exception.code, "E_MANIFEST")

    def test_witnesses_reject_quietvote_prefix_and_log_pk_reuse(self):
        m = self._base_manifest()
        witness_pk = ed25519.public_key(b"\x51" * 32).hex()
        m["bb"]["witnesses"] = [{"name": "quietvote/v1/abc", "pk": witness_pk}]
        with self.assertRaises(QVError) as cm:
            manifest.validate(m)
        self.assertEqual(cm.exception.code, "E_MANIFEST")

        m2 = self._base_manifest()
        m2["bb"]["witnesses"] = [{"name": "witness-one", "pk": m2["bb"]["log_pk"]}]
        with self.assertRaises(QVError) as cm:
            manifest.validate(m2)
        self.assertEqual(cm.exception.code, "E_MANIFEST")


class TestArchiveApiCliHardening(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp = Path(self._tmp.name)

    def _qvb_bytes(self) -> bytes:
        return pack(checksummed(source_files()))

    def test_archive_rejects_symlink_and_directory_and_supports_bytes(self):
        raw = self._qvb_bytes()
        real = self.tmp / "real.qvb"
        real.write_bytes(raw)
        loaded_file = archive.load_archive(real)
        loaded_bytes = archive.load_archive_bytes(raw)
        self.assertEqual(loaded_file, loaded_bytes)

        if hasattr(os, "symlink"):
            link = self.tmp / "link.qvb"
            link.symlink_to(real)
            with self.assertRaises(OSError):
                archive.load_archive(link)

        sub = self.tmp / "adir.qvb"
        sub.mkdir()
        with self.assertRaises((OSError, QVError)):
            archive.load_archive(sub)

        with self.assertRaises(QVError) as cm:
            archive.load_archive_bytes(b"not a tar")
        self.assertEqual(cm.exception.code, "E_ARCHIVE")

    def test_api_safe_file_io_pinned_hash_and_verify_bytes(self):
        bundle_bytes = (LOG_VEC / "bundle.json").read_bytes()
        board_bytes = (LOG_VEC / "board.json").read_bytes()
        bundle_doc = json.loads(bundle_bytes)
        good_pin = bundle_doc["manifest_hash"]

        # Safe file open refuses symlink and FIFO/directory.
        real = self.tmp / "bundle.json"
        real.write_bytes(bundle_bytes)
        if hasattr(os, "symlink"):
            link = self.tmp / "link.json"
            link.symlink_to(real)
            with self.assertRaises(OSError):
                api.verify_path(link, allow_no_log=True)

        if hasattr(os, "mkfifo"):
            fifo = self.tmp / "pipe.json"
            os.mkfifo(fifo)
            with self.assertRaises((OSError, QVError)):
                api.verify_path(fifo, allow_no_log=True)

        # verify_path pinned_manifest_hash
        rep_ok = api.verify_path(
            LOG_VEC / "bundle.json", board=LOG_VEC / "board.json", pinned_manifest_hash=good_pin
        )
        self.assertEqual(rep_ok["verdict"], "PASS")
        rep_bad = api.verify_path(
            LOG_VEC / "bundle.json", board=LOG_VEC / "board.json", pinned_manifest_hash="00" * 32
        )
        self.assertEqual(rep_bad["verdict"], "FAIL")
        self.assertEqual(rep_bad["checks"]["chk.manifest.hash"], "fail")
        self.assertIn("E_MANIFEST_HASH", rep_bad["codes"])
        with self.assertRaises(api.UsageError):
            api.verify_path(LOG_VEC / "bundle.json", pinned_manifest_hash="NOTHEX")

        # verify_bytes matches verify_path for JSON + board and for .qvb archive bytes
        rep_bytes = api.verify_bytes(bundle_bytes, board=board_bytes, pinned_manifest_hash=good_pin)
        self.assertEqual(rep_bytes, rep_ok)

        qvb_raw = self._qvb_bytes()
        qvb_path = self.tmp / "snap.qvb"
        qvb_path.write_bytes(qvb_raw)
        rep_qvb_path = api.verify_path(qvb_path, pinned_manifest_hash=good_pin)
        rep_qvb_bytes = api.verify_bytes(qvb_raw, pinned_manifest_hash=good_pin)
        self.assertEqual(rep_qvb_bytes, rep_qvb_path)
        self.assertEqual(rep_qvb_bytes["verdict"], "PASS")

        with self.assertRaises(api.UsageError):
            api.verify_bytes(qvb_raw, board=board_bytes)
        with self.assertRaises(api.UsageError):
            api.verify_bytes(bundle_bytes, board=board_bytes, extra_author_keys=["zz"])
        with self.assertRaises(api.UsageError):
            api.verify_bytes(bundle_bytes, board=board_bytes, extra_author_keys=["11" * 32] * 33)

    def test_cli_version_manifest_hash_extra_author_keys_and_exit_3(self):
        ver = _run_cli("--version")
        self.assertEqual(ver.returncode, 0, ver.stderr)
        self.assertIn("py-qv-verify", ver.stdout)
        self.assertIn("experimental", ver.stdout.lower())

        good_pin = _tiny_bundle()["manifest_hash"]
        # Valid pin with --content-only -> exit 0
        ok = _run_cli("verify", str(TINY), "--content-only", "--manifest-hash", good_pin)
        self.assertEqual(ok.returncode, 0, ok.stderr)
        self.assertEqual(json.loads(ok.stdout)["verdict"], "PASS")

        # Wrong pin -> exit 1 with E_MANIFEST_HASH
        bad_pin = _run_cli("verify", str(TINY), "--content-only", "--manifest-hash", "00" * 32)
        self.assertEqual(bad_pin.returncode, 1, bad_pin.stderr)
        rep = json.loads(bad_pin.stdout)
        self.assertEqual(rep["checks"]["chk.manifest.hash"], "fail")
        self.assertIn("E_MANIFEST_HASH", rep["codes"])

        # Invalid hex for --manifest-hash -> exit 2
        for bad in ("short", "AA" * 32, "zz" * 32):
            with self.subTest(manifest_hash=bad):
                res = _run_cli("verify", str(TINY), "--manifest-hash", bad)
                self.assertEqual(res.returncode, 2, res.stdout + res.stderr)

        # Invalid or >32 --extra-author-key -> exit 2
        res_bad_key = _run_cli(
            "verify", str(LOG_VEC / "bundle.json"), "--board", str(LOG_VEC / "board.json"),
            "--extra-author-key", "AA" * 32,
        )
        self.assertEqual(res_bad_key.returncode, 2, res_bad_key.stdout + res_bad_key.stderr)

        too_many = []
        for _ in range(33):
            too_many.extend(["--extra-author-key", "11" * 32])
        res_many = _run_cli(
            "verify", str(LOG_VEC / "bundle.json"), "--board", str(LOG_VEC / "board.json"),
            *too_many,
        )
        self.assertEqual(res_many.returncode, 2, res_many.stdout + res_many.stderr)

        # Exit code 3 preserved for INCOMPLETE (OD-11)
        inc = _run_cli("verify", str(TINY), "--manifest-hash", good_pin)
        self.assertEqual(inc.returncode, 3, inc.stderr)
        self.assertEqual(json.loads(inc.stdout)["verdict"], "INCOMPLETE")


class TestOpsAndRulesHardening(unittest.TestCase):
    def test_ops_hex_and_missing_keys_raise_e_schema(self):
        for bad_hex in ("zz", "abc", "00 11", "00\n", "AA", 123, None):
            with self.subTest(bad_hex=bad_hex):
                with self.assertRaises(QVError) as cm:
                    ops._hex(bad_hex)
                self.assertEqual(cm.exception.code, "E_SCHEMA")

        for op_name, bad_inp in (
            ("hash.sha256", {}),
            ("hash.sha256", {"msg_hex": "zzzz"}),
            ("hash.sha512", {"msg_hex": "0"}),
            ("hash.tagged", {"label": "manifest"}),
            ("enc.canon_json", {}),
            ("enc.canon_json", {"text": 123}),
            ("ed25519.sign", {"secret_hex": "zz", "msg_hex": ""}),
            ("ed25519.verify", {"public_hex": "zz", "msg_hex": "", "sig_hex": ""}),
            ("ristretto.decode", {}),
            ("ristretto.encode_base_mul", {}),
            ("scalar.decode", {"scalar_hex": "zz"}),
            ("pok.verify", {}),
            ("cp.verify_dh", {}),
            ("cds.verify", {}),
            ("limit.verify", {}),
            ("tally.partial_verify", {}),
            ("roll.merkle_root", {"voter_pks": "not-a-list"}),
            ("manifest.validate_hash", {}),
            ("ballot.encrypt", {}),
            ("ballot.verify", {}),
            ("benaloh.verify_spoiled", {}),
            ("rules.evaluate", {}),
            ("dkg.adjudicate", {}),
        ):
            with self.subTest(op=op_name, inp=bad_inp):
                res = ops.run_op(op_name, bad_inp)
                self.assertFalse(res["ok"], res)
                self.assertEqual(res["error"], "E_SCHEMA", res)

    def test_op_dkg_validates_threshold_bounds(self):
        fx = DKGFixture()
        base = {
            "manifest_hash_hex": MH.hex(),
            "n": fx.n,
            "t": fx.t,
            "markers": fx.markers,
            "records": fx.records,
        }
        for n_val, t_val in ((0, 1), (33, 2), (3, 0), (3, 4), (True, 1), (3, False), ("3", 2)):
            with self.subTest(n=n_val, t=t_val):
                bad = dict(base, n=n_val, t=t_val)
                res = ops.run_op("dkg.adjudicate", bad)
                self.assertFalse(res["ok"], res)
                self.assertEqual(res["error"], "E_SCHEMA", res)

    def test_rules_multi_rejects_status_quo_tie_break(self):
        contest = {
            "id": "chair",
            "title": "Chair",
            "method": "single-choice",
            "options": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}],
            "selection_limit": 1,
            "min_selections": 0,
            "tie_break": {"type": "status-quo", "option": "a"},
        }
        with self.assertRaises(QVError) as cm:
            rules.evaluate(None, contest, {"a": 2, "b": 2}, 4, 4)
        self.assertEqual(cm.exception.code, "E_RULES")


if __name__ == "__main__":
    unittest.main()
