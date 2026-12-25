// SPDX-License-Identifier: AGPL-3.0-or-later
// QV-18-REQ-027: compare the server's latest checkpoint with what witnesses (§9.5 step 2) and mirrors named by the caller
// show for the same log. Nothing is contacted unless named. Silence or an unverifiable answer is never a pass.
import { b64, parseCheckpoint, unb64, verifyConsistency, verifyLogSignature, type Checkpoint } from '@quietvote/board';
import { bytesToHex, hexToBytes, parseQvJson, sha256 } from '@quietvote/crypto';
import { logOrigin, witnessedHeads } from '@quietvote/protocol';
import { FailError, InputError, UsageError, needFlag } from './args.ts';
import { isHex, printJson } from './common.ts';
import { args, electionPath, request } from './cmd-online.ts';
import { deploymentBase } from './cmd-verify-client.ts';
import { receiptLogKey } from './receipt-check.ts';
import { writePrivateFileSync } from './private-files.ts';
import { EXIT, type Io } from './io.ts';

const MAX_PEER_ANSWER = 16 * 1024;
const MAX_PEERS = 16;

interface Peer { name: string; url: string; witnessKey?: Uint8Array }
type Result = 'consistent' | 'fork' | 'rollback' | 'inconsistent' | 'no_answer' | 'unverified' | 'no_proof';
interface Head { note: string; cp: Checkpoint }
interface Divergence { kind: 'fork' | 'rollback' | 'inconsistent'; notes: [string, string]; proof?: { old_size: number; new_size: number; path: string[] } }

function peers(p: ReturnType<typeof args>, id: string, origin: string): Peer[] {
  const out: Peer[] = p.all('witness').map((spec) => {
    const [name, key, url, ...rest] = spec.split(',');
    if (!name || !key || !isHex(key, 32) || !url || rest.length) throw new UsageError('--witness must be NAME,PUBLIC-KEY-HEX,URL');
    return { name, witnessKey: hexToBytes(key, 32), url: new URL(`${bytesToHex(sha256(new TextEncoder().encode(origin)))}/checkpoint`, deploymentBase(url)).href };
  });
  out.push(...p.all('mirror').map((url) => ({ name: url, url: new URL(`api/v1/elections/${id}/log/checkpoint`, deploymentBase(url)).href })));
  if (out.length === 0) throw new UsageError('name at least one --witness or --mirror; nothing is contacted by default');
  if (out.length > MAX_PEERS) throw new UsageError(`at most ${MAX_PEERS} witnesses and mirrors`);
  return out;
}

/** A bounded GET: no redirects, credentials or retries. A witness answers with a note, a mirror with a note or `{note}`. */
async function peerNote(url: string, timeoutMs: number): Promise<string | undefined> {
  try {
    const r = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs), headers: { connection: 'close' } });
    if (r.status !== 200 || !r.body) { await r.body?.cancel(); return undefined; }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += chunk.byteLength) > MAX_PEER_ANSWER) return undefined;
      chunks.push(chunk);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    if (!text.startsWith('{')) return text;
    const note = (JSON.parse(text) as { note?: unknown }).note;
    return typeof note === 'string' ? note : undefined;
  } catch { return undefined; }
}

