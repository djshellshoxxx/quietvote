// @verifies QV-10-REQ-015
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnosticText, type DiagnosticInput } from '../src/flow/diagnostics.ts';

const input: DiagnosticInput = { version: '0.0.0', build: '0123456789ab', screen: 'vote', language: 'en', storage: 'saved',
  online: true, secureContext: true, indexedDb: true, subtleCrypto: true, worker: false, lastError: 'E-NET-OFFLINE' };

test('the text is exactly the allowlisted fields', () => {
  assert.equal(diagnosticText(input), ['app: quietvote-web (experimental)', 'version: 0.0.0', 'build: 0123456789ab', 'screen: vote',
    'language: en', 'storage: saved', 'online: yes', 'secure context: yes', 'IndexedDB: yes', 'SubtleCrypto: yes', 'Worker: no',
    'last error: E-NET-OFFLINE'].join('\n'));
});

test('canary: unlisted properties and hostile values in every field stay out', () => {
  const canary = 'CANARY-https://board.example/e/0123456789abcdef0123456789abcdef#inv=secret';
  const hostile = Object.fromEntries(Object.keys(input).map((key) => [key, canary]));
  const text = diagnosticText({ ...hostile, selections: [canary], ballotCode: canary, key: canary, electionId: canary, url: canary } as unknown as DiagnosticInput);
  assert.doesNotMatch(text, /CANARY|https|#inv|secret|0123456789abcdef/);
  assert.equal(text.split('\n').length, 12);
});
