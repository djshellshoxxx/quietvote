"""Check my receipt against an exported election. Usage: PYTHONPATH=verifier-py python3 check_receipt.py <export> <receipts.json>

receipts.json: [{"receipt": {...}, "voter": "<your public key hex>"}]. Exit: 0 PASS, 1 FAIL, 2 usage, 3 INCOMPLETE,
4 could not verify.
"""
import json
import sys

from qv_verifier.api import verify_path

if len(sys.argv) != 3:
    sys.exit(2)
print('EXPERIMENTAL AND UNAUDITED: not for real or binding elections')
try:
    with open(sys.argv[2], encoding='utf-8') as handle:
        claims = json.load(handle)
    if not isinstance(claims, list) or not claims:
        raise ValueError('no receipts')
    report = verify_path(sys.argv[1], receipts=sys.argv[2])
    receipt, verdict = report['checks']['chk.receipts.sample'], report['verdict']
    if not isinstance(receipt, str) or not isinstance(verdict, str):
        raise ValueError('malformed verifier report')
except Exception as exc:  # any refusal or unreadable input is "not verified"
    print(f'could not verify: {type(exc).__name__}', file=sys.stderr)
    sys.exit(4)
print(f'receipt check: {receipt}; election verdict: {verdict}')
print('A passing receipt shows inclusion in this export only, not the final count or freshness.')
if 'fail' in (receipt, verdict.lower()):
    sys.exit(1)
sys.exit(0 if (receipt, verdict) == ('pass', 'PASS') else 3)
