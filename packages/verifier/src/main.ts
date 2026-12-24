// `qv-verify`: the standalone independent entry point (QV-08 D5). Exit codes: 0 PASS, 1 FAIL / self-test failed,
// 2 usage, 3 INCOMPLETE, 4 unreadable input.
import { validateExtraAuthorKeys } from '@quietvote/protocol';
import { readFileSync } from 'node:fs';
import { formatReport, printable } from './format.ts';
import { loadCorpus, runSelfTest, type Corpus } from './canary.ts';
import { verifierCapabilities } from './capabilities.ts';
import { VERIFIER_TOOL, hashReport, verifyBundle } from './verify.ts';
import type { VerifierReport } from './report.ts';

export const EXIT = { ok: 0, fail: 1, usage: 2, incomplete: 3, input: 4 } as const;

export interface VerifierIo {
  out(s: string): void;
  err(s: string): void;
}

/** Runs the self-test and attaches it; a failing self-test forces FAIL (a broken verifier must not report PASS). */
export async function verifyWithSelfTest(bundleText: string | Uint8Array, opts: { pinnedManifestHash?: string; allowNoLog?: boolean; extraAuthorKeys?: string[]; pinnedCheckpoint?: string; skipSelfTest?: boolean; corpus?: Corpus; corpusText?: string } = {}): Promise<VerifierReport> {
  const r = await verifyBundle(bundleText, { ...(opts.pinnedManifestHash === undefined ? {} : { pinnedManifestHash: opts.pinnedManifestHash }), allowNoLog: opts.allowNoLog === true, extraAuthorKeys: opts.extraAuthorKeys ?? [], ...(opts.pinnedCheckpoint === undefined ? {} : { pinnedCheckpoint: opts.pinnedCheckpoint }) });
  if (opts.skipSelfTest !== true) {
    try {
      const st = await runSelfTest(opts.corpus ?? loadCorpus(opts.corpusText));
      r.selfTest = { ok: st.ok, control: st.control, total: st.total, rejected: st.rejected, failures: st.failures };
      if (!st.ok) r.verdict = 'FAIL';
    } catch (e) {
      // A canary corpus that cannot be loaded or run means the verifier cannot vouch for itself: fail closed.
      r.selfTest = { ok: false, control: false, total: 0, rejected: 0, failures: [`self-test could not run: ${e instanceof Error ? e.message : 'unknown'}`] };
      r.verdict = 'FAIL';
    }
  } else r.caveats.push('canary self-test skipped by request');
  // The verdict and caveats above changed after the report was sealed: recompute so reportHash matches the content shown.
  r.reportHash = hashReport(r);
  return r;
}

export const exitCodeFor = (r: VerifierReport): number => (r.verdict === 'PASS' ? EXIT.ok : r.verdict === 'FAIL' ? EXIT.fail : EXIT.incomplete);

export async function verifierMain(argv: string[], raw: VerifierIo): Promise<number> {
  const io: VerifierIo = { out: (s) => raw.out(printable(s)), err: (s) => raw.err(printable(s)) };
  const usage = 'usage: qv-verify <bundle.json|archive.qvb> [--json] [--skip-selftest] [--manifest-hash <hex>] [--content-only] [--extra-author-key <hex>]... [--pin-file <note>]\n       --pin-file compares a tree head saved earlier for this election (nothing is saved)\n       --extra-author-key adds an independently obtained public signing key (maximum 32)\n       --content-only explicitly permits a scoped PASS without witnessed log integrity\n       qv-verify --selftest\n       qv-verify --version\n       qv-verify --capabilities [--json]\n';
  if (argv.length === 1 && argv[0] === '--version') {
    io.out(`${VERIFIER_TOOL.replace('quietvote-verifier/', 'qv-verify ')}\nExperimental — not for binding elections\n`);
    return EXIT.ok;
  }
  if (argv.includes('--capabilities')) {
    if (argv.some((a) => a !== '--capabilities' && a !== '--json')) { io.err(usage); return EXIT.usage; }
    const c = verifierCapabilities();
    io.out(argv.includes('--json') ? JSON.stringify(c, null, 2) + '\n'
      : [`${c.implementation} ${c.version}: ${c.status}`, ...c.operations.map((o) => `operation: ${o}`), ...c.inputs.map((i) => `input: ${i}`),
        ...c.unsupported.map((u) => `unsupported: ${u.feature} (${u.refusal}): ${u.detail}`)].join('\n') + '\n');
    return EXIT.ok;
  }
  let json = false;
  let skip = false;
  let selftest = false;
  let pinned: string | undefined;
  let pinFile: string | undefined;
  let contentOnly = false;
  const files: string[] = [];
  const extraAuthorKeys: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') json = true;
    else if (a === '--skip-selftest') skip = true;
    else if (a === '--selftest') selftest = true;
    else if (a === '--content-only') contentOnly = true;
    else if (a === '--extra-author-key' || a.startsWith('--extra-author-key=')) {
      const key = a === '--extra-author-key' ? argv[++i] : a.slice('--extra-author-key='.length);
      if (key === undefined || key.length !== 64 || !/^[0-9a-f]{64}$/.test(key) || extraAuthorKeys.length >= 32) {
        io.err('--extra-author-key requires 64 lower-case hexadecimal digits; maximum 32 keys\n'); return EXIT.usage;
      }
      extraAuthorKeys.push(key);
    } else if (a === '--manifest-hash') pinned = argv[++i];
    else if (a === '--pin-file') {
      pinFile = argv[++i];
      if (pinFile === undefined) { io.err(usage); return EXIT.usage; }
    }
    else if (a.startsWith('-')) {
      io.err(`unknown option ${a}\n${usage}`);
      return EXIT.usage;
    } else files.push(a);
  }
  if (selftest) {
    let st;
    try {
      st = await runSelfTest();
    } catch (e) {
      io.err(`self-test could not run: ${e instanceof Error ? e.message : 'error'}\n`);
      return EXIT.fail;
    }
    io.out(json ? JSON.stringify(st, null, 2) + '\n' : st.cases.map((c) => `${c.ok ? 'ok  ' : 'FAIL'} ${c.id}: ${c.detail}`).join('\n') + `\nself-test: ${st.ok ? 'ok' : 'FAILED'}\n`);
    return st.ok ? EXIT.ok : EXIT.fail;
  }
  if (files.length !== 1 || (pinned === undefined && argv.includes('--manifest-hash'))) {
    io.err(usage);
    return EXIT.usage;
  }
  let data: Uint8Array;
  let pin: string | undefined;
  try {
    if (pinFile !== undefined) pin = readFileSync(pinFile, 'utf8');
  } catch (e) {
    io.err(`cannot read ${pinFile}: ${e instanceof Error ? e.message : 'error'}\n`);
    return EXIT.input;
  }
  try {
    data = readFileSync(files[0]!);
  } catch (e) {
    io.err(`cannot read ${files[0]}: ${e instanceof Error ? e.message : 'error'}\n`);
    return EXIT.input;
  }
  const r = await verifyWithSelfTest(data, { ...(pinned === undefined ? {} : { pinnedManifestHash: pinned }), skipSelfTest: skip, allowNoLog: contentOnly, extraAuthorKeys: validateExtraAuthorKeys(extraAuthorKeys), ...(pin === undefined ? {} : { pinnedCheckpoint: pin }) });
  io.out(json ? JSON.stringify(r, null, 2) + '\n' : formatReport(r));
  return exitCodeFor(r);
}
