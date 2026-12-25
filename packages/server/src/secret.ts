// QV-30-REQ-005 (S2): a secret held so that inspection, JSON encoding and string interpolation show nothing of it. The
// value is a #private field with no toString or toJSON; reading it takes an explicit, greppable unsafeExport().
import { inspect } from 'node:util';

export class Secret<T> {
  readonly #value: T;
  constructor(value: T) {
    this.#value = value;
  }
  unsafeExport(): T {
    return this.#value;
  }
  [inspect.custom](): string {
    return '[REDACTED]';
  }
}
