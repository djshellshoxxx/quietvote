"""Verify an exported election offline. Usage: verify_export.py [--manifest-hash <64-hex>] <export.json|archive.qvb>
Exit: 0 PASS, 1 FAIL, 2 usage, 3 INCOMPLETE, 4 could not verify.
"""
import json
import sys
from qv_verifier.api import verify_path

def _read_manifest_hash(path: str) -> object:
    with open(path, 'rb') as handle:
        raw = handle.read()
    if not path.lower().endswith('.qvb'):
        return json.loads(raw).get('manifest_hash')
    pos = 0
    while pos + 512 <= len(raw) and any(raw[pos:pos + 512]):
        size = int(raw[pos + 124:pos + 136].rstrip(b'\0 ').lstrip(b' '), 8)
        if raw[pos:pos + 100].rstrip(b'\0') == b'election.json':
            return json.loads(raw[pos + 512:pos + 512 + size]).get('manifest_hash')
        pos += 512 + ((size + 511) & ~511)

args = sys.argv[1:]
pin = args.pop(args.index('--manifest-hash') + 1) if '--manifest-hash' in args and args.index('--manifest-hash') + 1 < len(args) else None
if pin is not None:
    args.remove('--manifest-hash')
if len(args) != 1 or args[0].startswith('-') or (pin is not None and (len(pin) != 64 or not set(pin) <= set('0123456789abcdef'))):
    sys.exit(2)
print('EXPERIMENTAL AND UNAUDITED: not for real or binding elections')
try:
    report = verify_path(args[0])
    verdict, codes = report['verdict'], list(report['codes'])
    if not isinstance(verdict, str):
        raise ValueError('malformed verifier report')
    if pin is not None and (report.get('manifest_hash') or _read_manifest_hash(args[0])) != pin:
        verdict, codes = 'FAIL', sorted({*codes, 'E_MANIFEST_HASH'})
except Exception as exc:  # any refusal or unreadable input is "not verified"
    print(f'could not verify: {type(exc).__name__}', file=sys.stderr)
    sys.exit(4)
print(f'verdict: {verdict}\n' + ''.join(f'finding: {c!r}\n' for c in codes) +
      (f'manifest hash pinned: {pin}' if pin else 'The election identity was not pinned: compare it with a source you trust.'))
sys.exit({'PASS': 0, 'FAIL': 1}.get(verdict, 3))
