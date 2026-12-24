"""Programmatic entry to the verifier: ``verify_path``, ``verify_bytes``, and ``capabilities``.

Experimental and unaudited; not for real elections. ``verify_path`` is the same
code path as the CLI ``verify`` command.
"""
from __future__ import annotations

from collections.abc import Sequence
import os
from os import PathLike
from pathlib import Path
import stat
from typing import Any

from . import IMPL_NAME, __version__
from .archive import load_archive, load_archive_bytes
from .election import verify_bundle
from .errors import QVError
from .logio import MAX_JSON_BYTES, parse_json
from .ops import OPS
from .recordfields import hex_field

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


def _validate_manifest_hash(value: str | None) -> str | None:
    if value is None:
        return None
    if not hex_field(value, 32):
        raise UsageError('--manifest-hash must be 64 lower-case hex digits')
    return value


def _validate_extra_author_keys(keys: Sequence[str]) -> list[str]:
    if isinstance(keys, (str, bytes)):
        raise UsageError('extra_author_keys must be a sequence of 64 lower-case hex keys')
    key_list = list(keys)
    if len(key_list) > 32 or any(not hex_field(k, 32) for k in key_list):
        raise UsageError('at most 32 --extra-author-key values, each 64 lower-case hex digits')
    return key_list


def _load_json_regular(path: Path) -> Any:
    """Read a bounded regular JSON file without following symlinks or blocking on FIFOs."""
    nofollow = getattr(os, 'O_NOFOLLOW', 0)
    if not nofollow and stat.S_ISLNK(os.lstat(path).st_mode):
        raise OSError('refusing symbolic link input')
    flags = os.O_RDONLY | getattr(os, 'O_NONBLOCK', 0) | nofollow | getattr(os, 'O_BINARY', 0)
    with os.fdopen(os.open(path, flags), 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise QVError('E_PARSE', 'input must be a regular file')
        if info.st_size > MAX_JSON_BYTES:
            raise QVError('E_PARSE', f'JSON exceeds {MAX_JSON_BYTES} byte input limit')
        raw = stream.read(MAX_JSON_BYTES + 1)
    return parse_json(raw)


def _is_ustar(raw: bytes) -> bool:
    return len(raw) >= 265 and raw[0] not in (0x7B, 9, 10, 13, 32) and raw[257:265] == b'ustar\x0000'


def _verify_loaded(
    bundle: Any,
    *,
    board_doc: Any = None,
    receipts_doc: Any = None,
    observed_doc: Any = None,
    witnesses_doc: Any = None,
    extra_author_keys: list[str],
    allow_no_log: bool,
    pinned_manifest_hash: str | None,
) -> dict:
    if not isinstance(bundle, dict):
        raise QVError('E_SCHEMA', 'election bundle must be an object')
    log = None
    if board_doc is not None or 'board' in bundle:
        log = {'board': board_doc if board_doc is not None else bundle['board']}
        for name, doc in (('receipts', receipts_doc), ('observed', observed_doc), ('witnesses', witnesses_doc)):
            if doc is not None:
                log[name] = doc
        if extra_author_keys:
            log['extraAuthorKeys'] = extra_author_keys
    elif any(doc is not None for doc in (receipts_doc, observed_doc, witnesses_doc)) or extra_author_keys:
        raise UsageError('log evidence options require --board or a bundled board export')
    return verify_bundle(
        bundle,
        log=log,
        allow_no_log=allow_no_log,
        pinned_manifest_hash=pinned_manifest_hash,
    )


def verify_path(path: FilePath, *, board: FilePath | None = None, receipts: FilePath | None = None,
                observed: FilePath | None = None, witnesses: FilePath | None = None,
                extra_author_keys: Sequence[str] = (), allow_no_log: bool = False,
                pinned_manifest_hash: str | None = None) -> dict:
    """Verify a JSON election bundle or ``.qvb`` archive and return the report.

    Read ``report["verdict"]``: PASS, FAIL or INCOMPLETE. ``allow_no_log`` is the
    explicit content-only scope; only the literal ``True`` enables it. Input that
    cannot be verified at all raises ``QVError`` or ``OSError``, and a capability
    this verifier lacks raises ``NotImplementedOp``.
    """
    pin = _validate_manifest_hash(pinned_manifest_hash)
    extra = _validate_extra_author_keys(extra_author_keys)
    path = Path(path)
    if path.suffix.lower() == '.qvb':
        if board is not None:
            raise UsageError('a .qvb contains its own board; --board cannot replace archive evidence')
        bundle = load_archive(path)
    else:
        bundle = _load_json_regular(path)
    board_doc = _load_json_regular(Path(board)) if board is not None else None
    receipts_doc = _load_json_regular(Path(receipts)) if receipts is not None else None
    observed_doc = _load_json_regular(Path(observed)) if observed is not None else None
    witnesses_doc = _load_json_regular(Path(witnesses)) if witnesses is not None else None
    return _verify_loaded(
        bundle,
        board_doc=board_doc,
        receipts_doc=receipts_doc,
        observed_doc=observed_doc,
        witnesses_doc=witnesses_doc,
        extra_author_keys=extra,
        allow_no_log=allow_no_log,
        pinned_manifest_hash=pin,
    )


def verify_bytes(data: bytes, *, board: bytes | dict | None = None, receipts: bytes | list | None = None,
                 observed: bytes | list | None = None, witnesses: bytes | list | None = None,
                 extra_author_keys: Sequence[str] = (), allow_no_log: bool = False,
                 pinned_manifest_hash: str | None = None, is_archive: bool | None = None) -> dict:
    """Verify an in-memory JSON election bundle or ``.qvb`` archive without filesystem access."""
    pin = _validate_manifest_hash(pinned_manifest_hash)
    extra = _validate_extra_author_keys(extra_author_keys)
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise QVError('E_PARSE', 'bundle input must be bytes')
    raw = bytes(data)
    archive_input = _is_ustar(raw) if is_archive is None else bool(is_archive)
    if archive_input:
        if board is not None:
            raise UsageError('a .qvb contains its own board; board cannot replace archive evidence')
        bundle = load_archive_bytes(raw)
    else:
        bundle = parse_json(raw)

    def _decode_opt(src: Any) -> Any:
        if src is None:
            return None
        if isinstance(src, (bytes, bytearray, memoryview)):
            return parse_json(bytes(src))
        return src

    return _verify_loaded(
        bundle,
        board_doc=_decode_opt(board),
        receipts_doc=_decode_opt(receipts),
        observed_doc=_decode_opt(observed),
        witnesses_doc=_decode_opt(witnesses),
        extra_author_keys=extra,
        allow_no_log=allow_no_log,
        pinned_manifest_hash=pin,
    )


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
