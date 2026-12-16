// Rough Flesch-Kincaid grade for voter-facing English strings in packages/web/src/i18n/en.ts.
// Plain node, no dependencies. Usage: node readability.mjs <path-to-en.ts> [keyPrefix ...]
// Syllables are estimated by a vowel-group heuristic, so treat grades as rough (+/- 1.5 grade).
// Formula: 0.39*(words/sentences) + 11.8*(syllables/words) - 15.59.
import { readFileSync } from 'node:fs';

const [file, ...prefixes] = process.argv.slice(2);
if (!file) {
  console.error('usage: node readability.mjs <en.ts> [keyPrefix ...]');
  process.exit(2);
}
const defaults = ['qv.ballot.', 'qv.audit.', 'qv.receipt.', 'qv.vote.', 'qv.home.', 'qv.how.', 'qv.err.E-VOT-', 'qv.device.cleared', 'qv.key.forgetBody', 'qv.storage.loss'];
const wanted = prefixes.length ? prefixes : defaults;
const src = readFileSync(file, 'utf8');
const MIN_WORDS = 6;

// Matches entries like 'qv.key': n('text', ...) or "qv.key": g("text", ...), with escaped quotes allowed.
const entry = /['"](qv\.[^'"]+)['"]\s*:\s*[ng]\(\s*(['"])((?:\\.|(?!\2).)*)\2/g;
const messages = new Map();
let m;
while ((m = entry.exec(src)) !== null) {
  messages.set(m[1], m[3].replace(/\\(['"])/g, '$1'));
}

function syllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (w.length === 0) return 0;
  if (w.length <= 3) return 1;
  const stripped = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = stripped.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

function grade(text) {
  // Drop ICU placeholders like {time} or {k, plural, one {# option} other {# options}} before counting.
  const clean = text.replace(/\{[^{}]*\{[^{}]*\}[^{}]*\}/g, ' ').replace(/\{[^{}]*\}/g, ' ');
  const sentences = clean.split(/[.!?]+(?=\s|$)/).map((s) => s.trim()).filter((s) => /[A-Za-z]/.test(s));
  const words = clean.split(/\s+/).filter((x) => /[A-Za-z]/.test(x));
  const syll = words.reduce((acc, x) => acc + syllables(x), 0);
  if (words.length === 0 || sentences.length === 0) return { words: 0, sentences: 0, grade: NaN, note: 'empty' };
  // FK is unstable below about six words (a one-word label can score below zero), so short labels are excluded.
  if (words.length < MIN_WORDS) return { words: words.length, sentences: sentences.length, grade: NaN, note: `short<${MIN_WORDS}w` };
  const g = 0.39 * (words.length / sentences.length) + 11.8 * (syll / words.length) - 15.59;
  return { words: words.length, sentences: sentences.length, grade: g, note: '' };
}

const rows = [];
for (const [key, text] of messages) {
  if (!wanted.some((p) => key.startsWith(p))) continue;
  const r = grade(text);
  rows.push({ key, ...r, text });
}
rows.sort((a, b) => b.grade - a.grade);
console.log(`grade  words sents  key :: text   (labels under ${MIN_WORDS} words are not graded)`);
for (const r of rows) {
  const g = Number.isNaN(r.grade) ? `  ${r.note.padEnd(5)}`.slice(0, 7).padStart(7) : r.grade.toFixed(1).padStart(7);
  console.log(`${g}  ${String(r.words).padStart(4)}  ${String(r.sentences).padStart(4)}  ${r.key} :: ${r.text}`);
}
const graded = rows.filter((r) => !Number.isNaN(r.grade));
const mean = graded.reduce((a, r) => a + r.grade, 0) / Math.max(1, graded.length);
console.log(`\nkeys=${rows.length} graded=${graded.length} ungraded_short=${rows.length - graded.length} mean_grade=${mean.toFixed(1)} above_grade_8=${graded.filter((r) => r.grade > 8).length}`);
