// QV-13-REQ-082: election-authored strings (titles, option labels, names) are isolated and take their own direction.
// Manifest validation already rejects bidi controls; stripping them here also covers text that never passed it
// (the server's election summary title). Codes, IDs and hashes stay in their own `dir="ltr"` elements.
// Authored strings passed as message arguments are isolated by the translator instead.
import { h } from './dom.ts';

const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/g;

export function userText(text: string): HTMLElement {
  return h('bdi', { dir: 'auto' }, text.replace(BIDI_CONTROLS, ''));
}

/** A joined list of authored strings, each isolated so one item's direction cannot reorder its neighbours. */
export function userList(items: readonly string[]): (HTMLElement | string)[] {
  return items.flatMap((item, i) => (i === 0 ? [userText(item)] : [', ', userText(item)]));
}
