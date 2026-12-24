// `qv-verify`: the standalone independent entry point (QV-08 D5). Exit codes: 0 PASS, 1 FAIL / self-test failed,
// 2 usage, 3 INCOMPLETE, 4 unreadable input.
import { parseJsonContainer, parseQvJson, type JsonContainerPath } from '@quietvote/crypto';
import { validateExtraAuthorKeys, type ReceiptClaim, type WitnessAnchor } from '@quietvote/protocol';
import { readFileSync } from 'node:fs';
import { MAX_BUNDLE_BYTES, loadBundle } from './bundle.ts';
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

const MAX_PIN_BYTES = 64 * 1024;
const standaloneBoardBodyNull = (path: JsonContainerPath): boolean =>
  path.length === 3 && path[0] === 'entries' && typeof path[1] === 'number' && path[2] === 'body_b64u';
const looksLikeTar = (data: Uint8Array): boolean =>
  ![0x7b, 9, 10, 13, 32].includes(data[0] ?? 0) &&
  [0x75, 0x73, 0x74, 0x61, 0x72].every((byte, idx) => data[257 + idx] === byte);

/** Runs the self-test and attaches it; a failing self-test forces FAIL (a broken verifier must not report PASS). */
export async function verifyWithSelfTest(
  bundleText: string | Uint8Array | object,
  opts: {
    pinnedManifestHash?: string;
    allowNoLog?: boolean;
    extraAuthorKeys?: string[];
    pinnedCheckpoint?: string;
    witnesses?: WitnessAnchor[];
    observedCheckpoints?: string[];
    receipts?: ReceiptClaim[];
    skipSelfTest?: boolean;
    corpus?: Corpus;
    corpusText?: string;
  } = {},
): Promise<VerifierReport> {
  const r = await verifyBundle(bundleText, {
    ...(opts.pinnedManifestHash === undefined ? {} : { pinnedManifestHash: opts.pinnedManifestHash }),
    allowNoLog: opts.allowNoLog === true,
    extraAuthorKeys: opts.extraAuthorKeys ?? [],
    ...(opts.pinnedCheckpoint === undefined ? {} : { pinnedCheckpoint: opts.pinnedCheckpoint }),
    ...(opts.witnesses === undefined ? {} : { witnesses: opts.witnesses }),
    ...(opts.observedCheckpoints === undefined ? {} : { observedCheckpoints: opts.observedCheckpoints }),
    ...(opts.receipts === undefined ? {} : { receipts: opts.receipts }),
  });
  if (opts.skipSelfTest !== true) {
    try {
      const st = await runSelfTest(opts.corpus ?? loadCorpus(opts.corpusText));
      r.selfTest = {
        ok: st.ok, control: st.control, total: st.total, rejected: st.rejected,
        ...(st.failed === undefined ? {} : { failed: st.failed }),
        ...(st.incomplete === undefined ? {} : { incomplete: st.incomplete }),
        failures: st.failures,
      };
      if (!st.ok) r.verdict = 'FAIL';
    } catch (e) {
      // A canary corpus that cannot be loaded or run means the verifier cannot vouch for itself: fail closed.
      r.selfTest = { ok: false, control: false, total: 0, rejected: 0, failed: 0, incomplete: 0, failures: [`self-test could not run: ${e instanceof Error ? e.message : 'unknown'}`] };
      r.verdict = 'FAIL';
    }
  } else r.caveats.push('canary self-test skipped by request');
  // The verdict and caveats above changed after the report was sealed: recompute so reportHash matches the content shown.
  r.reportHash = hashReport(r);
  return r;
}

export const exitCodeFor = (r: VerifierReport): number => (r.verdict === 'PASS' ? EXIT.ok : r.verdict === 'FAIL' ? EXIT.fail : EXIT.incomplete);

function readBoundedFile(path: string, limit: number): Uint8Array {
  const data = readFileSync(path);
  if (data.byteLength > limit) throw new Error(`exceeds ${limit} bytes`);
  return data;
}

