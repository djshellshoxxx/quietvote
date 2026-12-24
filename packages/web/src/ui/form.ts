// Small pieces shared by the organizer console panels.
import { h, nextId } from './dom.ts';

/** A control with its visible label. */
export function labelled(label: string, input: HTMLElement): HTMLElement {
  input.id = nextId('field');
  return h('div', { class: 'field' }, h('label', { for: input.id }, label), input);
}

export const button = (label: string, onclick: () => void): HTMLElement => h('button', { type: 'button', class: 'btn', onclick }, label);

export const passwordInput = (): HTMLInputElement => h('input', { type: 'password', autocomplete: 'current-password' }) as HTMLInputElement;

/** Marks controls unavailable without removing them from the accessibility tree. */
export function setDisabled(controls: readonly HTMLElement[], disabled: boolean): void {
  for (const c of controls) { if (disabled) c.setAttribute('disabled', ''); else c.removeAttribute('disabled'); }
}
