"""Parity regression tests for proof identity/range guards, roll-commit ordering, and standalone dkg.adjudicate suite checks."""

from __future__ import annotations

import copy
import hashlib
import unittest

from qv_verifier import adapter, dkg, ed25519, manifest, merkle, ops, proofs, qvjson
from qv_verifier.aead import aes256gcm_encrypt
from qv_verifier.edwards import L
from qv_verifier.election import record_msg, verify_bundle
from qv_verifier.errors import QVError
from qv_verifier.framed_hash import H256, hs, u8, u16, u32
from qv_verifier.ristretto import G, R_IDENTITY, sc
from tests.test_protocol import DKGFixture, MH, make_manifest


PROTO = "qv1-r255-sha2"


def _build_signed_window_bundle():
    """Construct an authentic signed DKG + roll-commit + open/close election bundle."""
    m = make_manifest()
    roll_sks = [bytes([0x40 + k]) * 32 for k in range(3)]
    roll_hex = sorted(ed25519.public_key(sk).hex() for sk in roll_sks)
    roll_root, _ = merkle.roll_root([bytes.fromhex(x) for x in roll_hex])
    _, mh = manifest.manifest_hash(m)
    coord_sk = b"\x09" * 32
    coord_pk = ed25519.public_key(coord_sk).hex()
    trustee_sk = {i: bytes([i]) * 32 for i in (1, 2, 3)}
    trustee_pk = {i: ed25519.public_key(trustee_sk[i]).hex() for i in (1, 2, 3)}

    def sign_coord(scope: bytes, body: dict) -> dict:
        sig = ed25519.sign(coord_sk, record_msg(scope, body)).hex()
        return {"body": body, "sigs": [{"key": coord_pk, "sig": sig}]}

    def sign_trustee(i: int, body: dict) -> dict:
        sig = ed25519.sign(trustee_sk[i], record_msg(mh, body)).hex()
        return {"body": body, "sig": {"key": trustee_pk[i], "sig": sig}}

    def marker(name: str, **extra) -> dict:
        return {"proto": PROTO, "type": "marker", "name": name, **extra}

    n, t = 3, 2
    coef = {i: [100 * i + k + 1 for k in range(t)] for i in (1, 2, 3)}
    e_sec = {i: 5000 + i for i in (1, 2, 3)}

    def poly(i: int, x: int) -> int:
        return sum(a * (x ** k) for k, a in enumerate(coef[i])) % L

    def pok_fields(i: int, k: int, a: int):
        u = 31337 + 100 * i + k
        A, R = G.mul(a), G.mul(u)
        c = hs("pok", mh, u8(i), u16(k), A.encode(), R.encode())
        return {"c": sc(c).hex(), "s": sc(u + c * a).hex()}, A

    log = []
    seq = 1

    def append(entry: dict) -> int:
        nonlocal seq
        cur = seq
        log.append({"seq": cur, "entry": entry})
        seq += 1
        return cur

    append(sign_coord(mh, marker("dkg-open")))
    dealings = {}
    E_pts = {}
    A0_pts = {}
    for i in (1, 2, 3):
        enc, E = pok_fields(i, 0xFFFF, e_sec[i])
        E_pts[i] = E
        coeffs = []
        for k, a in enumerate(coef[i]):
            prf, A = pok_fields(i, k, a)
            if k == 0:
                A0_pts[i] = A
            coeffs.append({"A": A.hex(), **prf})
        body = {"proto": PROTO, "type": "dkg-dealing", "i": i, "enc": {"E": E.hex(), **enc}, "coeffs": coeffs}
        dealings[i] = body
        ch = H256("dkg-commit", mh, u8(i), qvjson.jcs(body)).hex()
        append(sign_trustee(i, {"proto": PROTO, "type": "dkg-commit", "i": i, "h": ch}))

    append(sign_coord(mh, marker("dkg-r1-open")))
    for i in (1, 2, 3):
        append(sign_trustee(i, dealings[i]))
    append(sign_coord(mh, marker("dkg-r1-close")))

    for i in (1, 2, 3):
        entries = []
        for j in (1, 2, 3):
            if j == i:
                continue
            r = 9000 + 10 * i + j
            R = G.mul(r)
            S = E_pts[j].mul(r)
            key = dkg.share_key(mh, i, j, R, S)
            ct, tag = aes256gcm_encrypt(key, bytes(12), sc(poly(i, j)), mh + u8(i) + u8(j) + R.encode())
            entries.append({"j": j, "R": R.hex(), "ct": ct.hex(), "tag": tag.hex()})
        append(sign_trustee(i, {"proto": PROTO, "type": "dkg-shares", "i": i, "shares": entries}))

    append(sign_coord(mh, marker("dkg-r2-close")))
    append(sign_coord(mh, marker("dkg-r3-close")))

    K = G.mul(sum(coef[i][0] for i in (1, 2, 3)) % L)
    # Compute ctx via dkg.adjudicate rules
    th = H256(
        "dkg-transcript", mh, u32(7),
        *[H256("dkg-dealing", mh, u8(i), qvjson.jcs(dealings[i])) for i in (1, 2, 3)],
    )
    ctx = H256("election-ctx", mh, K.encode(), th, u32(7), u8(t), u8(n))

    for j in (1, 2, 3):
        sj = sum(poly(i, j) for i in (1, 2, 3)) % L
        Yj = G.mul(sj)
        u = 7000 + j
        R = G.mul(u)
        c = hs("pok-share", ctx, u8(j), Yj.encode(), R.encode())
        s = (u + c * sj) % L
        append(sign_trustee(j, {"proto": PROTO, "type": "dkg-keyconf", "j": j, "c": sc(c).hex(), "s": sc(s).hex()}))

    dkg_final_seq = append(sign_coord(mh, marker("dkg-final", qmask=7, K=K.hex())))
    rc_body = {"proto": PROTO, "type": "roll-commit", "root": roll_root.hex(), "size": len(roll_hex)}
    rc_seq = append(sign_coord(mh, rc_body))
    open_seq = append(sign_coord(ctx, marker(
        "election-open", manifest_hash=mh.hex(), joint_key_seq=dkg_final_seq, roll_commit_seq=rc_seq,
    )))
    close_seq = append(sign_coord(ctx, marker("election-close")))

    bundle = {
        "manifest": sign_coord(mh, m),
        "manifest_hash": mh.hex(),
        "roll": roll_hex,
        "log": log,
    }
    return bundle, {
        "mh": mh, "ctx": ctx, "roll_root": roll_root, "roll_size": len(roll_hex),
        "dkg_final_seq": dkg_final_seq, "rc_seq": rc_seq, "open_seq": open_seq, "close_seq": close_seq,
        "sign_coord": sign_coord, "rc_body": rc_body, "marker": marker,
    }


