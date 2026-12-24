// QV-02-REQ-033: "Rules at a glance". Every line derives from the verified manifest passed in and nothing else.
import type { Manifest, ManifestContest } from '@quietvote/protocol';
import type { Translator } from '../i18n/index.ts';
import { maximumSelections } from '../flow/ballot-review.ts';
import { formatDisplayTime } from './display-time.ts';
import { h, nextId } from './dom.ts';
import { userText } from './user-text.ts';

export function rulesGlance(m: Manifest, tr: Translator): HTMLElement {
  const id = nextId('glance');
  // The signed UTC instant is shown beside the viewer's local reading of it.
  const time = (key: 'qv.election.opens' | 'qv.election.closes', iso: string): HTMLElement =>
    h('li', {}, tr.t(key, { when: formatDisplayTime(iso, tr) }), ' ', h('bdi', { dir: 'ltr' }, iso));
  const method = (c: ManifestContest): HTMLElement => h('li', {}, userText(c.title), ': ',
    c.method === 'k-of-n' ? tr.t('qv.ballot.chooseUpTo', { k: maximumSelections(c) }) : tr.t(c.method === 'approval' ? 'qv.ballot.chooseAny' : 'qv.ballot.chooseOne'));
  const q = m.quorum;
  const max = m.ballots.max_per_voter;
  return h('section', { class: 'rules-glance', 'aria-labelledby': id },
    h('h2', { id }, tr.t('qv.rules.title')),
    h('ul', {},
      h('li', {}, tr.t('qv.rules.eligibility')),
      ...m.contests.map(method),
      ...m.contests.map((c) => (c.rule === undefined ? null : h('li', {}, tr.t('qv.rules.threshold', {
        contest: c.title, strict: c.rule.strict ? 'yes' : 'no', num: c.rule.num, den: c.rule.den, basis: c.rule.basis })))),
      h('li', {}, tr.t('qv.rules.quorum', { kind: q?.type ?? 'none', value: q?.value ?? 0, num: q?.num ?? 0, den: q?.den ?? 0 })),
      time('qv.election.opens', m.voting_open),
      time('qv.election.closes', m.voting_close),
      h('li', {}, tr.t('qv.privacy.g2', { t: m.t, n: m.n, trustee_names: m.trustees.map((x) => x.name) })),
      h('li', {}, tr.t(max === 1 ? 'qv.ballot.oneBallot' : 'qv.ballot.revoteNote')),
      max === 1 ? null : h('li', {}, tr.t('qv.rules.ballots', { max })),
      h('li', {}, tr.t('qv.privacy.public')),
      h('li', {}, tr.t('qv.results.howBody'))));
}
