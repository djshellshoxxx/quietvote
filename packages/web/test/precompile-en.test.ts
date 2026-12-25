// The compiled English table ships many messages as text or AST only; both must reproduce the source exactly.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { precompileI18nPlugin } from '../src/build/precompile.ts';
import { EN, MESSAGE_KEYS } from '../src/i18n/en.ts';
import { createTranslator, format } from '../src/i18n/index.ts';

/** One value that satisfies every placeholder kind used by the catalog. */
const argsFor = (message: string): Record<string, unknown> => Object.fromEntries([...message.matchAll(/\{(\w+)(?:, *(\w+))?/g)]
  .map(([, name, kind]) => [name, kind === 'list' ? ['a', 'b'] : kind === 'date' || kind === 'time' ? new Date(0) : kind === 'select' ? 'other' : 2]));

test('compiled English keeps every source string and formats it like the source parser', async () => {
  const out = await build({ entryPoints: ['src/i18n/index.ts'], bundle: true, format: 'esm', write: false, plugins: [precompileI18nPlugin()], logLevel: 'silent' });
  const dir = mkdtempSync(resolve(tmpdir(), 'qv-en-parity-'));
  try {
    const path = resolve(dir, 'index.mjs');
    writeFileSync(path, out.outputFiles[0]!.contents);
    const compiled = await import(pathToFileURL(path).href) as { EN: typeof EN; createTranslator: typeof createTranslator };
    const tr = compiled.createTranslator('en');
    // The built table is stored keys-apart-from-messages and reordered; nothing may be lost or change sensitivity.
    const shipped = (table: typeof EN): unknown => Object.fromEntries(Object.entries(table).map(([k, v]) => [k, [v.message, v.sensitivity]]));
    assert.deepEqual(shipped(compiled.EN), shipped(EN));
    for (const key of MESSAGE_KEYS) {
      const source = EN[key].message;
      assert.equal(compiled.EN[key].message, source, key);
      const args = argsFor(source) as never;
      assert.equal(tr.t(key, args), format(source, args, { locale: 'en', isolate: true }), key);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
