"""Verify an exported election offline. Usage: PYTHONPATH=verifier-py python3 verify_export.py <export.json|archive.qvb>

Exit: 0 PASS, 1 FAIL, 2 usage, 3 INCOMPLETE, 4 could not verify.
"""
import sys

from qv_verifier.api import verify_path

if len(sys.argv) != 2:
    sys.exit(2)
print('EXPERIMENTAL AND UNAUDITED: not for real or binding elections')
try:
    report = verify_path(sys.argv[1])
except Exception as exc:  # any refusal or unreadable input is "not verified"
    print(f'could not verify: {type(exc).__name__}', file=sys.stderr)
    sys.exit(4)
print(f"verdict: {report['verdict']}")
for code in report['codes']:
    print(f'finding: {code!r}')
print('The election identity was not pinned: compare it with a source you trust.')
sys.exit({'PASS': 0, 'FAIL': 1}.get(report['verdict'], 3))