export async function cmdOnlineCrossCheck(argv: string[], io: Io): Promise<number> {
  const p = args(argv, { id: 'value', witness: 'multi', mirror: 'multi', out: 'value', 'log-key': 'value', 'read-key-file': 'value' });
  const path = electionPath(p), id = needFlag(p, 'id'), origin = logOrigin({ election_id: id });
  const logKey = receiptLogKey(needFlag(p, 'log-key'));
  const named = peers(p, id, origin);
  const timeoutMs = Number(p.get('timeout-ms') ?? '20000');
  const signed = (note: string): Head | undefined => {
    const r = parseCheckpoint(note);
    return r.ok && r.value.origin === origin && verifyLogSignature(r.value, logKey) ? { note, cp: r.value } : undefined;
  };
  const serverJson = async (query: string): Promise<Record<string, unknown>> => {
    const bytes = await request(p, io, 'GET', `${path}/log/${query}`, undefined, false, 256 * 1024);
    try { return parseQvJson(bytes) as Record<string, unknown>; } catch { throw new FailError('server returned malformed JSON'); }
  };
  const serverHead = async (): Promise<Head> => {
    const note = (await serverJson('checkpoint'))['note'];
    const head = typeof note === 'string' ? signed(note) : undefined;
    if (!head) throw new FailError('the server checkpoint is not signed by this log key for this election');
    return head;
  };

  const divergences: Divergence[] = [];
  const results: { name: string; result: Result; tree_size: number | null }[] = [];
  let ours = await serverHead(); // validates the server options before any peer is contacted
  for (const peer of named) {
    const note = await peerNote(peer.url, timeoutMs);
    const report = (result: Result, size: number | null = null): void => void results.push({ name: peer.name, result, tree_size: size });
    if (note === undefined) { report('no_answer'); continue; }
    const theirs = signed(note);
    // The one rule for a witnessed head, with this witness alone as the policy.
    const cosigned = theirs && (peer.witnessKey === undefined || witnessedHeads({ checkpoints: [theirs.cp] },
      { witnesses: [{ name: peer.name, alg: 'ed25519', publicKey: peer.witnessKey }], quorum: 1, noneAcknowledged: false }).heads.has(theirs.cp));
    if (!theirs || !cosigned) { report('unverified'); continue; }
    const size = theirs.cp.size;
    if (size > ours.cp.size) ours = await serverHead(); // the board may simply have grown meanwhile
    const diverged = (d: Divergence): void => { divergences.push(d); report(d.kind, size); };
    if (size > ours.cp.size) { diverged({ kind: 'rollback', notes: [theirs.note, ours.note] }); continue; }
    if (size === ours.cp.size) {
      if (b64(theirs.cp.root) === b64(ours.cp.root)) report('consistent', size);
      else diverged({ kind: 'fork', notes: [theirs.note, ours.note] });
      continue;
    }
    let proof: (Uint8Array | undefined)[];
    try {
      const value = (await serverJson(`proof/consistency?old=${size}&new=${ours.cp.size}`))['path'];
      proof = Array.isArray(value) ? value.map((h) => (typeof h === 'string' ? unb64(h) : undefined)) : [undefined];
    } catch (e) { if (!(e instanceof FailError)) throw e; report('no_proof', size); continue; }
    if (proof.some((h) => h === undefined)) { report('no_proof', size); continue; }
    if (verifyConsistency(size, ours.cp.size, theirs.cp.root, ours.cp.root, proof as Uint8Array[])) report('consistent', size);
    else diverged({ kind: 'inconsistent', notes: [theirs.note, ours.note], proof: { old_size: size, new_size: ours.cp.size, path: (proof as Uint8Array[]).map((h) => b64(h)) } });
  }

  // Two signed roots for one size prove the most on their own, then a shorter server board.
  const found = (['fork', 'rollback', 'inconsistent'] as const).flatMap((kind) => divergences.filter((d) => d.kind === kind))[0];
  if (found && p.has('out')) {
    try { writePrivateFileSync(needFlag(p, 'out'), `${JSON.stringify({ format: 'qv-equivocation/v1', ...found })}\n`); }
    catch { throw new InputError('DIVERGENCE FOUND, but the evidence file cannot be created; existing files are never overwritten'); }
  }
  const status = found ? 'divergence' : results.every((r) => r.result === 'consistent') ? 'consistent' : 'not_confirmed';
  const scope = 'tree heads only, against the peers named here; no verdict on ballots, the result or peers not asked';
  if (p.has('json')) printJson(io, { status, server_tree_size: ours.cp.size, peers: results, evidence: found && p.has('out') ? p.get('out') : null, scope });
  else {
    io.out(`CROSS-CHECK: ${status.toUpperCase().replace('_', ' ')} (server tree size ${ours.cp.size})\n`);
    for (const r of results) io.out(`  ${r.name}: ${r.result}${r.tree_size === null ? '' : ` at size ${r.tree_size}`}\n`);
    if (found) io.out(p.has('out') ? `evidence (${found.kind}): ${p.get('out')}\n` : 'give --out <file> to keep the evidence\n');
    io.out(`${scope}\n`);
  }
  return found ? EXIT.fail : status === 'consistent' ? EXIT.ok : EXIT.incomplete;
}
