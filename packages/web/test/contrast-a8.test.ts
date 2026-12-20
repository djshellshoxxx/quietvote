import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// A8-23 (WCAG 1.4.11 Non-text Contrast, 3:1): the .error left border uses --err. Under the high-contrast
// toggle (:root[data-contrast]) --err must be redefined, otherwise the light-OS value #9b1c1c stays
// (2.58:1 on the #000 background). Audit script: docs/engineering/a8/contrast.mjs (not copied here).

const css = readFileSync(fileURLToPath(new URL('../static/styles.css', import.meta.url)), 'utf8');

function block(selector: string): string {
  const start = css.indexOf(`${selector}{`);
  assert.notEqual(start, -1, `missing block ${selector}`);
  return css.slice(start + selector.length + 1, css.indexOf('}', start));
}
function token(source: string, name: string): string {
  const m = new RegExp(`--${name}:\\s*#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\\b`).exec(source);
  assert.ok(m, `--${name} must be a hex colour in this block`);
  const digits = m[1]!;
  return digits.length === 3 ? `#${[...digits].map((d) => d + d).join('')}` : `#${digits}`;
}
function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

test('high-contrast block defines --err with at least 3:1 against its background (A8-23)', () => {
  const hc = block(':root[data-contrast]');
  const err = token(hc, 'err');
  const bg = token(hc, 'bg');
  assert.ok(ratio(err, bg) >= 3, `--err ${err} on --bg ${bg} is ${ratio(err, bg).toFixed(2)}:1`);
});