class TestProofIdentityAndRangeGuards(unittest.TestCase):
    def test_pok_and_pok_share_reject_identity_and_bad_scalars(self):
        mh = hashlib.sha256(b"mh-pok").digest()
        ctx = hashlib.sha256(b"ctx-pok").digest()
        s = 42
        R = G.mul(s)
        c_pok = hs("pok", mh, u8(1), u16(0), R_IDENTITY.encode(), R.encode())
        self.assertFalse(proofs.pok_check(mh, 1, 0, R_IDENTITY, c_pok, s))
        with self.assertRaises(QVError) as cm:
            proofs.pok_verify(mh, 1, 0, "00" * 32, {"c": sc(c_pok).hex(), "s": sc(s).hex()})
        self.assertEqual(cm.exception.code, "E_DKG_R1")

        c_share = hs("pok-share", ctx, u8(1), R_IDENTITY.encode(), R.encode())
        self.assertFalse(proofs.pok_share_check(ctx, 1, R_IDENTITY, c_share, s))
        # Valid non-identity share key passes; out-of-range scalar fails.
        sj = 19
        Yj = G.mul(sj)
        c_ok = hs("pok-share", ctx, u8(1), Yj.encode(), R.encode())
        s_ok = (s + c_ok * sj) % L
        self.assertTrue(proofs.pok_share_check(ctx, 1, Yj, c_ok, s_ok))
        self.assertFalse(proofs.pok_share_check(ctx, 1, Yj, c_ok, L))
        self.assertFalse(proofs.pok_share_check(ctx, 1, Yj, -1, s_ok))
        self.assertFalse(proofs.pok_share_check(ctx, 256, Yj, c_ok, s_ok))

    def test_dh_rejects_identity_and_out_of_range_scalars(self):
        mh = hashlib.sha256(b"mh-dh").digest()
        s = 7
        c = hs("cp-dh", mh, u8(1), u8(2), R_IDENTITY.encode(), R_IDENTITY.encode(), R_IDENTITY.encode(), G.mul(s).encode(), R_IDENTITY.encode())
        self.assertFalse(proofs.dh_check(mh, 1, 2, R_IDENTITY, R_IDENTITY, R_IDENTITY, c, s))
        E = G.mul(5)
        R = G.mul(9)
        S = R.mul(5)
        u = 13
        c2 = hs("cp-dh", mh, u8(1), u8(2), E.encode(), R.encode(), S.encode(), G.mul(u).encode(), R.mul(u).encode())
        s2 = (u + c2 * 5) % L
        self.assertTrue(proofs.dh_check(mh, 1, 2, E, R, S, c2, s2))
        self.assertFalse(proofs.dh_check(mh, 1, 2, E, R, S, c2, s2 + L))
        self.assertFalse(proofs.dh_check(mh, 1, 2, E, R, R_IDENTITY, c2, s2))
        with self.assertRaises(QVError) as cm:
            proofs.dh_verify(mh, 1, 2, E.hex(), R.hex(), "00" * 32, {"c": sc(c2).hex(), "s": sc(s2).hex()})
        self.assertEqual(cm.exception.code, "E_DKG_COMPLAINT")

    def test_cds_and_limit_checks_enforce_identity_and_bounds(self):
        ctx = hashlib.sha256(b"ctx-cds").digest()
        binder = hashlib.sha256(b"binder").digest()
        K = G.mul(11)
        alpha = G.mul(3)
        beta = K.mul(3)
        self.assertFalse(proofs.cds_check(ctx, binder, "c", "o", R_IDENTITY, alpha, beta, 1, 1, 1, 1))
        self.assertFalse(proofs.cds_check(ctx, binder, "c", "o", K, R_IDENTITY, beta, 1, 1, 1, 1))
        self.assertFalse(proofs.cds_check(ctx, binder, "c", "o", K, alpha, R_IDENTITY, 1, 1, 1, 1))
        self.assertFalse(proofs.cds_check(ctx, binder, "c", "o", K, alpha, beta, L, 1, 1, 1))

        # Limit check with K=identity forged statement must return False directly
        u = 17
        Asum = R_IDENTITY
        Bsum = G.mul(1)
        c_lim = hs("cp-limit", ctx, binder, "c", b"\x01\x00\x00\x00", R_IDENTITY.encode(), Asum.encode(), Bsum.encode(), G.mul(u).encode(), R_IDENTITY.encode())
        self.assertFalse(proofs.limit_check(ctx, binder, "c", 1, R_IDENTITY, Asum, Bsum, c_lim, u))
        self.assertFalse(proofs.limit_check(ctx, binder, "c", -1, K, Asum, Bsum, 1, 1))
        self.assertFalse(proofs.limit_check(ctx, binder, "c", True, K, Asum, Bsum, 1, 1))
        with self.assertRaises(QVError) as cm:
            proofs.limit_verify(ctx, binder, "c", 1, "00" * 32, Asum.hex(), Bsum.hex(), {"c": sc(c_lim).hex(), "s": sc(u).hex()})
        self.assertEqual(cm.exception.code, "E_IDENTITY")

    def test_dec_check_and_dec_verify_reject_identity_key_share_forgery(self):
        ctx = hashlib.sha256(b"ctx-dec").digest()
        A = G.mul(3)
        B = G.mul(4)
        s = 21
        a = G.mul(s)
        b = A.mul(s)
        c = hs("cp-dec", ctx, "budget", "yes", u8(2), R_IDENTITY.encode(), A.encode(), B.encode(), R_IDENTITY.encode(), a.encode(), b.encode())
        # Forged proof with Y_j = identity and M = identity must be refused
        self.assertFalse(proofs.dec_check(ctx, "budget", "yes", 2, R_IDENTITY, A, B, R_IDENTITY, c, s))
        with self.assertRaises(QVError) as cm:
            proofs.dec_verify(ctx, "budget", "yes", 2, "00" * 32, A.hex(), B.hex(), "00" * 32, {"c": sc(c).hex(), "s": sc(s).hex()})
        self.assertEqual(cm.exception.code, "E_DEC_PROOF")

        # Control: non-identity Y_j and valid proof still succeed; out-of-range scalar fails
        sj = 29
        Yj = G.mul(sj)
        M = A.mul(sj)
        u = 37
        c_ok = hs("cp-dec", ctx, "budget", "yes", u8(2), Yj.encode(), A.encode(), B.encode(), M.encode(), G.mul(u).encode(), A.mul(u).encode())
        s_ok = (u + c_ok * sj) % L
        self.assertTrue(proofs.dec_check(ctx, "budget", "yes", 2, Yj, A, B, M, c_ok, s_ok))
        proofs.dec_verify(ctx, "budget", "yes", 2, Yj.hex(), A.hex(), B.hex(), M.hex(), {"c": sc(c_ok).hex(), "s": sc(s_ok).hex()})
        self.assertFalse(proofs.dec_check(ctx, "budget", "yes", 2, Yj, A, B, M, c_ok, L))


