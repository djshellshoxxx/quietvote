// Contrast audit for packages/web/static/styles.css custom properties.
// Plain node, no dependencies. Usage: node contrast.mjs <path-to-styles.css>
//
// What it does:
//  1. Parses every CSS rule with its enclosing at-rule context (@media), using a brace-depth walker.
//  2. For each cascade scenario (OS colour scheme, OS contrast preference, data-theme, data-contrast),
//     selects the applicable :root rules in file order and merges their custom properties. Tokens that a
//     scenario does not redefine are inherited from the base :root block, as in the real cascade.
//  3. Resolves currentColor and var(--x) references inside token values.
//  4. Computes WCAG 2.x contrast for each text/non-text pair, and prints SKIPPED for any pair whose tokens
//     are missing in a scenario. Nothing is skipped silently.
// Selectors it does not model are printed as UNMODELLED and ignored; the run exits 1 if any exist.
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('usage: node contrast.mjs <styles.css>');
  process.exit(2);
}
const css = readFileSync(file, 'utf8');

// ---- parsing -------------------------------------------------------------------------------------
function parseRules(text) {
  const out = [];
  const stack = [];
  let buf = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '{') {
      const prelude = buf.trim();
      buf = '';
      if (prelude.startsWith('@')) {
        stack.push(prelude);
        i++;
        continue;
      }
      let depth = 1;
      let j = i + 1;
      let body = '';
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}') depth--;
        if (depth > 0) body += text[j];
        j++;
      }
      out.push({ prelude, body, ctx: [...stack] });
      i = j;
      continue;
    }
    if (c === '}') {
      stack.pop();
      buf = '';
    } else {
      buf += c;
    }
    i++;
  }
  return out;
}

const rules = parseRules(css).filter((r) => r.prelude.includes(':root'));
const unmodelled = [];

// Map a rule's media context and selector to a predicate over the scenario.
function applies(rule, sc) {
  for (const m of rule.ctx) {
    if (m.includes('prefers-color-scheme:dark') && sc.os !== 'dark') return false;
    if (m.includes('prefers-color-scheme:light') && sc.os !== 'light') return false;
    if (m.includes('prefers-contrast:more') && sc.contrastPref !== 'more') return false;
    if (!/prefers-color-scheme|prefers-contrast/.test(m)) {
      unmodelled.push(`at-rule ${m}`);
      return false;
    }
  }
  const p = rule.prelude.replace(/\s+/g, '');
  if (p === ':root') return true;
  if (p === ':root:not([data-theme])') return sc.theme === 'none';
  if (p === ':root[data-theme="dark"]') return sc.theme === 'dark';
  if (p === ':root[data-theme="light"]') return sc.theme === 'light';
  if (p === ':root[data-contrast]') return sc.dataContrast === true;
  unmodelled.push(`selector ${rule.prelude}`);
  return false;
}

function mergeVars(sc) {
  const vars = {};
  const trace = [];
  for (const r of rules) {
    if (!applies(r, sc)) continue;
    const media = r.ctx.length ? ` ${r.ctx.join(' ')}` : '';
    trace.push(`${r.prelude}${media}`);
    for (const decl of r.body.split(';')) {
      const k = decl.indexOf(':');
      if (k < 0) continue;
      const name = decl.slice(0, k).trim();
      if (name.startsWith('--')) vars[name] = decl.slice(k + 1).trim();
    }
  }
  return { vars, trace };
}

function resolve(value, vars, depth = 0) {
  if (value === undefined || depth > 5) return undefined;
  if (value === 'currentColor') return resolve(vars['--fg'], vars, depth + 1);
  const v = /^var\((--[\w-]+)\)$/.exec(value);
  if (v) return resolve(vars[v[1]], vars, depth + 1);
  return value;
}

