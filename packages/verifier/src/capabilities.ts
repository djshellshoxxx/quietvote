// What this verifier does and what it refuses or lacks. Same shape as `qv_verifier capabilities` (verifier-py api.py).
// Each entry is backed by test/capabilities.test.ts; add nothing here that a test does not show.
import { VERIFIER_TOOL } from './verify.ts';

export interface VerifierCapabilities {
  implementation: string;
  version: string;
  status: string;
  operations: string[];
  inputs: string[];
  unsupported: { feature: string; refusal: string; detail: string }[];
}

/** `refusal` is what a caller observes; "none" means no such operation exists. */
const UNSUPPORTED: readonly (readonly [string, string, string])[] = [
  ['board export without a copy of the witness policy', 'FAIL', 'a witnessed manifest needs the witness keys in board.policy; the board layer reads them from the export'],
  ['control effects (QV-05 V13)', 'not_run', 'authenticated notices are reported, never applied'],
  ['ML-DSA-44 witness cosignatures', 'none', 'such signatures never count towards a quorum'],
  ['compressed .qvb transport wrappers', 'E_SCHEMA', 'only the uncompressed tar is read'],
  ['governed-election ratification', 'none', 'this package does not check governance history'],
  ['freshness and finality', 'none', 'a verdict covers the supplied snapshot only'],
];

export function verifierCapabilities(): VerifierCapabilities {
  const [implementation, version] = VERIFIER_TOOL.split('/') as [string, string];
  return {
    implementation,
    version,
    status: 'experimental, unaudited; not for real elections',
    operations: ['log.verify_election', 'verify.election'],
    inputs: ['election JSON bundle', 'uncompressed reference-server .qvb archive'],
    unsupported: UNSUPPORTED.map(([feature, refusal, detail]) => ({ feature, refusal, detail })),
  };
}
