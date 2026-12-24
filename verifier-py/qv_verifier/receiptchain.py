"""Voter-side receipt chain, the recorded-as-cast check run after close.

Sources: QV-05 §4.3 and G-V2, QV-18 §7-§9 (receipt, consistency, witness rules),
protocol NOTES X-27..X-30. This judges one voter's evidence against heads the
caller supplies; it is not an election verdict.
"""
from __future__ import annotations

import base64
import hashlib
from typing import Any

from . import merkle
from .errors import QVError
from .logcheck import _witness_policy
from .logwire import b64_decode, decode_header, key_id, parse_checkpoint, parse_receipt, witness_observations
from .recordfields import hex_field

MAX_MERGE_DELAY_S = 30


def _origin(manifest: dict) -> str:
    raw = bytes.fromhex(manifest['election_id'])
    origin = 'quietvote/v1/' + base64.b32encode(raw).decode('ascii').lower().rstrip('=')
    if hashlib.sha256(origin.encode()).hexdigest() != manifest['bb']['log_id']:
        raise QVError('E_LOG_BINDING', 'bb.log_id does not bind the log origin')
    return origin


class _Policy:
    """Collects witness trust-list findings; any finding refuses the chain."""

    def __init__(self) -> None:
        self.notes: list[str] = []

    def add(self, _check: str, code: str, _fatal: bool, detail: str) -> None:
        raise QVError(code, detail)


def _witnessed(manifest: dict, first: dict, latest: dict, supplied: Any) -> bool:
    quorum = manifest['bb']['witness_quorum']
    if type(quorum) is not int or quorum < 0:
        raise QVError('E_LOG_WITNESS', 'invalid manifest witness quorum')
    if quorum == 0:
        return False
    witnesses = _witness_policy(manifest, {'witnesses': [] if supplied is None else supplied}, _Policy())
    if len(witnesses) < quorum:
        raise QVError('E_LOG_WITNESS', 'witness quorum cannot be met with trusted keys')
    old = witness_observations(first, witnesses)
    new = witness_observations(latest, witnesses)
    # X-29: a witness whose time decreases as the tree grows counts for nothing.
    counted = [key for key, times in new.items()
               if not (latest['size'] > first['size'] and key in old and min(times) < max(old[key]))]
    if len(counted) < quorum:
        raise QVError('E_LOG_WITNESS', 'later tree head lacks witness quorum (split view not excluded)')
    return True


def _chain(manifest: dict, receipt: Any, latest: Any, consistency: Any, header: Any,
           voter: Any, witnesses: Any) -> dict:
    origin = _origin(manifest)
    log_pk = bytes.fromhex(manifest['bb']['log_pk'])
    promise = parse_receipt(receipt, log_pk, origin)
    if promise['checkpoint_deadline'] != promise['sequenced_at'] + MAX_MERGE_DELAY_S:
        raise QVError('E_LOG_RECEIPT', 'receipt deadline is not sequenced_at + 30 s')
    inclusion = promise.get('inclusion')
    if (not isinstance(inclusion, dict) or set(inclusion) != {'tree_size', 'path', 'checkpoint_note'}
            or not isinstance(inclusion['path'], list) or len(inclusion['path']) > 64):
        raise QVError('E_LOG_RECEIPT', 'receipt carries no well-formed inclusion proof')
    try:
        first = parse_checkpoint(inclusion['checkpoint_note'], log_pk, origin)
        path = [b64_decode(p, 32) for p in inclusion['path']]
    except QVError as exc:
        raise QVError('E_LOG_RECEIPT', f'receipt tree head or proof: {exc.detail}') from exc
    seq, leaf = promise['seq'], promise['leaf']
    if (type(inclusion['tree_size']) is not int or first['size'] != inclusion['tree_size']
            or not merkle.verify_inclusion(leaf, seq, first['size'], path, first['root'])):
        raise QVError('E_LOG_RECEIPT', 'receipt inclusion proof does not verify')
    if header is None:
        if voter is not None:
            raise QVError('E_LOG_RECEIPT_CLASH', 'voter binding needs the entry header')
    else:
        if not isinstance(header, bytes) or merkle.leaf_hash(header) != leaf:
            raise QVError('E_LOG_RECEIPT_CLASH', 'receipt leaf is not this entry')
        try:
            decoded = decode_header(header)
        except QVError as exc:
            raise QVError('E_LOG_RECEIPT_CLASH', 'entry header is invalid') from exc
        if decoded['origin'] != origin:
            raise QVError('E_LOG_RECEIPT_CLASH', 'entry header belongs to another log')
        if voter is not None and (not hex_field(voter, 32) or decoded['author'] != key_id(bytes.fromhex(voter))):
            raise QVError('E_LOG_RECEIPT_CLASH', 'entry author is not this voter')
    head = parse_checkpoint(latest, log_pk, origin)
    if head['size'] < first['size']:
        raise QVError('E_LOG_ROLLBACK', 'later tree head is smaller than the receipt head')
    try:
        if not isinstance(consistency, list) or len(consistency) > 64:
            raise QVError('E_LOG_FORK', 'consistency proof must be a bounded array')
        proof = [b64_decode(p, 32) for p in consistency]
    except QVError as exc:
        raise QVError('E_LOG_FORK', 'consistency proof is malformed') from exc
    if not merkle.verify_consistency(first['size'], head['size'], first['root'], head['root'], proof):
        raise QVError('E_LOG_FORK', 'later tree head is not an extension of the receipt head')
    return {'seq': seq, 'size': head['size'], 'witnessed': _witnessed(manifest, first, head, witnesses)}


def verify_receipt_chain(manifest: dict, receipt: Any, latest: str, consistency: list[str], *,
                         header: bytes | None = None, voter: str | None = None,
                         witnesses: list[dict] | None = None) -> dict:
    """Return ``{seq, size, witnessed}`` or raise ``QVError``; nothing is partial.

    ``manifest`` is the manifest *body* the voter already checked against the
    out-of-band hash; this function does not authenticate it. ``header`` is the
    voter's own entry header kept at submission, ``latest`` a later log-signed
    head and ``consistency`` the RFC 9162 proof (base64) from the receipt head.
    ``witnessed`` is False only when the manifest requires no witnesses.
    ``witnesses`` is consulted only when the manifest lists none.
    """
    try:
        return _chain(manifest, receipt, latest, consistency, header, voter, witnesses)
    except (KeyError, TypeError, ValueError, AttributeError, OverflowError) as exc:
        raise QVError('E_LOG_RECEIPT', 'receipt chain input is malformed') from exc
