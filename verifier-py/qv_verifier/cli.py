"""Command-line interface."""

from __future__ import annotations

import argparse
import json
import sys

from . import IMPL_NAME, __version__
from .api import UsageError, capabilities, verify_path
from .recordfields import hex_field
from .runner import main_vectors
from .errors import NotImplementedOp, QVError


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog="qv_verifier",
        description=f"{IMPL_NAME} {__version__}: independent QuietVote verifier "
        "(SKELETON, unaudited, not for real elections)",
    )
    ap.add_argument(
        "--version",
        action="version",
        version=f"{IMPL_NAME} {__version__} (experimental, unaudited; not for real elections)",
    )
    sub = ap.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("vectors", help="run a QV-34 vector tree (e.g. test-vectors/v1)")
    v.add_argument("dir")
    v.add_argument("--quiet", action="store_true", help="print only non-PASS lines")
    v.add_argument("--report", metavar="FILE", help="also write a JSON report to FILE")
    adapter = sub.add_parser('adapter', help='serve the QV-34 offline JSON Lines adapter')
    adapter.add_argument('--tree', required=True, help='explicit root for relative artifact paths')
    adapter.add_argument('--content-only', action='store_true', help='explicitly scope election operations to content verification for corpus comparison')
    governance = sub.add_parser('governance', help='verify the isolated signed-rule history profile')
    governance_commands = governance.add_subparsers(dest='governance_cmd', required=True)
    rules = governance_commands.add_parser('verify', help='verify pinned rule history; this is not an election verdict')
    rules.add_argument('export')
    rules.add_argument('--identity-key', required=True, help='independently obtained group identity public key (lowercase hex)')
    rules.add_argument('--genesis-hash', required=True, help='independently obtained founding rule hash (lowercase hex)')
    verify = sub.add_parser('verify', help='verify an election JSON bundle or reference-server .qvb archive')
    verify.add_argument('bundle')
    verify.add_argument('--manifest-hash', metavar='HEX', help='independently obtained manifest hash (64 lower-case hex digits)')
    verify.add_argument('--content-only', action='store_true', help='explicitly permit a scoped PASS without witnessed log integrity; supplied evidence is still checked')
    verify.add_argument('--board', help='board JSON export (qv-bundle/v1)')
    verify.add_argument('--receipts', help='JSON array of receipt samples')
    verify.add_argument('--observed', help='JSON array of previously observed checkpoint notes')
    verify.add_argument('--witnesses', help='JSON array of trusted {name,pk} keys when absent from manifest')
    verify.add_argument('--extra-author-key', action='append', default=[], help='additional Ed25519 author key hex (up to 32, 64 lower-case hex digits)')
    sub.add_parser('capabilities', help='list implemented operations and named unsupported features')
    args = ap.parse_args(argv)
    if args.cmd == "vectors":
        return main_vectors(args.dir, quiet=args.quiet, report_path=args.report)
    if args.cmd == 'capabilities':
        print(json.dumps(capabilities(), indent=2))
        return 0
    if args.cmd == 'adapter':
        from .adapter import main_adapter
        return main_adapter(args.tree, content_only=args.content_only)
    if args.cmd == 'governance':
        from .governance import RulesError, read_export, verify_group_rules_json
        try:
            report = verify_group_rules_json(read_export(args.export), identity_key=args.identity_key,
                                             genesis_rules_hash=args.genesis_hash)
        except RulesError as exc:
            report = {'scope': 'signed-group-rules', 'status': 'INVALID', 'versions': 0,
                      'pending_ratifications': [], 'errors': [{'code': exc.code, 'message': str(exc)}]}
        except (OSError, ValueError):
            print(json.dumps({'status': 'ERROR', 'error': 'E_IO',
                              'detail': 'cannot read bounded regular governance input'}), file=sys.stderr)
            return 2
        print(json.dumps(report, indent=2))
        return {'VERIFIED': 0, 'INVALID': 1, 'INCOMPLETE': 3}[report['status']]
    if args.cmd == 'verify':
        if args.manifest_hash is not None and not hex_field(args.manifest_hash, 32):
            ap.error('--manifest-hash must be 64 lower-case hex digits')
        if len(args.extra_author_key) > 32 or any(not hex_field(k, 32) for k in args.extra_author_key):
            ap.error('at most 32 --extra-author-key values, each 64 lower-case hex digits')
        try:
            report = verify_path(args.bundle, board=args.board, receipts=args.receipts,
                                 observed=args.observed, witnesses=args.witnesses,
                                 extra_author_keys=args.extra_author_key, allow_no_log=args.content_only,
                                 pinned_manifest_hash=args.manifest_hash)
        except UsageError as exc:
            ap.error(str(exc))
        except NotImplementedOp as exc:
            print(json.dumps({'status': 'NOT-IMPLEMENTED', 'detail': str(exc)}))
            return 3
        except (OSError, QVError, KeyError, TypeError, ValueError, RecursionError) as exc:
            print(json.dumps({'status': 'ERROR', 'error': getattr(exc, 'code', 'E_PARSE'), 'detail': str(exc)}), file=sys.stderr)
            return 2
        print(json.dumps(report, indent=2))
        return {'PASS': 0, 'FAIL': 1, 'INCOMPLETE': 3}[report['verdict']]
    return 2
