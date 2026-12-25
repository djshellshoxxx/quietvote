// QV-10-REQ-002/003: the guarantee panel, its visibility legend and the one-action entry to both.
// Claims and non-claims share one markup shape so neither gets more visual weight.
import type { Manifest } from '@quietvote/protocol';
import type { MessageKey, Translator } from '../i18n/index.ts';
import { h, nextId } from './dom.ts';

const CLASSES: readonly (readonly [MessageKey, MessageKey])[] = [
  ['qv.vis.public', 'qv.vis.publicBody'],
  ['qv.vis.org', 'qv.vis.orgBody'],
  ['qv.vis.trustees', 'qv.vis.trusteesBody'],
  ['qv.vis.server', 'qv.vis.serverBody'],
];

/** "Who can see it" for a shown item: `choice` is the voter's selection, `recorded` is public-record data. */
export function whoCanSee(item: 'choice' | 'recorded', tr: Translator): HTMLElement {
  return h('p', { class: 'hint who-can-see' }, item === 'choice' ? tr.t('qv.vis.choice') : tr.t('qv.vis.who', { who: [tr.t('qv.vis.public')] }));
}

/** QV-04-REQ-014, QV-19-REQ-038: said in the open before enrolling and before casting, never inside a disclosure. */
export function residualRisks(tr: Translator): HTMLElement {
  return h('div', { class: 'residual-risks' }, ...(['qv.risk.twoKeys', 'qv.key.residual', 'qv.privacy.nc3'] as const).map((key) => h('p', {}, tr.t(key))));
}

/** Without verified rules (before an election is set up) the trustee-specific lines are omitted, never guessed. */
export function privacyPanel(m: Manifest | undefined, tr: Translator): HTMLElement {
  const id = nextId('privacy');
  const list = (items: (string | null)[]): HTMLElement =>
    h('ul', { class: 'privacy-list' }, ...items.map((text) => (text === null ? null : h('li', {}, text))));
  return h('section', { class: 'privacy-panel', 'aria-labelledby': id },
    h('h2', { id }, tr.t('qv.privacy.headline')),
    h('h3', {}, tr.t('qv.privacy.claimed.head')),
    list([tr.t('qv.privacy.g1'),
      m ? tr.t('qv.privacy.g2', { t: m.t, n: m.n, trustee_names: m.trustees.map((x) => x.name) }) : null,
      tr.t('qv.privacy.g3'),
      tr.t(m?.ballots.max_per_voter === 1 ? 'qv.privacy.g4.one' : 'qv.privacy.g4'),
      tr.t('qv.privacy.public')]),
    h('h3', {}, tr.t('qv.privacy.notclaimed.head')),
    list([m ? tr.t('qv.privacy.nc1', { t: m.t }) : null, tr.t('qv.privacy.nc2'), tr.t('qv.privacy.nc3'), tr.t('qv.privacy.nc4'),
      tr.t('qv.privacy.nc5'), tr.t('qv.privacy.nc6'), tr.t('qv.privacy.nc7')]),
    h('p', {}, tr.t('qv.privacy.review', { status: 'other' })),
    h('h3', {}, tr.t('qv.vis.title')),
    h('dl', { class: 'visibility' }, ...CLASSES.flatMap(([name, body]) => [h('dt', {}, tr.t(name)), h('dd', {}, tr.t(body))])),
    h('details', {}, h('summary', {}, tr.t('qv.privacy.why')), h('p', {}, tr.t('qv.privacy.whyBody'))));
}

/** A real link to the rules page that opens the panel in place, so ballot selections on screen are not lost. */
export function privacyLink(href: string, m: Manifest | undefined, tr: Translator): { link: HTMLElement; close: () => void } {
  let dialog: HTMLDialogElement | undefined;
  const close = (): void => { const open = dialog; dialog = undefined; open?.close(); open?.remove(); };
  const link = h('a', { href, class: 'privacy-link', onclick: (e: Event) => {
    const click = e as MouseEvent;
    if (click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
    e.preventDefault();
    close();
    // First in the dialog and focused, so a long panel opens at its top with a visible way out.
    const done = h('button', { type: 'button', class: 'btn', autofocus: true, onclick: close }, tr.t('qv.shell.done'));
    dialog = h('dialog', { class: 'privacy-dialog', 'aria-label': tr.t('qv.nav.privacy') }, done, privacyPanel(m, tr)) as HTMLDialogElement;
    dialog.addEventListener('close', close);
    document.body.append(dialog);
    dialog.showModal();
  } }, tr.t('qv.nav.privacy'));
  return { link, close };
}
