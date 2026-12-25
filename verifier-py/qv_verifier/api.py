"""Programmatic entry to the verifier: ``verify_path`` and ``capabilities``.

Experimental and unaudited; not for real elections. ``verify_path`` is the same
code path as the CLI ``verify`` command.
"""
from __future__ import annotations

from collections.abc import Sequence
from os import PathLike
from pathlib import Path

from . import IMPL_NAME, __version__
from .archive import load_archive
from .election import verify_bundle
from .errors import QVError
from .logio import load_json
from .ops import OPS

FilePath = str | PathLike[str]
ELECTION_OPERATIONS = ('log.verify_election', 'verify.election', 'verify.mutation')
# Named limits. ``refusal`` is what a caller observes; "none" means no such operation exists.
UNSUPPORTED = (
    ('manifest.spoil_trustee_decrypt=true', 'E_UNSUPPORTED', 'trustee-decryption spoil mode (QV-16 §5.13.4, PY-01)'),
    ('ristretto255 one-way map / hash-to-group', 'none', 'not implemented'),
    ('control effects (QV-05 V13)', 'none', 'authenticated notices are reported, never applied'),
    ('ML-DSA-44 witness cosignatures', 'none', 'such signatures never count towards a quorum'),
    ('compressed .qvb transport wrappers', 'E_ARCHIVE', 'only the uncompressed tar is read'),
    ('governed-election ratification', 'INCOMPLETE', 'the governance command checks rule history only'),
)


class UsageError(ValueError):
    """The requested combination of inputs is not meaningful."""


def verify_path(path: FilePath, *, board: FilePath | None = None, receipts: FilePath | None = None,
                observed: FilePath | None = None, witnesses: FilePath | None = None,
                extra_author_keys: Sequence[str] = (), allow_no_log: bool = False) -> dict:
    """Verify a JSON election bundle or ``.qvb`` archive and return the report.

    Read ``report["verdict"]``: PASS, FAIL or INCOMPLETE. ``allow_no_log`` is the
    explicit content-only scope; only the literal ``True`` enables it. Input that
    cannot be verified at all raises ``QVError`` or ``OSError``, and a capability
    this verifier lacks raises ``NotImplementedOp``.
    """
    path = Path(path)
    if path.suffix.lower() == '.qvb':
        if board is not None:
            raise UsageError('a .qvb contains its own board; --board cannot replace archive evidence')
        bundle = load_archive(path)
    else:
        bundle = load_json(path)
    if not isinstance(bundle, dict):
        raise QVError('E_SCHEMA', 'election bundle must be an object')
    log = None
    if board is not None or 'board' in bundle:
        log = {'board': load_json(Path(board)) if board is not None else bundle['board']}
        for name, source in (('receipts', receipts), ('observed', observed), ('witnesses', witnesses)):
            if source is not None:
                log[name] = load_json(Path(source))
        if extra_author_keys:
            log['extraAuthorKeys'] = list(extra_author_keys)
    elif any(source is not None for source in (receipts, observed, witnesses)) or extra_author_keys:
        raise UsageError('log evidence options require --board or a bundled board export')
    return verify_bundle(bundle, log=log, allow_no_log=allow_no_log)


def capabilities() -> dict:
    """Operations from the dispatch table, plus the features that are refused or absent."""
    return {
        'implementation': IMPL_NAME,
        'version': __version__,
        'status': 'experimental, unaudited; not for real elections',
        'operations': sorted([*OPS, *ELECTION_OPERATIONS]),
        'inputs': ['election JSON bundle', 'uncompressed reference-server .qvb archive'],
        'unsupported': [{'feature': f, 'refusal': r, 'detail': d} for f, r, d in UNSUPPORTED],
    }