class TestRollCommitOrderingParity(unittest.TestCase):
    def test_baseline_window_passes_and_late_roll_commit_fails_with_E_ROLL(self):
        base, info = _build_signed_window_bundle()
        baseline_report = verify_bundle(copy.deepcopy(base), allow_no_log=True)
        self.assertEqual(baseline_report["checks"]["chk.time.window"], "pass", baseline_report["findings"])
        self.assertNotIn("E_ROLL", baseline_report["codes"])

        # Coordinator-signed roll-commit between election-open and election-close -> E_ROLL on chk.time.window
        between = copy.deepcopy(base)
        between["log"][-1]["seq"] = info["close_seq"] + 1
        between["log"].insert(-1, {"seq": info["open_seq"] + 1, "entry": info["sign_coord"](info["mh"], info["rc_body"])})
        rep_between = verify_bundle(between, allow_no_log=True)
        self.assertEqual(rep_between["verdict"], "FAIL")
        self.assertEqual(rep_between["checks"]["chk.time.window"], "fail")
        self.assertIn("E_ROLL", rep_between["codes"])

        # Coordinator-signed roll-commit after election-close -> E_ROLL on chk.time.window
        after = copy.deepcopy(base)
        after["log"].append({"seq": info["close_seq"] + 1, "entry": info["sign_coord"](info["mh"], info["rc_body"])})
        rep_after = verify_bundle(after, allow_no_log=True)
        self.assertEqual(rep_after["verdict"], "FAIL")
        self.assertEqual(rep_after["checks"]["chk.time.window"], "fail")
        self.assertIn("E_ROLL", rep_after["codes"])

        # Unauthenticated roll-commit after open must emit E_SIG noise, not E_ROLL
        forged = copy.deepcopy(base)
        bad_entry = info["sign_coord"](info["mh"], info["rc_body"])
        bad_entry["sigs"][0]["sig"] = "00" * 64
        forged["log"].append({"seq": info["close_seq"] + 1, "entry": bad_entry})
        rep_forged = verify_bundle(forged, allow_no_log=True)
        self.assertNotIn("E_ROLL", rep_forged["codes"])
        self.assertIn("E_SIG", rep_forged["codes"])
        self.assertEqual(rep_forged["checks"]["chk.time.window"], "pass")

    def test_roll_commit_root_conflict_and_missing_roll_commit(self):
        base, info = _build_signed_window_bundle()
        # Coordinator-signed roll-commit conflicting with roll size/root -> E_ROLL
        conflict = copy.deepcopy(base)
        bad_rc = dict(info["rc_body"], size=info["roll_size"] + 1)
        conflict["log"].append({"seq": info["close_seq"] + 1, "entry": info["sign_coord"](info["mh"], bad_rc)})
        rep_conflict = verify_bundle(conflict, allow_no_log=True)
        self.assertEqual(rep_conflict["verdict"], "FAIL")
        self.assertIn("E_ROLL", rep_conflict["codes"])

        # Missing roll-commit when manifest has no roll.root -> E_ROLL
        no_rc = copy.deepcopy(base)
        no_rc["log"] = [e for e in no_rc["log"] if e["entry"].get("body", {}).get("type") != "roll-commit"]
        rep_missing = verify_bundle(no_rc, allow_no_log=True)
        self.assertEqual(rep_missing["verdict"], "FAIL")
        self.assertIn("E_ROLL", rep_missing["codes"])


