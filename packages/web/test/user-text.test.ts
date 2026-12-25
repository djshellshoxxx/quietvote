// @verifies QV-13-REQ-082
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { userList, userText } from '../src/ui/user-text.ts';
import { Node, installDom } from './helpers/text-dom.ts';

installDom();

test('authored text is isolated with its own direction and keeps no bidi controls', () => {
  const el = userText('שלום \u202eevil\u202c \u2067x\u2069') as unknown as Node;
  assert.equal(el.tag, 'bdi');
  assert.equal(el.attrs.get('dir'), 'auto');
  assert.equal(el.textContent, 'שלום evil x');
  const list = userList(['אבג', 'abc']) as unknown as (Node | string)[];
  assert.deepEqual(list.map((x) => (typeof x === 'string' ? x : x.tag)), ['bdi', ', ', 'bdi']);
});

test('voter views never insert a contest title or option label as a bare string', () => {
  for (const file of ['app.ts', 'charts.ts', 'spoil-shares.ts', 'rules-glance.ts']) {
    const source = readFileSync(new URL(`../src/ui/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /h\('(?:legend|label|caption|h1|h2|th)', \{[^}]*\}, (?:[^()]*' ', )?(?:c\??\.title|o\.label|r\.label|label\()/, file);
  }
});
