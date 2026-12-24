"""Operation dispatcher: QV-34 adapter op ids -> implementation.

Each op takes the vector ``input`` object and returns the ``output`` object, or raises
QVError(code). Ops not listed in OPS are reported as NOT-IMPLEMENTED by the runner.
"""

from __future__ import annotations

import hashlib
import re
from typing import Any, Callable

from . import ballot, dkg, ed25519, manifest, merkle, proofs, qvjson, rules
from .errors import QVError
from .framed_hash import LABELS, SUITE, frame, hs_nz_full, u32
from .ristretto import base_mul, decode_hex, scalar_decode, scalar_decode_hex, sc
from .recordfields import hex_field, integer
from .edwards import L as ELL

_HEX_EVEN = re.compile(r"([0-9a-f]{2})*")


def _hex(s: Any, *, size: int | None = None) -> bytes:
    if not isinstance(s, str) or _HEX_EVEN.fullmatch(s) is None:
        raise QVError("E_SCHEMA", "expected lower-case even-length hex string")
    if size is not None and len(s) != size * 2:
        raise QVError("E_SCHEMA", f"expected {size}-byte lower-case hex string")
    return bytes.fromhex(s)


def _obj(v: Any, what: str = "input") -> dict:
    if not isinstance(v, dict):
        raise QVError("E_SCHEMA", f"{what} must be an object")
    return v


def _req(obj: Any, key: str, what: str = "input") -> Any:
    d = _obj(obj, what)
    if key not in d:
        raise QVError("E_SCHEMA", f"{what}: missing {key}")
    return d[key]


def _str(v: Any, what: str) -> str:
    if not isinstance(v, str):
        raise QVError("E_SCHEMA", f"{what} must be a string")
    return v


def _list(v: Any, what: str) -> list:
    if not isinstance(v, list):
        raise QVError("E_SCHEMA", f"{what} must be a list")
    return v


def _int_range(v: Any, lo: int, hi: int, what: str) -> int:
    if not integer(v, lo, hi):
        raise QVError("E_SCHEMA", f"{what} must be an integer in {lo}..{hi}")
    return v


# ------------------------------------------------------------------ primitives


def op_sha256(i: dict) -> dict:
    return {"digest_hex": hashlib.sha256(_hex(_req(i, "msg_hex"))).hexdigest()}


def op_sha512(i: dict) -> dict:
    return {"digest_hex": hashlib.sha512(_hex(_req(i, "msg_hex"))).hexdigest()}


def op_tagged(i: dict) -> dict:
    label = _str(_req(i, "label"), "label")
    kind = _str(_req(i, "kind"), "kind")
    fields = [_hex(f) for f in _list(_req(i, "fields_hex"), "fields_hex")]
    if label not in LABELS:
        raise QVError("E_DOMAIN_UNKNOWN", label)
    if LABELS[label] != kind:
        raise QVError("E_DOMAIN_UNKNOWN", f"{label} is {LABELS[label]}")
    if kind == "H256":
        pre = frame(label, fields)
        return {"preimage_hex": pre.hex(), "digest_hex": hashlib.sha256(pre).hexdigest()}
    if kind == "H512":
        pre = frame(label, fields)
        return {"preimage_hex": pre.hex(), "digest_hex": hashlib.sha512(pre).hexdigest()}
    if kind == "hs":
        pre = frame(label, fields)
        s = int.from_bytes(hashlib.sha512(pre).digest(), "little") % ELL
        return {"preimage_hex": pre.hex(), "scalar_hex": sc(s).hex()}
    if kind == "hs_nz":
        s, c = hs_nz_full(label, *fields)
        pre = frame(label, fields + [u32(c)])
        return {"preimage_hex": pre.hex(), "scalar_hex": sc(s).hex(), "counter_field_hex": u32(c).hex()}
    raise QVError("E_DOMAIN_UNKNOWN", f"unknown kind {kind}")


def op_canon_json(i: dict) -> dict:
    text = _str(_req(i, "text"), "text")
    return {"canonical": qvjson.canonical_text(qvjson.parse(text))}


def op_ed25519_sign(i: dict) -> dict:
    sk = _hex(_req(i, "secret_hex"), size=32)
    msg = _hex(_req(i, "msg_hex"))
    return {
        "public_hex": ed25519.public_key(sk).hex(),
        "sig_hex": ed25519.sign(sk, msg).hex(),
    }


