'use strict';

/** Find user-facing backend strings that are not in the phrase catalog. */

const fs = require('fs');
const path = require('path');
const lib = require('./i18n-lib');
const phrasesAr = require('../locales/phrases.ar');
const phrasesEn = require('../locales/phrases.en');

const ROOT = path.resolve(__dirname, '..');
const DIRS = ['controllers', 'services', 'middleware', 'utils', 'models', 'routes'];

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith('.js')) acc.push(full);
  }
  return acc;
}

function unquote(literal) {
  try {
    return Function(`"use strict"; return ${literal};`)();
  } catch (error) {
    return null;
  }
}

const PATTERNS = [
  /new\s+[A-Z]\w*Error\(\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /new\s+Error\(\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /\.withMessage\(\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /errors\.push\(\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /errors\.[A-Za-z_$][\w$]*\s*=\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /errors\[[^\]]+\]\s*=\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /message\s*:\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /error\s*:\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g
];

const missing = [];
const dynamic = [];
let covered = 0;

for (const dir of DIRS) {
  for (const file of walk(path.join(ROOT, dir))) {
    const source = fs.readFileSync(file, 'utf8');
    const relative = path.relative(ROOT, file);
    for (const pattern of PATTERNS) {
      for (const match of source.matchAll(pattern)) {
        const literal = match[1];
        if (literal.startsWith('`') && literal.includes('${')) {
          dynamic.push({ file: relative, literal });
          continue;
        }
        const value = unquote(literal);
        if (value === null) continue;
        if (!lib.isTranslatablePhrase(value)) continue;
        const key = lib.normalisePhrase(value);
        if (phrasesEn[key] && phrasesAr[key]) covered += 1;
        else missing.push({ file: relative, value });
      }
    }
  }
}

console.log(`Backend strings already covered: ${covered}`);
console.log(`\nBackend strings missing from phrase catalog: ${missing.length}`);
for (const item of missing) console.log(`  ${item.file}: ${JSON.stringify(item.value)}`);
console.log(`\nDynamic backend messages (need patterns/placeholders): ${dynamic.length}`);
for (const item of dynamic) console.log(`  ${item.file}: ${item.literal}`);

if (missing.length) process.exitCode = 1;
