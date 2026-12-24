// Invitation status, revocation and reissue. New links are shown once from memory and are never stored.
import type { ApiClient } from '../api/client.ts';
import { ApiError } from '../api/errors.ts';
import { inviteCounts, inviteRequest, issueInvites, listAllInvites, revokeInvites, unusedIds, type InviteRequest } from '../flow/invite-manage.ts';
import type { MessageKey, Translator } from '../i18n/index.ts';
import type { Confirm } from './confirm.ts';
import { add, clear, h, nextId, type Announcer } from './dom.ts';
import { inviteRows, type InviteRowsEnv } from './invites.ts';

export interface InvitePanelDeps {
  tr: Translator; say: Announcer; apiId: string; env: InviteRowsEnv;
  /** Runs one signed operation with a freshly unlocked organizer key. */
  signed: <T>(passphrase: string, use: (client: ApiClient) => Promise<T>) => Promise<T>;
  current: () => boolean; confirm: Confirm; error: (e: unknown) => HTMLElement;
}

export function invitePanel(d: InvitePanelDeps): { element: HTMLElement; invalidate: () => void } {
  const t = (key: MessageKey): string => d.tr.t(key);
  const id = nextId('invites');
  const pass = h('input', { type: 'password', autocomplete: 'current-password' }) as HTMLInputElement;
  const count = h('input', { type: 'number', min: 1, max: 1000, step: 1, value: 1 }) as HTMLInputElement;
  const summary = h('div', {}), links = h('div', {}), out = h('div', {});
  const field = (key: MessageKey, input: HTMLElement): HTMLElement => { const i = nextId('invites'); input.id = i; return h('div', { class: 'field' }, h('label', { for: i }, t(key)), input); };
  let busy = false, revision = 0, request: InviteRequest | undefined;
  const controls: HTMLElement[] = [pass, count];
  const say = (message: string, urgent = false): void => { clear(out); out.append(h('p', { class: urgent ? 'error' : 'hint' }, message)); d.say.say(message, urgent); };
  const update = (): void => {
    for (const c of controls) { if (busy) c.setAttribute('disabled', ''); else c.removeAttribute('disabled'); }
    element.setAttribute('aria-busy', String(busy));
  };
  const show = async (client: ApiClient, current: () => boolean): Promise<void> => {
    const items = await listAllInvites(client, d.apiId);
    if (!current()) return;
    clear(summary); summary.append(h('p', {}, d.tr.t('qv.console.invite.summary', { ...inviteCounts(items, Date.now()) })));
  };
  const run = async (fn: (phrase: string, current: () => boolean) => Promise<void>): Promise<void> => {
    if (busy || !d.current()) return;
    busy = true; update();
    const at = revision, current = (): boolean => d.current() && revision === at;
    const phrase = pass.value; pass.value = '';
    try { await fn(phrase, current); }
    catch (e) {
      if (!current()) return;
      if (e instanceof ApiError && e.code === 'REGISTRATION_CLOSED') say(t('qv.console.invite.closed'), true);
      else if (e instanceof RangeError) say(t('qv.console.invite.count'), true);
      else { clear(out); out.append(d.error(e)); }
    } finally { busy = false; update(); }
  };
  const issue = async (client: ApiClient, n: number, current: () => boolean): Promise<void> => {
    // The same key is reused until this request has an answer, so a retry cannot issue twice.
    if (request?.count !== n) request = inviteRequest(n);
    const r = await issueInvites(client, d.apiId, request);
    request = undefined;
    if (!current()) return;
    clear(links);
    if (r.kind === 'withheld') say(d.tr.t('qv.console.invite.withheld', { count: r.count }), true);
    else {
      links.append(h('h3', {}, t('qv.org.inviteList')), h('p', {}, t('qv.org.publishInvites')), inviteRows(d.env, d.apiId, r.invites));
      say(d.tr.t('qv.console.invite.issued', { count: r.invites.length }));
    }
    await show(client, current);
  };
  /** Returns how many were revoked, or undefined when the organizer declined. */
  const revokeAll = async (client: ApiClient, current: () => boolean): Promise<number | undefined> => {
    const ids = unusedIds(await listAllInvites(client, d.apiId));
    if (!current()) return undefined;
    if (ids.length === 0) { say(t('qv.console.invite.none')); return 0; }
    const ok = await d.confirm({ title: t('qv.console.invite.revoke'), lines: [d.tr.t('qv.console.invite.revokeEffect', { count: ids.length })], confirm: t('qv.console.confirm'), cancel: t('qv.key.cancel') });
    if (!current()) return undefined;
    if (!ok) { say(t('qv.console.notSent')); return undefined; }
    const r = await revokeInvites(client, d.apiId, ids, current);
    clear(links);
    if (r.error !== undefined) throw r.error;
    if (current()) say(d.tr.t('qv.console.invite.revoked', { count: r.revoked }));
    return r.revoked;
  };
  const button = (key: MessageKey, fn: (client: ApiClient, current: () => boolean) => Promise<void>): HTMLElement => {
    const b = h('button', { type: 'button', class: 'btn', onclick: () => { void run((phrase, current) => d.signed(phrase, (client) => fn(client, current))); } }, t(key));
    controls.push(b); return b;
  };
  const element = h('section', { 'aria-labelledby': id }, h('h2', { id }, t('qv.console.invite.title')), h('p', {}, t('qv.console.invite.help')));
  add(element, [
    field('qv.key.passphrase', pass),
    button('qv.console.invite.show', show),
    button('qv.console.invite.revoke', async (client, current) => { if (await revokeAll(client, current) !== undefined) await show(client, current); }),
    button('qv.console.invite.reissue', async (client, current) => {
      const n = await revokeAll(client, current);
      if (n !== undefined && n > 0 && current()) await issue(client, Math.min(n, 1000), current);
    }),
    field('qv.org.inviteCount', count),
    button('qv.org.invites', (client, current) => issue(client, Number(count.value), current)),
    summary, out, links,
  ]);
  update();
  return { element, invalidate: () => { revision++; pass.value = ''; clear(links); } };
}