def op_ed25519_verify(i: dict) -> dict:
    pk = _hex(_req(i, "public_hex"))
    msg = _hex(_req(i, "msg_hex"))
    sig = _hex(_req(i, "sig_hex"))
    if not ed25519.verify(pk, msg, sig):
        raise QVError("E_SIG", "signature invalid under strict policy")
    return {"valid": True}


def op_ristretto_decode(i: dict) -> dict:
    point_hex = _str(_req(i, "point_hex"), "point_hex")
    non_identity = i.get("non_identity", False)
    if not isinstance(non_identity, bool):
        raise QVError("E_SCHEMA", "non_identity must be a boolean")
    pt = decode_hex(point_hex, non_identity=non_identity)
    return {"is_identity": pt.is_identity()}


def op_base_mul(i: dict) -> dict:
    scalar_hex = _str(_req(i, "scalar_hex"), "scalar_hex")
    return {"point_hex": base_mul(scalar_decode_hex(scalar_hex)).hex()}


def op_scalar_decode(i: dict) -> dict:
    scalar_decode(_hex(_req(i, "scalar_hex")))
    return {"canonical": True}


# ------------------------------------------------------------------ protocol


def op_pok_verify(i: dict) -> dict:
    proofs.pok_verify(
        _hex(_req(i, "manifest_hash_hex")),
        _int_range(_req(i, "i"), 0, 0xFF, "i"),
        _int_range(_req(i, "k"), 0, 0xFFFF, "k"),
        _str(_req(i, "A_hex"), "A_hex"),
        _obj(_req(i, "proof"), "proof"),
    )
    return {"valid": True}


def op_dh_verify(i: dict) -> dict:
    proofs.dh_verify(
        _hex(_req(i, "manifest_hash_hex")),
        _int_range(_req(i, "i"), 0, 0xFF, "i"),
        _int_range(_req(i, "j"), 0, 0xFF, "j"),
        _str(_req(i, "E_hex"), "E_hex"),
        _str(_req(i, "R_hex"), "R_hex"),
        _str(_req(i, "S_hex"), "S_hex"),
        _obj(_req(i, "proof"), "proof"),
    )
    return {"valid": True}


def op_cds_verify(i: dict) -> dict:
    proofs.cds_verify(
        _hex(_req(i, "ctx_hex")),
        _hex(_req(i, "binder_hex")),
        _str(_req(i, "cid"), "cid"),
        _str(_req(i, "oid"), "oid"),
        _str(_req(i, "K_hex"), "K_hex"),
        _str(_req(i, "alpha_hex"), "alpha_hex"),
        _str(_req(i, "beta_hex"), "beta_hex"),
        _obj(_req(i, "proof"), "proof"),
    )
    return {"valid": True}


def op_limit_verify(i: dict) -> dict:
    proofs.limit_verify(
        _hex(_req(i, "ctx_hex")),
        _hex(_req(i, "binder_hex")),
        _str(_req(i, "cid"), "cid"),
        _int_range(_req(i, "L"), 0, 0xFFFFFFFF, "L"),
        _str(_req(i, "K_hex"), "K_hex"),
        _str(_req(i, "Asum_hex"), "Asum_hex"),
        _str(_req(i, "Bsum_hex"), "Bsum_hex"),
        _obj(_req(i, "proof"), "proof"),
    )
    return {"valid": True}


def op_partial_verify(i: dict) -> dict:
    proofs.dec_verify(
        _hex(_req(i, "ctx_hex")),
        _str(_req(i, "cid"), "cid"),
        _str(_req(i, "oid"), "oid"),
        _int_range(_req(i, "j"), 0, 0xFF, "j"),
        _str(_req(i, "Yj_hex"), "Yj_hex"),
        _str(_req(i, "A_hex"), "A_hex"),
        _str(_req(i, "B_hex"), "B_hex"),
        _str(_req(i, "M_hex"), "M_hex"),
        _obj(_req(i, "proof"), "proof"),
    )
    return {"valid": True}


def op_roll_root(i: dict) -> dict:
    root, leaves = merkle.roll_root([_hex(x) for x in _list(_req(i, "voter_pks"), "voter_pks")])
    return {"root_hex": root.hex(), "leaf_hashes": [h.hex() for h in leaves]}


