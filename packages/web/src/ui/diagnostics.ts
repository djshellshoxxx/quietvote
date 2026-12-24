// QV-10-REQ-015: shows the exact text before copying it. Nothing is sent anywhere.
import type { Translator } from '../i18n/index.ts';
import { h, type Child } from './dom.ts';

export function diagnosticsSection(text: string, tr: Translator, copy: (text: string, field: HTMLElement) => void): Child[] {
  const preview = h('pre', { class: 'diagnostics', dir: 'ltr', hidden: true }, text);
  return [h('p', { class: 'hint' }, tr.t('qv.diag.help')),
    h('button', { type: 'button', class: 'btn', onclick: () => { preview.hidden = false; copy(text, preview); } }, tr.t('qv.diag.copy')),
    preview];
}
