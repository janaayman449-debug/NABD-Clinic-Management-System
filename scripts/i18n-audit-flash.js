'use strict';

/** Check that static flash messages have phrase translations. */

const fs = require('fs');
const path = require('path');
const lib = require('./i18n-lib');
const phrasesAr = require('../locales/phrases.ar');
const phrasesEn = require('../locales/phrases.en');

const ROOT = path.resolve(__dirname, '..');
const DIRS = ['controllers', 'middleware', 'services'];

function walk(dir, acc = []) {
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

const staticMissing = [];
const dynamic = [];
const staticOk = [];

for (const dir of DIRS) {
  for (const file of walk(path.join(ROOT, dir))) {
    const source = fs.readFileSync(file, 'utf8');
    const relative = path.relative(ROOT, file);
    const pattern = /req\.flash\(\s*['"](?:success|error|info)['"]\s*,\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")\s*\)/g;
    for (const match of source.matchAll(pattern)) {
      const literal = match[1];
      if (literal.startsWith('`') && literal.includes('${')) {
        dynamic.push({ file: relative, value: literal });
        continue;
      }
      const value = unquote(literal);
      if (value === null) continue;
      const key = lib.normalisePhrase(value);
      const missing = !phrasesEn[key] || !phrasesAr[key];
      if (missing) staticMissing.push({ file: relative, value });
      else staticOk.push({ file: relative, value });
    }
  }
}

console.log(`Static flash messages with translations: ${staticOk.length}`);
console.log(`\nStatic flash messages missing translations: ${staticMissing.length}`);
for (const item of staticMissing) console.log(`  ${item.file}: ${JSON.stringify(item.value)}`);
console.log(`\nDynamic flash messages (need placeholders): ${dynamic.length}`);
for (const item of dynamic) console.log(`  ${item.file}: ${JSON.stringify(item.value)}`);

if (staticMissing.length) process.exitCode = 1;
