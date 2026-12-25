/**
 * QV-13-REQ-072: the viewer's collation, for lists on screen only. Never for anything signed or hashed (byte order there), and
 * not for ballot options or contests, whose order is the organizer's.
 */
export function displayOrder<T>(items: readonly T[], name: (item: T) => string, locale: string): T[] {
  const collator = new Intl.Collator(locale);
  return [...items].sort((a, b) => collator.compare(name(a), name(b)));
}
