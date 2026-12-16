import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CheckedReceiptStanding } from '../src/flow/receipt-standing.ts';
import { EN } from '../src/i18n/en.ts';
import { createTranslator } from '../src/i18n/index.ts';
import { receiptStandingPanel } from '../src/ui/receipt-standing.ts';

// Minimal DOM: only what h() in ui/dom.ts and the panel use (createElement, createTextNode, append, setAttribute).
class El {
  children: El[] = [];
  attrs = new Map<string, string>();
  ownText = '';
  readonly tag: string;
  constructor(tag: string) { this.tag = tag; }
  get textContent(): string { return this.ownText + this.children.map((child) => child.textContent).join(''); }
  append(...children: El[]): void { this.children.push(...children); }
  setAttribute(key: string, value: string): void { this.attrs.set(key, value); }
  getAttribute(key: string): string | null { return this.attrs.get(key) ?? null; }
}
Object.defineProperty(globalThis, 'document', { configurable: true, value: {
  createElement: (tag: string) => new El(tag),
  createTextNode: (text: string) => { const node = new El('#text'); node.ownText = text; return node; },
} });

const manifestHash = 'cd'.repeat(32);
const counted = {
  state: 'counted',
  snapshot: { size: 7, root: 'ab'.repeat(32), origin: 'https://board.invalid', manifestHash },
  caveats: [],
  freshnessVerified: true,
  finalityVerified: true,
} as unknown as CheckedReceiptStanding;

test('standing panel prints the pin label and hash without a sentence-end artifact (A8-15, round 2 MAJOR-1)', () => {
  const tr = createTranslator('en');
  const text = receiptStandingPanel(counted, 'AB12', tr).textContent;
  assert.ok(!/\.: /.test(text), `sentence-end artifact before the hash: ${text}`);
  assert.ok(text.includes(`${tr.t('qv.receipt.standing.pin')}: ${manifestHash}`), text);
});
