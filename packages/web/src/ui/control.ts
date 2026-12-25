// Signed pause / resume / cancel / abort / invalidate, each behind a confirmation that states what it does.
// The exact signed packet is kept until the server answers, so an uncertain delivery is retried byte for byte.
import { CONTROL_REASONS, type ControlReason } from '@quietvote/protocol';
import type { ApiClient } from '../api/client.ts';
import { ApiError, isDefiniteRefusal } from '../api/errors.ts';
import { AdminError, adminSnapshot, submitAdminPacket } from '../flow/admin.ts';
import { ControlError, WEB_CONTROLS, prepareControl, reasonRequired, type PreparedControl, type WebControl } from '../flow/control.ts';
import type { MessageKey, Translator } from '../i18n/index.ts';
import type { Signer } from '../key/signer.ts';
import type { Confirm } from './confirm.ts';
import { add, clear, h, nextId, type Announcer } from './dom.ts';
import { button, labelled, passwordInput, setDisabled } from './form.ts';

const KEYS: Record<WebControl, { name: MessageKey; effect: MessageKey }> = {
  pause: { name: 'qv.console.pause', effect: 'qv.console.pauseEffect' },
  resume: { name: 'qv.console.resume', effect: 'qv.console.resumeEffect' },
  cancel: { name: 'qv.console.cancelElection', effect: 'qv.console.cancelEffect' },
  abort: { name: 'qv.console.abort', effect: 'qv.console.abortEffect' },
  invalidate: { name: 'qv.console.invalidate', effect: 'qv.console.invalidateEffect' },
};
const PROBLEMS: Record<ControlError['code'], MessageKey> = {
  state: 'qv.admin.refused', reason: 'qv.console.control.reason', key: 'qv.admin.refused',
  quorum: 'qv.console.control.quorum', stale: 'qv.admin.refused',
};

export interface ControlPanelDeps {
  tr: Translator; say: Announcer; api: Pick<ApiClient, 'exportJson' | 'postEntry'>; apiId: string;
  pin: () => string; unlock: (passphrase: string) => Promise<Signer>; current: () => boolean;
  confirm: Confirm; error: (e: unknown) => HTMLElement; download: (name: string, text: string) => void;
  accepted: () => void;
}

export function controlPanel(d: ControlPanelDeps): { element: HTMLElement; invalidate: () => void } {
  const t = (key: MessageKey): string => d.tr.t(key);
  const id = nextId('control');
  const action = h('select', { required: true }, h('option', { value: '' }), ...WEB_CONTROLS.map((a) => h('option', { value: a }, t(KEYS[a].name)))) as HTMLSelectElement;
  action.value = '';
  const reason = h('select', {}, h('option', { value: '' }, t('qv.console.noReason')), ...CONTROL_REASONS.map((code) => h('option', { value: code }, code))) as HTMLSelectElement;
  reason.value = '';
  const pass = passwordInput();
  const out = h('div', {});
  let busy = false, revision = 0, pending: PreparedControl | undefined;
  const say = (key: MessageKey, urgent = false, extra?: HTMLElement): void => {
    clear(out); add(out, [h('p', { class: urgent ? 'error' : 'hint' }, t(key)), extra]); d.say.say(t(key), urgent);
  };
  const update = (): void => {
    setDisabled([action, reason, pass, review], busy || pending !== undefined);
    setDisabled([retry, save, discard], busy || pending === undefined);
    if (pending === undefined) held.setAttribute('hidden', ''); else held.removeAttribute('hidden');
    element.setAttribute('aria-busy', String(busy));
  };
  const run = async (fn: (current: () => boolean) => Promise<void>): Promise<void> => {
    if (busy || !d.current()) return;
    busy = true; update();
    const at = revision, current = (): boolean => d.current() && revision === at;
    try { await fn(current); }
    catch (e) {
      if (!current()) return;
      if (e instanceof ControlError) say(PROBLEMS[e.code], true);
      else if (e instanceof AdminError) say('qv.admin.refused', true);
      else { clear(out); out.append(d.error(e)); }
    } finally { busy = false; update(); }
  };
  const send = async (current: () => boolean): Promise<void> => {
    if (!pending) return;
    try {
      await submitAdminPacket(d.api, d.apiId, pending.packet, pending.snapshot);
    } catch (e) {
      if (!current()) return;
      // A refusal is final for these bytes; anything else may have arrived.
      if (e instanceof ApiError && isDefiniteRefusal(e)) { pending = undefined; say('qv.console.rejected', true, h('code', {}, e.code)); }
      else say('qv.admin.uncertain', true);
      return;
    }
    if (!current()) return;
    pending = undefined; say('qv.admin.accepted'); d.accepted();
  };
  const review = button(t('qv.console.reviewControl'), () => { void run(async (current) => {
    if (pending) return;
    if (action.value === '') return void action.reportValidity?.();
    const phrase = pass.value; pass.value = '';
    const chosen = action.value as WebControl;
    const code = reason.value === '' ? undefined : reason.value as ControlReason;
    if (code === undefined && reasonRequired(chosen)) throw new ControlError('reason');
    const snapshot = adminSnapshot(await d.api.exportJson(d.apiId), d.pin(), d.apiId);
    if (!current()) return;
    const signer = await d.unlock(phrase);
    let prepared: PreparedControl;
    try {
      if (!current()) return;
      prepared = await prepareControl({ snapshot, action: chosen, reason: code, signer, current });
    } finally { signer.lock(); }
    if (!current()) return;
    const ok = await d.confirm({ title: t(KEYS[chosen].name), lines: [snapshot.manifest.title, t(KEYS[chosen].effect), t('qv.console.publicRecord'), code ?? t('qv.console.noReason')], confirm: t(KEYS[chosen].name), cancel: t('qv.key.cancel') });
    if (!current()) return;
    if (!ok) return void say('qv.console.notSent');
    pending = prepared;
    await send(current);
  }); });
  const retry = button(t('qv.console.retrySame'), () => { void run(send); });
  const save = button(t('qv.admin.save'), () => { if (pending) d.download(`quietvote-${d.apiId}-control.json`, JSON.stringify(pending.packet)); });
  const discard = button(t('qv.key.cancel'), () => { if (busy) return; pending = undefined; clear(out); update(); });
  // Shown only while a signed packet is held, so the page does not offer two idle sets of these buttons.
  const held = h('div', { hidden: true }, h('div', { class: 'row' }, retry, save, discard));
  const element = h('section', { 'aria-labelledby': id }, h('h2', { id }, t('qv.console.controls')),
    labelled(t('qv.console.controls'), action), labelled(t('qv.console.reason'), reason), labelled(`${t('qv.key.passphrase')} (${t('qv.console.controls')})`, pass), review,
    held, out);
  update();
  return { element, invalidate: () => { revision++; pass.value = ''; } };
}