class TestStandaloneDkgSuiteEnforcement(unittest.TestCase):
    def test_standalone_dkg_rejects_unknown_suite_across_all_record_types(self):
        fx = DKGFixture(bad_share=(2, 3))
        inp = {
            "manifest_hash_hex": MH.hex(),
            "n": fx.n,
            "t": fx.t,
            "markers": fx.markers,
            "records": fx.records,
        }
        # Baseline succeeds via ops and adapter
        ok_res = ops.run_op("dkg.adjudicate", inp)
        self.assertTrue(ok_res["ok"], ok_res)

        for kind in ("commits", "dealings", "shares", "complaints"):
            with self.subTest(kind=kind):
                mutated = copy.deepcopy(inp)
                self.assertTrue(len(mutated["records"][kind]) > 0)
                mutated["records"][kind][0]["body"]["proto"] = "qv2-experimental"
                res = ops.run_op("dkg.adjudicate", mutated)
                self.assertFalse(res["ok"])
                self.assertEqual(res["error"], "E_VERSION")
                disp = adapter.dispatch({"id": f"dkg-{kind}", "op": "dkg.adjudicate", "input": mutated}, None)
                self.assertEqual(disp, {"id": f"dkg-{kind}", "ok": False, "error": "E_VERSION"})

        # Missing/non-string proto is E_SCHEMA
        missing = copy.deepcopy(inp)
        del missing["records"]["commits"][0]["body"]["proto"]
        res_missing = ops.run_op("dkg.adjudicate", missing)
        self.assertFalse(res_missing["ok"])
        self.assertEqual(res_missing["error"], "E_SCHEMA")


if __name__ == "__main__":
    unittest.main()