// ---- colour maths --------------------------------------------------------------------------------
function parseHex(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return undefined;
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
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---- scenarios and pairs -------------------------------------------------------------------------
const scenarios = [
  { name: 'light OS, no theme attr, no contrast pref', os: 'light', theme: 'none', dataContrast: false, contrastPref: 'no' },
  { name: 'dark OS, no theme attr', os: 'dark', theme: 'none', dataContrast: false, contrastPref: 'no' },
  { name: 'light OS, data-theme=dark', os: 'light', theme: 'dark', dataContrast: false, contrastPref: 'no' },
  { name: 'dark OS, data-theme=light', os: 'dark', theme: 'light', dataContrast: false, contrastPref: 'no' },
  { name: 'light OS, prefers-contrast:more', os: 'light', theme: 'none', dataContrast: false, contrastPref: 'more' },
  { name: 'light OS, data-contrast (High contrast toggle)', os: 'light', theme: 'none', dataContrast: true, contrastPref: 'no' },
  { name: 'dark OS, data-contrast (High contrast toggle)', os: 'dark', theme: 'none', dataContrast: true, contrastPref: 'no' },
];

// label, fg token, bg token, minimum ratio, kind
const pairs = [
  ['body text', '--fg', '--bg', 4.5, 'text'],
  ['hint text (.hint color)', '--muted', '--bg', 4.5, 'text'],
  ['link and outline button text', '--accent', '--bg', 4.5, 'text'],
  ['primary button text on accent fill', '--accent-fg', '--accent', 4.5, 'text'],
  ['input/fieldset border (non-text, 1.4.11)', '--border', '--bg', 3, 'non-text'],
  ['focus indicator outline (non-text, 1.4.11)', '--focus', '--bg', 3, 'non-text'],
  ['.error left border (non-text; .error text itself uses --fg)', '--err', '--bg', 3, 'non-text'],
];

let failures = 0;
let skipped = 0;
const out = [];
for (const sc of scenarios) {
  const { vars, trace } = mergeVars(sc);
  out.push(`\n== ${sc.name}`);
  out.push(`   applied rules: ${trace.join(' | ')}`);
  for (const [label, fgTok, bgTok, min] of pairs) {
    const fgRaw = resolve(vars[fgTok], vars);
    const bgRaw = resolve(vars[bgTok], vars);
    const fg = fgRaw && parseHex(fgRaw);
    const bg = bgRaw && parseHex(bgRaw);
    if (!fg || !bg) {
      skipped++;
      out.push(`   SKIPPED ${label}: ${fgTok}=${vars[fgTok]} ${bgTok}=${vars[bgTok]} (unresolved or not a hex colour)`);
      continue;
    }
    const r = ratio(fg, bg);
    const ok = r >= min;
    if (!ok) failures++;
    const inherited = !scenarioOwn(sc)[fgTok] && !scenarioOwn(sc)[bgTok] ? ' [both tokens from base :root block]' : '';
    out.push(`   ${ok ? 'PASS' : 'FAIL'} ${label}: ${fgTok} ${fgRaw} on ${bgTok} ${bgRaw} = ${r.toFixed(2)}:1 (min ${min}:1)${inherited}`);
  }
}

// Which tokens a scenario redefines itself (used only to flag inherited pairs).
function scenarioOwn(sc) {
  const own = {};
  for (const r of rules) {
    if (!applies(r, sc)) continue;
    if (r.prelude.replace(/\s+/g, '') === ':root') continue;
    for (const d of r.body.split(';')) {
      const k = d.indexOf(':');
      if (k > 0) own[d.slice(0, k).trim()] = true;
    }
  }
  return own;
}

const uniqueUnmodelled = [...new Set(unmodelled)];
console.log(out.join('\n'));
console.log(`\nsummary: scenarios=${scenarios.length} pairs_checked=${scenarios.length * pairs.length - skipped} failures=${failures} skipped=${skipped} unmodelled=${uniqueUnmodelled.length}`);
for (const u of uniqueUnmodelled) console.log(`UNMODELLED ${u}`);
process.exit(uniqueUnmodelled.length > 0 ? 1 : 0);
