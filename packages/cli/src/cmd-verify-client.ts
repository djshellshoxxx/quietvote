// QV-19-REQ-033 (partial): compare what a deployment serves to the web client with a release manifest held locally.
// The manifest's signatures are not checked (no release key or signature format is settled), so matching bytes end as
// INCOMPLETE (exit 3), never a pass. QV-19 §8.2 also has the manifest fetched from the deployment; it is taken from the
// operator-independent --manifest file instead, because an unsigned manifest served by the operator proves nothing.
import { createHash } from 'node:crypto';
import { InputError, UsageError, needFlag, needPositional, parseArgs } from './args.ts';
import { parseManifest } from './cmd-verify-release.ts';
import { printJson, readBounded } from './common.ts';
import { EXIT, type Io } from './io.ts';

const MAX_FILE = 8 * 1024 * 1024;
const MAX_TOTAL = 64 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const CONCURRENCY = 6;
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);

type Code = 'hash_mismatch' | 'missing' | 'http_status' | 'redirect_cross_origin' | 'redirect_limit' | 'too_large' | 'truncated' | 'timeout' | 'unreachable' | 'unlisted_reference' | 'entry_unpinned';
class Refused extends Error {
  code: Code;
  constructor(code: Code) { super(code); this.code = code; }
}

export interface ClientCheck {
  format: 'qv-client-check/v1';
  verdict: 'INCOMPLETE' | 'FAIL';
  version: string;
  files_listed: number;
  files_matched: number;
  problems: { path: string; problem: Code }[];
  manifest_signatures: 'not_checked';
  refusal: string;
}

export function deploymentBase(text: string): URL {
  let url: URL;
  try { url = new URL(text); } catch { throw new UsageError('the deployment must be an absolute URL'); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) throw new UsageError('only https is accepted (http only for a loopback address)');
  if (url.username || url.password || url.search || url.hash) throw new UsageError('the deployment URL takes no credentials, query or fragment');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

/** One bounded GET without cookies or credentials; redirects are followed only within the same origin. */
async function fetchBytes(url: URL, deadline: AbortSignal, timeoutMs: number): Promise<Uint8Array> {
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(timeoutMs)]);
  let at = url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await fetch(at, { redirect: 'manual', credentials: 'omit', signal, headers: { 'accept-encoding': 'identity', 'cache-control': 'no-cache' } });
      if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
        await response.body?.cancel();
        const next = new URL(response.headers.get('location')!, at);
        if (next.origin !== url.origin) throw new Refused('redirect_cross_origin');
        at = next;
        continue;
      }
      if (response.status !== 200) { await response.body?.cancel(); throw new Refused(response.status === 404 ? 'missing' : 'http_status'); }
      if (Number(response.headers.get('content-length') ?? 0) > MAX_FILE) { await response.body?.cancel(); throw new Refused('too_large'); }
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for await (const chunk of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
          size += chunk.byteLength;
          if (size > MAX_FILE) throw new Refused('too_large');
          chunks.push(chunk);
        }
      } catch (e) {
        if (e instanceof Refused || signal.aborted) throw e;
        throw new Refused('truncated');
      }
      return Buffer.concat(chunks);
    }
    throw new Refused('redirect_limit');
  } catch (e) {
    if (e instanceof Refused) throw e;
    throw new Refused(signal.aborted ? 'timeout' : 'unreachable');
  }
}

/** Everything the entry page asks the browser to load: script and link targets and the worker it names. */
export function pageReferences(html: string): string[] {
  const out: string[] = [];
  for (const [tag] of html.matchAll(/<(?:script|link|meta|img|iframe|object|embed|source)\b[^>]*>/gi)) {
    if (/^<meta\b/i.test(tag)) {
      const worker = /\bname\s*=\s*["']?qv-worker["']?/i.test(tag) ? /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] : undefined;
      if (worker !== undefined) out.push(worker);
      continue;
    }
    for (const m of tag.matchAll(/\s(?:src|href|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  }
  return out.filter((r) => r !== '' && !/^(?:data:|#)/i.test(r));
}

export async function checkClient(base: URL, manifest: Uint8Array, limits: { requestMs?: number; totalMs?: number } = {}): Promise<ClientCheck> {
  const { version, client } = parseManifest(manifest);
  const problems: ClientCheck['problems'] = [];
  const deadline = AbortSignal.timeout(limits.totalMs ?? 180_000);
  const listed = new Map(client.map((f) => [new URL(f.path, base).href, f]));
  if (!client.some((f) => f.path === 'index.html')) problems.push({ path: 'index.html', problem: 'entry_unpinned' });
  let matched = 0;
  let total = 0;
  const get = async (path: string, url: URL): Promise<Uint8Array | undefined> => {
    try {
      if (total > MAX_TOTAL) throw new Refused('too_large');
      const bytes = await fetchBytes(url, deadline, limits.requestMs ?? 15_000);
      total += bytes.length;
      return bytes;
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      problems.push({ path, problem: e.code });
      return undefined;
    }
  };
  const compare = (path: string, bytes: Uint8Array): void => {
    const e = client.find((f) => f.path === path)!;
    if (createHash(e.algo).update(bytes).digest('hex') === e.hex) matched++;
    else problems.push({ path, problem: 'hash_mismatch' });
  };
  // The entry page is what a voter's browser asks for, so it is fetched as the base URL, not as index.html.
  const page = await get('index.html', base);
  if (page !== undefined) {
    if (client.some((f) => f.path === 'index.html')) compare('index.html', page);
    for (const reference of new Set(pageReferences(new TextDecoder().decode(page)))) {
      let target: URL | undefined;
      try { target = new URL(reference, base); } catch { /* reported below */ }
      if (target === undefined || !listed.has(target.href)) problems.push({ path: reference, problem: 'unlisted_reference' });
    }
  }
  const pending = client.filter((f) => f.path !== 'index.html');
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let f = pending.pop(); f !== undefined; f = pending.pop()) {
      const bytes = await get(f.path, new URL(f.path, base));
      if (bytes !== undefined) compare(f.path, bytes);
    }
  }));
  problems.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    format: 'qv-client-check/v1', verdict: problems.length > 0 ? 'FAIL' : 'INCOMPLETE', version, files_listed: client.length, files_matched: matched, problems,
    manifest_signatures: 'not_checked',
    refusal: 'The release manifest signatures are not checked (no release key or signature format is settled). This deployment is NOT verified as serving an authentic release.',
  };
}

export async function cmdVerifyClient(argv: string[], io: Io): Promise<number> {
  const p = parseArgs(argv, { manifest: 'value', json: 'bool' });
  const [url] = needPositional(p, 1, 'one deployment URL') as [string];
  const base = deploymentBase(url);
  const manifest = readBounded(needFlag(p, 'manifest'), 1024 * 1024, 'release manifest');
  if (manifest.length === 0) throw new InputError('release manifest is empty');
  const result = await checkClient(base, manifest);
  if (p.has('json')) printJson(io, result);
  else {
    io.out(`Release ${result.version}: ${result.verdict}\n`);
    io.out(`Served files matching the manifest: ${result.files_matched} of ${result.files_listed}\n`);
    for (const x of result.problems) io.out(`  ${x.problem}: ${x.path}\n`);
    io.out(`Manifest signatures: not checked\n${result.refusal}\n`);
  }
  return result.verdict === 'FAIL' ? EXIT.fail : EXIT.incomplete;
}
