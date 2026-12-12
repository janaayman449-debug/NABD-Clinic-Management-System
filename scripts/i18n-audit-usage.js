'use strict';

/**
 * Report localization coverage gaps that static compilation cannot see:
 *   - tt("...") phrases missing from the generated catalogs;
 *   - t("...") semantic keys missing from either dictionary;
 *   - literal English text left inside skipped tags such as <pre> and <textarea>;
 *   - attributes whose value mixes EJS output with raw English words.
 */

const fs = require('fs');
const path = require('path');
const lib = require('./i18n-lib');

const ROOT = path.resolve(__dirname, '..');
const VIEWS = path.join(ROOT, 'views');
const en = require('../locales/en');
const ar = require('../locales/ar');
const phrasesEn = require('../locales/phrases.en');
const phrasesAr = require('../locales/phrases.ar');

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith('.ejs')) acc.push(full);
  }
  return acc;
}

function unquote(literal) {
  try {
    // The literals are generated from our own templates.
    return Function(`"use strict"; return ${literal};`)();
  } catch (error) {
    return null;
  }
}

const missingTtEn = [];
const missingTtAr = [];
const missingKeysEn = [];
const missingKeysAr = [];
const skippedText = [];
const mixedAttributes = [];

function stripEjs(value) {
  return value.replace(/<%[\s\S]*?%>/g, ' ');
}

for (const file of walk(VIEWS)) {
  const source = fs.readFileSync(file, 'utf8');
  const relative = path.relative(ROOT, file);

  const ttPattern = /\btt\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\s*\)/g;
  for (const match of source.matchAll(ttPattern)) {
    const value = unquote(match[1]);
    if (value === null) continue;
    const key = lib.normalisePhrase(value);
    if (!Object.prototype.hasOwnProperty.call(phrasesEn, key)) missingTtEn.push({ file: relative, key });
    if (!Object.prototype.hasOwnProperty.call(phrasesAr, key)) missingTtAr.push({ file: relative, key });
  }

  const tPattern = /\bt\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g;
  for (const match of source.matchAll(tPattern)) {
    const value = unquote(match[1]);
    if (value === null) continue;
    if (!Object.prototype.hasOwnProperty.call(en, value)) missingKeysEn.push({ file: relative, key: value });
    if (!Object.prototype.hasOwnProperty.call(ar, value)) missingKeysAr.push({ file: relative, key: value });
  }

  // Literal content inside tags the transformer deliberately skips.
  for (const tag of ['pre', 'textarea', 'code']) {
    const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
    for (const match of source.matchAll(pattern)) {
      const text = lib.normalisePhrase(match[1].replace(/<%[\s\S]*?%>/g, ' '));
      if (lib.isTranslatablePhrase(text)) skippedText.push({ file: relative, tag, text });
    }
  }

  // Attribute values that contain EJS and raw English words outside the tags.
  const attrPattern = /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  for (const match of source.matchAll(attrPattern)) {
    const name = match[1].toLowerCase();
    if (!lib.ATTRIBUTE_NAMES.has(name)) continue;
    const value = match[3] !== undefined ? match[3] : match[4];
    if (!value || !value.includes('<%')) continue;
    const outside = lib.normalisePhrase(stripEjs(value));
    if (lib.isTranslatablePhrase(outside)) {
      mixedAttributes.push({ file: relative, attribute: name, value, outside });
    }
  }
}

function report(label, items) {
  console.log(`\n${label}: ${items.length}`);
  for (const item of items.slice(0, 80)) {
    console.log(`  ${item.file}${item.key ? ` :: ${item.key}` : ''}${item.text ? ` :: ${item.text}` : ''}${item.value ? ` :: ${item.value}` : ''}`);
  }
  if (items.length > 80) console.log(`  ... ${items.length - 80} more`);
}

report('Missing EN phrase catalog entries for tt()', missingTtEn);
report('Missing AR phrase catalog entries for tt()', missingTtAr);
report('Missing EN semantic keys for t()', missingKeysEn);
report('Missing AR semantic keys for t()', missingKeysAr);
report('Translatable text inside skipped tags', skippedText);
report('Attributes mixing EJS and untranslated literal text', mixedAttributes);

if (missingTtEn.length || missingTtAr.length || missingKeysEn.length || missingKeysAr.length || skippedText.length || mixedAttributes.length) {
  process.exitCode = 1;
}
