// @verifies QV-10-REQ-024
// No form may arrive with a choice already made. A source scan, so a new form is covered without being registered here.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/key/storage.ts';

/** Selects that show the value currently in force, or whose first option means "none". */
const SHOWS_CURRENT = new Set(['theme', 'languageSelect', 'reason']);

/**
 * The one named exception. QV-10 decision QV-ADR-P10-3 (and docs/10 §10.2) posts a test ballot unless the voter opts out,
 * which QV-10-REQ-024 ("no pre-checked options") contradicts. It is an owner question; do not change either side here.
 */
const EXCEPTION = "h('input', { type: 'checkbox', id: 'post-chk', checked: true })";

function preselections(source: string): string[] {
  const found: string[] = [];
  for (const [n, raw] of source.split('\n').entries()) {
    const line = raw.replace(EXCEPTION, '');
    const at = (why: string): void => { found.push(`${n + 1}: ${why}`); };
    if (/\b(checked|selected):\s*true\b/.test(line)) at('checked or selected from the start');
    if (/<(input|option)\b[^>]*\s(checked|selected)(?=[\s=/>])/.test(line)) at('checked or selected in markup');
    if (/\.value = [A-Z][A-Z_]+\[0\]|\.selectedIndex = /.test(line)) at('a first option chosen from script');
    // Ticking "show passphrase" after the voter asked for generated words is the voter's own act.
    if (/\.checked = true\b/.test(line) && !line.includes('generatePassphrase(')) at('ticked from script');
    const select = /const (\w+) = h\('select'/.exec(line);
    if (select && !SHOWS_CURRENT.has(select[1]!) && !/h\('select', \{[^}]*required: true[^}]*\}, h\('option', \{ value: '' \}\)/.test(line)) at(`select ${select[1]} opens on a real option`);
  }
  return found;
}

test('the scan finds each way a form can arrive filled in', () => {
  for (const bad of [
    "h('input', { type: 'checkbox', checked: true })", "h('option', { value: 'a', selected: true })", '<input type="radio" checked>',
    'action.value = WEB_CONTROLS[0];', 'pick.selectedIndex = 1;', 'box.checked = true;',
    "const tpl = h('select', {}, ...TEMPLATES.map(option));",
  ]) assert.equal(preselections(bad).length, 1, bad);
  assert.deepEqual(preselections("const tpl = h('select', { required: true }, h('option', { value: '' }), ...options);"), []);
  assert.deepEqual(preselections("h('input', { type: 'checkbox', checked: saved })"), []);
});

test('no form in the client arrives with a choice already made', () => {
  const found: string[] = [];
  for (const dir of ['../src/ui/', '../src/verifier/', '../src/build/']) {
    const base = new URL(dir, import.meta.url);
    for (const file of readdirSync(base).filter((f) => f.endsWith('.ts'))) found.push(...preselections(readFileSync(new URL(file, base), 'utf8')).map((f) => `${file}:${f}`));
  }
  assert.deepEqual(found, []);
  assert.equal(readFileSync(new URL('../src/ui/app.ts', import.meta.url), 'utf8').split(EXCEPTION).length, 2, 'the exception is one checkbox, still there');
});

test('the only device setting that starts on is the one docs/10 §10.2 specifies', () => {
  // "Remember receipts on this device" is default on outside shared mode (docs/10 line 522), against REQ-024's wording:
  // an owner question, held here so that no second default can join it unnoticed.
  assert.deepEqual(Object.entries(DEFAULT_SETTINGS).filter(([, v]) => v === true).map(([k]) => k), ['rememberReceipts']);
});
