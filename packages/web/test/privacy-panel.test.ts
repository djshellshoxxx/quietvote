// @verifies QV-10-REQ-002, QV-10-REQ-003
// Panel structure and the B3-14 one-ballot variant, on a minimal DOM adapter.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Manifest } from '@quietvote/protocol';
import { createTranslator } from '../src/i18n/index.ts';
import { privacyPanel, whoCanSee } from '../src/ui/privacy-panel.ts';
import { Node, installDom } from './helpers/text-dom.ts';

installDom();
const tr = createTranslator('en');
const manifest = (max: number): Manifest => ({ t: 2, n: 3, trustees: [{ name: 'Ada' }, { name: 'Ben' }, { name: 'Cy' }], ballots: { max_per_voter: max } }) as unknown as Manifest;
const render = (m: Manifest | undefined): Node => privacyPanel(m, tr) as unknown as Node;

test('claims and non-claims have the same markup shape and heading level', () => {
  const panel = render(manifest(4));
  const lists = panel.find((n) => n.tag === 'ul');
  assert.equal(lists.length, 2);
  assert.deepEqual(lists.map((n) => n.attrs.get('class')), ['privacy-list', 'privacy-list']);
  assert.deepEqual(panel.find((n) => n.tag === 'h3').slice(0, 2).map((n) => n.textContent), ['What this protects', 'What this does not protect']);
  assert.equal(lists[1]!.children.length, 7);
});

test('the legend names exactly the four visibility classes', () => {
  assert.deepEqual(render(manifest(4)).find((n) => n.tag === 'dt').map((n) => n.textContent),
    ['Everyone with the public record', 'Organizers', 'Trustees (acting together)', 'Server operator']);
  assert.match(whoCanSee('recorded', tr).textContent!, /Who can see it once recorded: \u2068?Everyone with the public record/);
  assert.match(whoCanSee('choice', tr).textContent!, /only trustees acting together could open it/);
});

test('B3-14: a one-ballot election never promises a change of vote', () => {
  const one = render(manifest(1)).textContent;
  assert.match(one, /This election allows one ballot\. Once it is recorded, you cannot change your vote\./);
  assert.doesNotMatch(one, /you can change your vote before it closes/);
  const many = render(manifest(2)).textContent;
  assert.match(many, /you can change your vote before it closes/);
  assert.doesNotMatch(many, /allows one ballot\./);
});

test('without verified rules no trustee numbers are invented', () => {
  const text = render(undefined).textContent;
  assert.doesNotMatch(text, /trustees \(|of the \d|or more trustees/);
  assert.match(text, /What this does not protect/);
});