def op_manifest(i: dict) -> dict:
    m = _req(i, "manifest")
    manifest.validate(m, i.get("roll_size"))
    j, h = manifest.manifest_hash(m)
    return {"manifest_hash": h.hex(), "jcs_hex": j.hex()}


def _attempt(v: Any) -> int:
    if isinstance(v, str) and v.isascii() and v.isdigit():
        val = int(v)
    elif isinstance(v, int) and not isinstance(v, bool):
        val = v
    else:
        raise QVError("E_SCHEMA", "attempt must be a non-negative integer or decimal string")
    if not 0 <= val < (1 << 64):
        raise QVError("E_SCHEMA", "attempt out of uint64 range")
    return val


def op_ballot_encrypt(i: dict) -> dict:
    d = _obj(i)
    if "params" not in d:  # the ξ-derivation vector
        xi = ballot.derive_xi(
            _hex(_req(d, "ctx_hex")),
            _hex(_req(d, "voter_nonce_key_hex")),
            _hex(_req(d, "rho_hex")),
            _attempt(_req(d, "attempt")),
            _hex(_req(d, "selvec_digest_hex")),
        )
        return {"xi_hex": xi.hex()}
    p = _obj(d["params"], "params")
    ctx = _hex(_req(p, "ctx_hex", "params"))
    K = decode_hex(_str(_req(p, "K_hex", "params"), "K_hex"), non_identity=True)
    m = _obj(_req(p, "manifest", "params"), "manifest")
    pk = _hex(_req(d, "voter_pk_hex"), size=32)
    sk = _hex(_req(d, "voter_secret_hex"), size=32)
    supersedes = _str(_req(d, "supersedes"), "supersedes")
    _hex(supersedes, size=32)
    selections = _obj(_req(d, "selections"), "selections")
    xi = _hex(_req(d, "xi_hex"), size=64)
    if ed25519.public_key(sk) != pk:
        raise QVError("E_SCHEMA", "voter_secret does not match voter_pk")
    try:
        body = ballot.encrypt(m, K, ctx, pk, supersedes, selections, xi)
    except (KeyError, TypeError, ValueError) as exc:
        raise QVError("E_SCHEMA", f"malformed ballot encrypt input: {exc}") from exc
    code = ballot.ballot_code(ctx, body)
    return {
        "body_jcs_hex": qvjson.jcs(body).hex(),
        "ballot_code_hex": code.hex(),
        "binder_hex": ballot.binder_roll(ctx, pk).hex(),
        "cast_sig_hex": ed25519.sign(sk, ballot.sig_cast_msg(ctx, code)).hex(),
    }


def op_ballot_verify(i: dict) -> dict:
    p = _obj(_req(i, "params"), "params")
    m = _obj(_req(p, "manifest", "params"), "manifest")
    K = decode_hex(_str(_req(p, "K_hex", "params"), "K_hex"), non_identity=True)
    ctx = _hex(_req(p, "ctx_hex", "params"))
    roll = {_hex(x) for x in _list(_req(i, "roll"), "roll")}
    try:
        code = ballot.verify_envelope(m, K, ctx, roll, _req(i, "envelope"))
    except (KeyError, TypeError, ValueError) as exc:
        raise QVError("E_SCHEMA", f"malformed ballot verify input: {exc}") from exc
    return {"ballot_code_hex": code.hex()}


def op_benaloh(i: dict) -> dict:
    p = _obj(_req(i, "params"), "params")
    m = _obj(_req(p, "manifest", "params"), "manifest")
    K = decode_hex(_str(_req(p, "K_hex", "params"), "K_hex"), non_identity=True)
    ctx = _hex(_req(p, "ctx_hex", "params"))
    body = _obj(_req(i, "body"), "body")
    reveal = _obj(_req(i, "reveal"), "reveal")
    ballot.verify_spoil_reveal(m, K, ctx, body, reveal)
    return {"reproduced": True}


