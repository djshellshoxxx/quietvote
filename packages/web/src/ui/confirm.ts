// Modal confirmation for consequential organizer actions. Cancel is focused first and Escape cancels; focus returns to the opener.
import { add, h, nextId } from './dom.ts';

export type Confirm = (o: { title: string; lines: string[]; confirm: string; cancel: string }) => Promise<boolean>;

export const confirmDialog: Confirm = (o) => new Promise<boolean>((resolve) => {
  const opener = document.activeElement as HTMLElement | null;
  const id = nextId('confirm');
  const dialog = h('dialog', { 'aria-labelledby': id }) as HTMLDialogElement;
  const finish = (value: boolean): void => { dialog.close(); dialog.remove(); opener?.focus?.(); resolve(value); };
  const cancel = h('button', { type: 'button', class: 'btn', onclick: () => finish(false) }, o.cancel);
  add(dialog, [h('h2', { id }, o.title), ...o.lines.map((line) => h('p', {}, line)),
    h('div', { class: 'row' }, cancel, h('button', { type: 'button', class: 'btn primary', onclick: () => finish(true) }, o.confirm))]);
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(false); });
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
});
