import { V_IDS, type VerifierReport, type VStatus } from './report.ts';

const MARK: Record<VStatus, string> = { pass: 'PASS   ', fail: 'FAIL   ', not_run: 'NOT RUN' };

/**
 * Text from untrusted files must not drive the terminal (QV-13-REQ-047: plain, screen-reader friendly lines). Control
 * characters other than tab and newline are shown as JSON escapes, so `--json` output stays valid.
 */
export function printable(s: string): string {
  return s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Plain-text report. Deterministic; contains no timestamps. */
export function formatReport(r: VerifierReport): string {
  const L: string[] = [];
  L.push(`QuietVote verification report (${r.tool})`);
  L.push(`VERDICT: ${r.verdict}`);
  if (r.manifestHash !== undefined) L.push(`manifest hash (${r.manifestHashSource ?? 'unknown'}): ${r.manifestHash}`);
  if (r.ctxPrefix !== undefined) L.push(`election ctx: ${r.ctxPrefix}...`);
  const flagged = V_IDS.filter((id) => r.checks[id].status === 'fail');
  if (r.verdict !== 'FAIL' && flagged.length > 0) L.push(`FLAGGED: ${flagged.join(', ')} failed without changing the verdict (ignored ballots or alarms, QV-16 App. C); read the notes below`);
  L.push(`ballots: cast ${r.counts.cast}, spoiled ${r.counts.spoiled}, counted ${r.counts.counted}`);
  if (r.log !== undefined) {
    const s = (x: VStatus): string => (x === 'not_run' ? 'not run' : x);
    const c = r.log.checks;
    L.push(`log layer (QV-16 C3): append-only ${s(c.append_only)}, witness ${s(c.witness)}, receipts ${s(c.receipts)}, `
      + `witnessed times ${s(c.time_window)}; witness keys from ${r.log.witness_keys}; `
      + `${r.log.receipt_claims} receipt claim(s), ${r.log.observed_heads} observed head(s)`);
  }
  if (r.board !== undefined) {
    const b = r.board;
    const w = b.witnessed;
    const latest = w.k === 0 ? 'unwitnessed' : w.latest ? 'latest witnessed' : 'latest unwitnessed';
    L.push(`board (QV-18): integrity ${b.integrity}, tree size ${b.treeSize}, witness quorum ${w.have}/${w.k} (${latest}), redacted ${b.redacted}`);
  }
  L.push('');
  for (const id of V_IDS) {
    const c = r.checks[id];
    L.push(`${id.padEnd(3)} ${MARK[c.status]} ${c.title}`);
    for (const n of c.notes.slice(0, 5)) L.push(`      - ${n}`);
    if (c.notes.length > 5) {
      const extra = c.notes.length - 5;
      L.push(`      - (${extra} additional note${extra === 1 ? '' : 's'} omitted; ${c.notes.length} total — use --json for all)`);
    }
  }
  const notRun = V_IDS.filter((id) => r.checks[id].status === 'not_run');
  L.push('');
  L.push(notRun.length === 0 ? 'All checks ran.' : `Checks NOT run: ${notRun.join(', ')}. A check that did not run is not a pass.`);
  for (const w of r.warnings) L.push(`warning: ${w}`);
  for (const c of r.caveats) L.push(`caveat: ${c}`);
  if (r.results !== undefined) L.push(`results: ${JSON.stringify(r.results)}`);
  if (r.selfTest !== undefined) {
    const st = r.selfTest;
    const breakdown = st.incomplete !== undefined && st.incomplete > 0
      ? `; ${st.failed ?? st.rejected} FAIL, ${st.incomplete} INCOMPLETE`
      : '';
    L.push(`self-test: ${st.ok ? 'ok' : 'FAILED'} (control ${st.control ? 'accepted' : 'REJECTED'}, ${st.rejected}/${st.total} known-bad bundles rejected${breakdown})`);
    for (const f of st.failures) L.push(`  self-test failure: ${f}`);
  }
  L.push(`report hash: ${r.reportHash}`);
  return L.join('\n') + '\n';
}
