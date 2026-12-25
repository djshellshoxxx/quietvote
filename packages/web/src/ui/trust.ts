// QV-07-REQ-004 / QV-02-REQ-004: who the reader is trusting, from the signed manifest only. A fact the manifest has no
// field for is shown as "not stated".
import type { Manifest } from '@quietvote/protocol';
import type { Translator } from '../i18n/index.ts';
import { h, nextId } from './dom.ts';

/** The coordinator keys are the stewards' signing keys (docs/07 C6); one key means nobody else can act or check them. */
export function singlePoint(m: Manifest, tr: Translator): HTMLElement | null {
  return m.coordinator.keys.length === 1 ? h('p', { class: 'banner' }, tr.t('qv.trust.single')) : null;
}

export function trustDeclaration(m: Manifest, tr: Translator, nonClaims: HTMLElement): HTMLElement {
  const id = nextId('trust');
  const quorum = m.bb.witness_quorum;
  // Manifest v1 declares no overlap and no witness independence, so neither is inferred from names or counts.
  const unstated = tr.t('qv.trust.notStated');
  return h('section', { class: 'trust', 'aria-labelledby': id },
    h('h2', { id }, tr.t('qv.trust.title')),
    m.n === 1 ? h('p', { class: 'error' }, tr.t('qv.trust.soloTrustee')) : null,
    singlePoint(m, tr),
    h('ul', {},
      h('li', {}, tr.t('qv.privacy.g2', { t: m.t, n: m.n, trustee_names: m.trustees.map((x) => x.name) })),
      h('li', {}, tr.t('qv.trust.overlap', { value: unstated })),
      h('li', {}, tr.t('qv.trust.witnesses', { k: quorum, w: m.bb.witnesses?.length ?? 0 })),
      h('li', {}, tr.t('qv.trust.tier', { value: quorum === 0 ? '0' : unstated })),
      h('li', {}, tr.t(m.ballots.max_per_voter === 1 ? 'qv.ballot.oneBallot' : 'qv.ballot.revoteNote')),
      h('li', {}, tr.t('qv.rules.eligibility'))),
    h('p', {}, nonClaims));
}
