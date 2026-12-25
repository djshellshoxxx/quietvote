// QV-09-REQ-002 (endpoint tables): openapi.json against the "Method & path" tables of docs/09. Every difference is listed here
// with its reason; a new, removed or renamed endpoint on either side fails until it is documented or reviewed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const DOC = readFileSync(new URL('../../../docs/09-api-data-contracts.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const API = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8')) as { paths: Record<string, Record<string, unknown>> };

const anonymous = (path: string): string => path.replace(/\{[^}]*\}/g, '{}');

/** "METHOD /full/path" for every row of every endpoint table. Paths in §8 are relative to the election's log. */
function documented(): Set<string> {
  const out = new Set<string>();
  let section = '';
  let inTable = false;
  for (const line of DOC.split('\n')) {
    const heading = /^## (\d+)\./.exec(line);
    if (heading) section = heading[1]!;
    if (line.startsWith('| Method & path |')) inTable = true;
    else if (!line.startsWith('|')) inTable = false;
    else if (inTable && !line.startsWith('|---')) {
      let previous = '';
      for (const [, text] of line.split('|')[1]!.matchAll(/`([^`]+)`/g)) {
        const m = /^(GET|POST|PUT|PATCH|DELETE)(?: (\S+))?$/.exec(text!);
        if (!m) continue;
        let path = m[2] ?? previous;
        if (path.startsWith('…')) path = previous + path.slice(1);
        else if (!/^\/(api\/v1\/|healthz$|readyz$)/.test(path)) path = (section === '8' ? '/api/v1/elections/{id}/log' : '/api/v1') + path;
        previous = path;
        out.add(`${m[1]} ${anonymous(path)}`);
      }
    }
  }
  return out;
}

/** In the tables, not served. */
const DOCUMENTED_ONLY: Record<string, string> = {
  'DELETE /api/v1/auth/session': 'no sessions: every management request is signed',
  'POST /api/v1/auth/challenge': 'no sessions: every management request is signed',
  'POST /api/v1/auth/session': 'no sessions: every management request is signed',
  'GET /api/v1/elections/{}/log/bundle': 'documented alias of export.qvb; the alias is not served',
  'PATCH /api/v1/elections/{}/voters/{}': 'voter approval is not implemented',
  'PATCH /api/v1/orgs/{}': 'organization rename is not implemented',
  'POST /api/v1/elections/{}/trustee-invites': 'trustee invitations are not implemented',
  'POST /api/v1/elections/{}/trustees/{}/redeem': 'trustee invitations are not implemented',
};

/** Served, not in any table. */
const SERVED_ONLY: Record<string, string> = {
  'GET /api/v1/elections/{}/events': 'described in §9 prose, which has no table',
  'GET /api/v1/elections/{}/export.json': '§10 prose (reference server behaviour), not in its table',
  'GET /api/v1/elections/{}/log/evidence': '§10 prose (gossip), not in a table',
  'GET /api/v1/elections/{}/ceremony/inbox/{}': 'undocumented in docs/09',
  'GET /api/v1/elections/{}/registration-migration': 'undocumented in docs/09',
  'GET /api/v1/elections/{}/spoil-shares': 'trustee spoil shares (QV-ADR-020), undocumented in docs/09',
  'POST /api/v1/elections/{}/spoil-shares': 'trustee spoil shares (QV-ADR-020), undocumented in docs/09',
  'GET /api/v1/elections/{}/tally/draft': 'undocumented in docs/09',
  'GET /.well-known/quietvote/privacy': 'log policy (QV-26-REQ-050), described in docs/26 section 6',
  'GET /health/live': 'QV-31 §5',
  'GET /health/ready': 'QV-31 §5',
  'GET /health/integrity': 'QV-31 §5',
  'GET /status': 'QV-31 §5 and QV-29 §9',
};

test('openapi.json and the docs/09 endpoint tables differ only as reviewed', () => {
  const served = new Set(Object.entries(API.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${anonymous(p)}`)));
  const doc = documented();
  assert.ok(doc.size > 50, 'the tables were parsed');
  assert.deepEqual([...doc].filter((e) => !served.has(e)).sort(), Object.keys(DOCUMENTED_ONLY).sort(), 'documented but not served');
  assert.deepEqual([...served].filter((e) => !doc.has(e)).sort(), Object.keys(SERVED_ONLY).sort(), 'served but not documented');
});