def op_private_audit(i: dict) -> dict:
    ballot._require_keys(i, {"params", "roll", "envelope", "reveal"}, what="private audit input")
    p = i["params"]
    ballot._require_keys(p, {"manifest", "K_hex", "ctx_hex"}, what="private audit params")
    if not all(hex_field(p[k], 32) for k in ("K_hex", "ctx_hex")):
        raise QVError("E_SCHEMA", "private audit K/ctx must be 32 bytes of lower-case hex")
    if not isinstance(i["roll"], list) or not all(hex_field(pk, 32) for pk in i["roll"]):
        raise QVError("E_SCHEMA", "private audit roll must contain 32-byte lower-case keys")
    manifest.validate(p["manifest"], len(i["roll"]))
    code = ballot.verify_private_audit(
        p["manifest"], decode_hex(p["K_hex"], non_identity=True), bytes.fromhex(p["ctx_hex"]),
        {bytes.fromhex(pk) for pk in i["roll"]}, i["envelope"], i["reveal"],
    )
    return {"audited": True, "ballot_code_hex": code.hex()}


def op_rules(i: dict) -> dict:
    quorum = _req(i, "manifest_quorum")
    if quorum is not None and not isinstance(quorum, dict):
        raise QVError("E_SCHEMA", "manifest_quorum must be an object or null")
    contest = _obj(_req(i, "contest"), "contest")
    counts = _obj(_req(i, "counts"), "counts")
    if any(not isinstance(k, str) or type(v) is not int or v < 0 for k, v in counts.items()):
        raise QVError("E_SCHEMA", "counts must map strings to non-negative integers")
    participation = _int_range(_req(i, "participation"), 0, (1 << 53) - 1, "participation")
    roll_size = _int_range(_req(i, "roll_size"), 0, (1 << 53) - 1, "roll_size")
    try:
        return {"result": rules.evaluate(quorum, contest, counts, participation, roll_size)}
    except (KeyError, TypeError, ValueError) as exc:
        raise QVError("E_SCHEMA", f"malformed rules input: {exc}") from exc


def op_dkg(i: dict) -> dict:
    mh = _hex(_req(i, "manifest_hash_hex"), size=32)
    n = _int_range(_req(i, "n"), 1, 32, "n")
    t = _int_range(_req(i, "t"), 1, n, "t")
    markers = _obj(_req(i, "markers"), "markers")
    records = _obj(_req(i, "records"), "records")
    suite = SUITE.decode("ascii")
    for kind in ("commits", "dealings", "shares", "complaints"):
        items = records.get(kind, [])
        if not isinstance(items, list):
            raise QVError("E_SCHEMA", f"records.{kind} must be a list")
        for rec in items:
            if not isinstance(rec, dict) or not isinstance(rec.get("body"), dict):
                raise QVError("E_SCHEMA", f"malformed record in {kind}")
            proto = rec["body"].get("proto")
            if not isinstance(proto, str):
                raise QVError("E_SCHEMA", f"missing or non-string proto in {kind}")
            if proto != suite:
                raise QVError("E_VERSION", f"unknown protocol suite {proto!r} in {kind}")
    r = dkg.adjudicate(mh, n, t, markers, records)
    return {
        "Q": r["Q"], "qmask": r["qmask"], "K_hex": r["K"].hex(), "ctx_hex": r["ctx"].hex(),
        "Y_hex": {str(j): y.hex() for j, y in r["Y"].items()},
    }


OPS: dict[str, Callable[[dict], dict]] = {
    "hash.sha256": op_sha256,
    "hash.sha512": op_sha512,
    "hash.tagged": op_tagged,
    "enc.canon_json": op_canon_json,
    "ed25519.sign": op_ed25519_sign,
    "ed25519.verify": op_ed25519_verify,
    "ristretto.decode": op_ristretto_decode,
    "ristretto.encode_base_mul": op_base_mul,
    "scalar.decode": op_scalar_decode,
    "pok.verify": op_pok_verify,
    "cp.verify_dh": op_dh_verify,
    "cds.verify": op_cds_verify,
    "limit.verify": op_limit_verify,
    "tally.partial_verify": op_partial_verify,
    "roll.merkle_root": op_roll_root,
    "manifest.validate_hash": op_manifest,
    "ballot.encrypt": op_ballot_encrypt,
    "ballot.verify": op_ballot_verify,
    "benaloh.verify_spoiled": op_benaloh,
    "benaloh.private_audit": op_private_audit,
    "rules.evaluate": op_rules,
    "dkg.adjudicate": op_dkg,
}


def run_op(op: str, inp: dict) -> dict:
    """Run one op. Returns {"ok": True, "output": ...} or {"ok": False, "error": code}."""
    fn = OPS[op]
    try:
        return {"ok": True, "output": fn(inp)}
    except QVError as e:
        return {"ok": False, "error": e.code, "detail": e.detail}
