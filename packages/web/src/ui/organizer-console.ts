// The election admin view: lifecycle packets (ui/admin.ts), status, election controls and invitations.
import type { ApiClient } from '../api/client.ts';
import { adminSnapshot, type AdminSnapshot } from '../flow/admin.ts';
import { entryRecord } from '../flow/entries.ts';
import { ORGANIZER_SLOT, unlockKey } from '../flow/onboarding.ts';
import { withOrganizerClient } from '../flow/signed-client.ts';
import { organizerStatus } from '../flow/status.ts';
import type { Signer } from '../key/signer.ts';
import { ACTION_KEYS, adminPanel, type AdminViewDeps } from './admin.ts';
import { confirmDialog, type Confirm } from './confirm.ts';
import { controlPanel } from './control.ts';
import { clear, h } from './dom.ts';
import { invitePanel } from './invite-manage.ts';
import type { InviteRowsEnv } from './invites.ts';
import { statusView } from './status.ts';

export type ConsoleDeps = Omit<AdminViewDeps, 'api' | 'onSnapshot'> & {
  api: ApiClient; apiBase: string; origin: string; invites: InviteRowsEnv; confirm?: Confirm;
};

export function organizerConsole(d: ConsoleDeps): { element: HTMLElement; invalidate: () => void } {
  const unlock = d.unlock ?? (async (passphrase: string): Promise<Signer> =>
    (await unlockKey({ storage: d.storage, slot: ORGANIZER_SLOT, passphrase, rewrap: false, deps: d.keyDeps() })).signer);
  const board = h('div', {});
  let shown = 0;
  const show = async (s: AdminSnapshot): Promise<void> => {
    const at = ++shown;
    // The public export omits decryption shares; count them from the log, or say the count is unknown.
    const decryptionRecords = await d.api.entries(d.apiId, { type: 'decryption_share' }).then((page) => page.entries.map(entryRecord), () => undefined);
    const status = await organizerStatus(s, { decryptionRecords });
    if (!d.current() || at !== shown) return;
    clear(board); board.append(statusView(d.tr, status, ACTION_KEYS));
    if (status.next) admin.suggest(status.next);
  };
  const failed = (e: unknown): void => { if (d.current()) { clear(board); board.append(d.error(e)); } };
  const admin = adminPanel({ ...d, unlock, onSnapshot: (s) => { void show(s).catch(failed); } });
  const accepted = (): void => { void d.api.exportJson(d.apiId).then((x) => show(adminSnapshot(x, admin.pin(), d.apiId))).catch(failed); };
  const confirm = d.confirm ?? confirmDialog;
  const control = controlPanel({ ...d, unlock, confirm, pin: admin.pin, accepted });
  const invites = invitePanel({
    tr: d.tr, say: d.say, apiId: d.apiId, env: d.invites, current: d.current, confirm, error: d.error,
    signed: (passphrase, use) => withOrganizerClient({ apiBase: d.apiBase, origin: d.origin, unlock: () => unlock(passphrase) }, use),
  });
  return {
    element: h('div', {}, admin.element, board, control.element, invites.element),
    invalidate: () => { admin.invalidate(); control.invalidate(); invites.invalidate(); },
  };
}
