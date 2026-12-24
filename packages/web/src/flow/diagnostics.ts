// QV-10-REQ-015: local-only diagnostic text. The output is built field by field from this allowlist; every value is a
// fixed token, a boolean or a shape-checked build string, so ballot data, keys, codes, IDs and URLs have no way in.
import { EN } from '../i18n/en.ts';

const SCREENS = ['home', 'create', 'verify', 'help', 'overview', 'rules', 'key', 'vote', 'receipt', 'results', 'spoils', 'admin', 'notfound'] as const;
export type DiagnosticScreen = (typeof SCREENS)[number];
const STORAGE = ['saved', 'page-only', 'refused'] as const;

export interface DiagnosticInput {
  version: string;
  build: string;
  screen: DiagnosticScreen;
  language: string;
  storage: (typeof STORAGE)[number];
  online: boolean;
  secureContext: boolean;
  indexedDb: boolean;
  subtleCrypto: boolean;
  worker: boolean;
  /** UX error code of the last error box shown, such as `E-NET-OFFLINE`. */
  lastError?: string | undefined;
}

const shaped = (value: string, pattern: RegExp): string => (pattern.test(value) ? value : 'unknown');
const oneOf = (value: string, allowed: readonly string[]): string => (allowed.includes(value) ? value : 'unknown');
const yes = (value: boolean): string => (value === true ? 'yes' : 'no');

export function diagnosticText(i: DiagnosticInput): string {
  const error = i.lastError === undefined ? 'none' : Object.hasOwn(EN, `qv.err.${i.lastError}.title`) ? i.lastError : 'unknown';
  return [
    'app: quietvote-web (experimental)',
    `version: ${shaped(i.version, /^\d{1,4}(\.\d{1,4}){2}$/)}`,
    `build: ${shaped(i.build, /^[0-9a-f]{12}$/)}`,
    `screen: ${oneOf(i.screen, SCREENS)}`,
    `language: ${shaped(i.language, /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-(?:[A-Z]{2}|\d{3}))?$/)}`,
    `storage: ${oneOf(i.storage, STORAGE)}`,
    `online: ${yes(i.online)}`,
    `secure context: ${yes(i.secureContext)}`,
    `IndexedDB: ${yes(i.indexedDb)}`,
    `SubtleCrypto: ${yes(i.subtleCrypto)}`,
    `Worker: ${yes(i.worker)}`,
    `last error: ${error}`,
  ].join('\n');
}