export async function verifierMain(argv: string[], raw: VerifierIo): Promise<number> {
  const io: VerifierIo = { out: (s) => raw.out(printable(s)), err: (s) => raw.err(printable(s)) };
  const usage = 'usage: qv-verify <bundle.json|archive.qvb> [--json] [--skip-selftest] [--manifest-hash <hex>] [--content-only] [--board <path>] [--receipts <path>] [--observed <path>] [--witnesses <path>] [--extra-author-key <hex>]... [--pin-file <note>]\n       --board attaches a standalone board export JSON (refused if input already carries a board)\n       --receipts checks a JSON array of voter receipt claims against the board\n       --observed checks a JSON array of externally observed checkpoint notes\n       --witnesses supplies a JSON array of trusted {name,pk} witness anchors (used when manifest lists none)\n       --pin-file compares a tree head saved earlier for this election (nothing is saved)\n       --extra-author-key adds an independently obtained public signing key (maximum 32)\n       --content-only explicitly permits a scoped PASS without witnessed log integrity\n       qv-verify --selftest\n       qv-verify --version\n       qv-verify --capabilities [--json]\n';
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
  let boardFile: string | undefined;
  let receiptsFile: string | undefined;
  let observedFile: string | undefined;
  let witnessesFile: string | undefined;
  let contentOnly = false;
  const files: string[] = [];
  const extraAuthorKeys: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const takePath = (flag: string): string | null => {
      const val = a === flag ? argv[++i] : a.slice(flag.length + 1);
      if (val === undefined || val.length === 0 || (a === flag && val.startsWith('-'))) return null;
      return val;
    };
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
    } else if (a === '--manifest-hash' || a.startsWith('--manifest-hash=')) {
      const val = a === '--manifest-hash' ? argv[++i] : a.slice('--manifest-hash='.length);
      if (val === undefined || !/^[0-9a-f]{64}$/.test(val)) {
        io.err('--manifest-hash requires 64 lower-case hexadecimal digits\n'); return EXIT.usage;
      }
      pinned = val;
    } else if (a === '--pin-file' || a.startsWith('--pin-file=')) {
      const val = takePath('--pin-file');
      if (val === null) { io.err(usage); return EXIT.usage; }
      pinFile = val;
    } else if (a === '--board' || a.startsWith('--board=')) {
      const val = takePath('--board');
      if (val === null) { io.err(usage); return EXIT.usage; }
      boardFile = val;
    } else if (a === '--receipts' || a.startsWith('--receipts=')) {
      const val = takePath('--receipts');
      if (val === null) { io.err(usage); return EXIT.usage; }
      receiptsFile = val;
    } else if (a === '--observed' || a.startsWith('--observed=')) {
      const val = takePath('--observed');
      if (val === null) { io.err(usage); return EXIT.usage; }
      observedFile = val;
    } else if (a === '--witnesses' || a.startsWith('--witnesses=')) {
      const val = takePath('--witnesses');
      if (val === null) { io.err(usage); return EXIT.usage; }
      witnessesFile = val;
    } else if (a.startsWith('-')) {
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
  if (files.length !== 1) {
    io.err(usage);
    return EXIT.usage;
  }
  let data: Uint8Array;
  let pin: string | undefined;
  let boardJson: unknown;
  let receipts: ReceiptClaim[] | undefined;
  let observedCheckpoints: string[] | undefined;
  let witnesses: WitnessAnchor[] | undefined;
  try {
    if (pinFile !== undefined) pin = new TextDecoder('utf-8', { fatal: true }).decode(readBoundedFile(pinFile, MAX_PIN_BYTES));
  } catch (e) {
    io.err(`cannot read ${pinFile}: ${e instanceof Error ? e.message : 'error'}\n`);
    return EXIT.input;
  }
  try {
    if (boardFile !== undefined) {
      boardJson = parseJsonContainer(readBoundedFile(boardFile, MAX_BUNDLE_BYTES), standaloneBoardBodyNull);
    }
  } catch (e) {
    io.err(`cannot read ${boardFile}: ${e instanceof Error ? e.message : 'error'}\n`);
    return EXIT.input;
  }
  try {
    if (receiptsFile !== undefined) {
      const parsed = parseQvJson(readBoundedFile(receiptsFile, MAX_BUNDLE_BYTES));
      if (!Array.isArray(parsed)) throw new Error('receipts must be a JSON array');
      receipts = parsed as unknown as ReceiptClaim[];
    }
  } catch (e) {
    io.err(`cannot read ${receiptsFile}: ${e instanceof Error ? e.message : 'error'}\n`);
    return EXIT.input;
  }
  try {
    if (observedFile !== undefined) {
      const parsed = parseQvJson(readBoundedFile(observedFile, MAX_BUNDLE_BYTES));
      if (!Array.isArray(parsed) || !parsed.every((x) => typeof x === 'string')) throw new Error('observed checkpoints must be a JSON array of strings');
      observedCheckpoints = parsed;
    }
  } catch (e) {
    io.err(`cannot read ${observedFile}: ${e instanceof Error ? e.message : 'error'}\n`);
    return EXIT.input;
  }
  try {
    if (witnessesFile !== undefined) {
      const parsed = parseQvJson(readBoundedFile(witnessesFile, MAX_BUNDLE_BYTES));
      if (!Array.isArray(parsed) || !parsed.every((x) => typeof x === 'object' && x !== null && !Array.isArray(x) && typeof (x as Record<string, unknown>)['name'] === 'string' && typeof (x as Record<string, unknown>)['pk'] === 'string')) {
        throw new Error('witnesses must be a JSON array of {name, pk} objects');
      }
      witnesses = parsed as unknown as WitnessAnchor[];
    }
  } catch (e) {
    io.err(`cannot read ${witnessesFile}: ${e instanceof Error ? e.message : 'error'}\n`);
    return EXIT.input;
  }
  try {
    data = readFileSync(files[0]!);
  } catch (e) {
    io.err(`cannot read ${files[0]}: ${e instanceof Error ? e.message : 'error'}\n`);
    return EXIT.input;
  }
  let input: Uint8Array | object = data;
  if (boardJson !== undefined) {
    if (looksLikeTar(data)) {
      io.err('--board cannot be used with a .qvb archive (the archive already carries its own board)\n');
      return EXIT.usage;
    }
    const loaded = loadBundle(data);
    if (loaded.ok) {
      if (loaded.value.board !== undefined) {
        io.err('--board cannot replace a board export already present in the bundle\n');
        return EXIT.usage;
      }
      input = { ...loaded.value.election, board: boardJson };
    }
  }
  const r = await verifyWithSelfTest(input, {
    ...(pinned === undefined ? {} : { pinnedManifestHash: pinned }),
    skipSelfTest: skip,
    allowNoLog: contentOnly,
    extraAuthorKeys: validateExtraAuthorKeys(extraAuthorKeys),
    ...(pin === undefined ? {} : { pinnedCheckpoint: pin }),
    ...(witnesses === undefined ? {} : { witnesses }),
    ...(observedCheckpoints === undefined ? {} : { observedCheckpoints }),
    ...(receipts === undefined ? {} : { receipts }),
  });
  io.out(json ? JSON.stringify(r, null, 2) + '\n' : formatReport(r));
  return exitCodeFor(r);
}
