// Look up an existing organization and reach the elections it already has, so an organizer can resume after leaving.
import type { ApiClient } from '../api/client.ts';
import { inspectOrganization } from '../flow/org.ts';
import type { MessageKey, Translator } from '../i18n/index.ts';
import { add, clear, h, nextId, type Announcer } from './dom.ts';

export function organizationLookup(d: {
  tr: Translator; say: Announcer;
  signed: <T>(passphrase: string, use: (client: ApiClient) => Promise<T>) => Promise<T>;
  current: () => boolean; error: (e: unknown) => HTMLElement; electionLink: (id: string, label: string) => HTMLElement;
}): { element: HTMLElement; lock: () => void } {
  const t = (key: MessageKey): string => d.tr.t(key);
  const id = nextId('org');
  const orgId = h('input', { type: 'text', autocomplete: 'off', spellcheck: false }) as HTMLInputElement;
  const pass = h('input', { type: 'password', autocomplete: 'current-password' }) as HTMLInputElement;
  const out = h('div', {});
  const field = (key: MessageKey, input: HTMLElement): HTMLElement => { const i = nextId('org'); input.id = i; return h('div', { class: 'field' }, h('label', { for: i }, t(key)), input); };
  let busy = false;
  const button = h('button', { type: 'button', class: 'btn', onclick: async () => {
    if (busy || !d.current()) return;
    if (orgId.value.trim() === '') { clear(out); out.append(h('p', { class: 'error' }, t('qv.org.orgRequired'))); d.say.say(t('qv.org.orgRequired'), true); return; }
    busy = true; button.setAttribute('disabled', ''); element.setAttribute('aria-busy', 'true');
    const phrase = pass.value; pass.value = '';
    try {
      const org = await d.signed(phrase, (client) => inspectOrganization(client, orgId.value));
      if (!d.current()) return;
      const found = d.tr.t('qv.console.org.found', { name: org.name, count: org.elections.length });
      clear(out);
      add(out, [h('p', {}, found),
        h('ul', {}, ...org.elections.map((e) => h('li', {}, d.electionLink(e.election_id, e.title), ' ', h('code', {}, e.state)))),
        org.more ? h('p', { class: 'hint' }, t('qv.console.org.more')) : null]);
      d.say.say(found);
    } catch (e) {
      if (d.current()) { clear(out); out.append(d.error(e)); }
    } finally { busy = false; button.removeAttribute('disabled'); element.setAttribute('aria-busy', 'false'); }
  } }, t('qv.console.org.check'));
  const element = h('section', { 'aria-labelledby': id }, h('h2', { id }, t('qv.console.org.title')), h('p', {}, t('qv.console.org.help')),
    field('qv.console.org.id', orgId), field('qv.key.passphrase', pass), button, out);
  return { element, lock: () => { pass.value = ''; } };
}
