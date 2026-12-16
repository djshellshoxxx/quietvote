// Contrast audit for packages/web/static/styles.css custom properties.
// Plain node, no dependencies. Usage: node contrast.mjs <path-to-styles.css>
// Reports WCAG 2.x contrast ratios for text pairs (4.5:1 AA normal text, 3:1 large/non-text) and
// flags :root selector blocks that are invalid CSS (for example "::root"), whose tokens never apply.
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('usage: node contrast.mjs <styles.css>');
  process.exit(2);
}
const css = readFileSync(file, 'utf8');

function parseHex(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`unsupported colour ${hex}`);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}
function lum([r, g, b]) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a, b) {
  const [hi, lo] = [lum(parseHex(a)), lum(parseHex(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Collect every rule whose selector starts with :root (valid or not), in file order.
const blocks = [];
const re = /([^{}]+)\{([^{}]*)\}/g;
let m;
while ((m = re.exec(css)) !== null) {
  const mediaMatch = m[1].match(/@media\s*\(([^)]*)\)/);
  const sel = m[1].replace(/@media[^{]*\{?/, '').trim();
  if (/(^|[\s,])(::?root)/.test(sel) || sel.includes(':root')) {
    const vars = {};
    for (const decl of m[2].split(';')) {
      const kv = decl.split(':');
      if (kv.length >= 2 && kv[0].trim().startsWith('--')) vars[kv[0].trim()] = kv.slice(1).join(':').trim();
    }
    blocks.push({ selector: sel, media: mediaMatch ? mediaMatch[1] : '', vars, valid: !sel.includes('::root') });
  }
}

const report = [];
for (const b of blocks) {
  report.push(`block selector="${b.selector}" media="${b.media}" valid=${b.valid} tokens=${Object.keys(b.vars).length}`);
}

// Theme sets: the first valid :root block is the light default; dark and high-contrast blocks are
// evaluated as declared, regardless of whether the selector is valid, so the ratio of the intended
// palette is still reported (the validity line above shows whether it can apply at all).
const sets = blocks.map((b, i) => ({ name: `${b.selector}${b.media ? ' @' + b.media : ''}#${i}`, valid: b.valid, vars: b.vars }));
const pairs = [
  ['--fg', '--bg', 'body text', 4.5],
  ['--muted', '--bg', 'hint text (.hint)', 4.5],
  ['--accent', '--bg', 'link and outline button text', 4.5],
  ['--accent-fg', '--accent', 'primary button text', 4.5],
  ['--err', '--bg', 'error text/border colour', 4.5],
  ['--border', '--bg', 'input and fieldset border (non-text)', 3],
  ['--focus', '--bg', 'focus indicator (non-text)', 3],
];
for (const s of sets) {
  if (!s.vars['--bg']) continue;
  report.push(`\nset ${s.name} valid=${s.valid}`);
  for (const [fg, bg, label, min] of pairs) {
    if (!s.vars[fg] || !s.vars[bg]) continue;
    const r = ratio(s.vars[fg], s.vars[bg]);
    const ok = r >= min ? 'PASS' : 'FAIL';
    report.push(`  ${label}: ${fg} ${s.vars[fg]} on ${bg} ${s.vars[bg]} = ${r.toFixed(2)}:1 (min ${min}:1) ${ok}`);
  }
}
console.log(report.join('\n'));
