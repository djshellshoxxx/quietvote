// Invitation status, revocation and issue. New links are shown once from memory and are never stored.
import type { ApiClient } from '../api/client.ts';
import { ApiError } from '../api/errors.ts';
import { inviteCounts, inviteRequest, issueInvites, listAllInvites, revokeInvites, unusedIds, type InviteRequest } from '../flow/invite-manage.ts';
import type { MessageKey, Translator } from '../i18n/index.ts';
import type { Confirm } from './confirm.ts';
import { add, clear, h, nextId, type Announcer } from './dom.ts';
import { button, labelled, passwordInput, setDisabled } from './form.ts';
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
  const pass = passwordInput();
  const count = h('input', { type: 'number', min: 1, max: 1000, step: 1, value: 1 }) as HTMLInputElement;
  const summary = h('div', {}), links = h('div', {}), out = h('div', {});
  let busy = false, revision = 0, request: InviteRequest | undefined;
  const controls: HTMLElement[] = [pass, count];
  const say = (message: string, urgent = false): void => { clear(out); out.append(h('p', { class: urgent ? 'error' : 'hint' }, message)); d.say.say(message, urgent); };
  const update = (): void => {
    setDisabled(controls, busy);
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
      clear(out); d.say.say(t('qv.org.inviteList'));
    }
    await show(client, current);
  };
  /** Resolves false when the organizer declined. */
  const revokeAll = async (client: ApiClient, current: () => boolean): Promise<boolean> => {
    const ids = unusedIds(await listAllInvites(client, d.apiId));
    if (!current()) return false;
    if (ids.length === 0) { say(d.tr.t('qv.console.invite.revoked', { count: 0 })); return true; }
    const ok = await d.confirm({ title: t('qv.console.invite.revoke'), lines: [d.tr.t('qv.console.invite.revokeEffect', { count: ids.length })], confirm: t('qv.console.invite.revoke'), cancel: t('qv.key.cancel') });
    if (!current()) return false;
    if (!ok) { say(t('qv.console.notSent')); return false; }
    const r = await revokeInvites(client, d.apiId, ids, current);
    clear(links);
    if (r.error !== undefined) throw r.error;
    if (current()) say(d.tr.t('qv.console.invite.revoked', { count: r.revoked }));
    return true;
  };
  const action = (key: MessageKey, fn: (client: ApiClient, current: () => boolean) => Promise<void>): HTMLElement => {
    const b = button(t(key), () => { void run((phrase, current) => d.signed(phrase, (client) => fn(client, current))); });
    controls.push(b); return b;
  };
  const element = h('section', { 'aria-labelledby': id }, h('h2', { id }, t('qv.console.invite.title')));
  add(element, [
    labelled(`${t('qv.key.passphrase')} (${t('qv.console.invite.title')})`, pass),
    action('qv.console.invite.show', show),
    action('qv.console.invite.revoke', async (client, current) => { if (await revokeAll(client, current)) await show(client, current); }),
    labelled(t('qv.org.inviteCount'), count),
    action('qv.org.invites', (client, current) => issue(client, Number(count.value), current)),
    summary, out, links,
  ]);
  update();
  return { element, invalidate: () => { revision++; pass.value = ''; clear(links); } };
}
