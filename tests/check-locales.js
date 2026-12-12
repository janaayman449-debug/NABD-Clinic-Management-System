'use strict';

/**
 * Static localization checks.
 *
 * These checks do not need a database or an HTTP server. They catch the most
 * common regressions: missing/extra locale keys, untranslated phrase entries,
 * a tt("...") phrase that was never generated into the catalog, or a semantic
 * t("...") key that exists in only one language.
 */

const fs = require('fs');
const path = require('path');
const lib = require('../scripts/i18n-lib');

const ROOT = path.resolve(__dirname, '..');
const VIEWS = path.join(ROOT, 'views');
const en = require('../locales/en');
const ar = require('../locales/ar');
const phrasesEn = require('../locales/phrases.en');
const phrasesAr = require('../locales/phrases.ar');

const failures = [];
let checks = 0;

function check(condition, message) {
  checks += 1;
  if (!condition) failures.push(message);
}

function walk(dir, extension, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, extension, acc);
    else if (entry.name.endsWith(extension)) acc.push(full);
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

function stripEjs(value) {
  return value.replace(/<%(?:[\s\S]*?)%>/g, ' ');
}

/* -------------------------------------------------------------------------- */
/* Semantic dictionaries                                                      */
/* -------------------------------------------------------------------------- */
const enKeys = Object.keys(en);
const arKeys = Object.keys(ar);

check(enKeys.length > 200, `English semantic dictionary is unexpectedly small (${enKeys.length})`);
check(arKeys.length === enKeys.length, `Semantic key count differs: en=${enKeys.length}, ar=${arKeys.length}`);

for (const key of enKeys) {
  check(Object.prototype.hasOwnProperty.call(ar, key), `Missing Arabic semantic key: ${key}`);
  check(String(en[key] || '').trim().length > 0, `Empty English semantic value: ${key}`);
  check(String(ar[key] || '').trim().length > 0, `Empty Arabic semantic value: ${key}`);
  check(en[key] !== ar[key], `Untranslated semantic key (en === ar): ${key}`);
}
for (const key of arKeys) {
  check(Object.prototype.hasOwnProperty.call(en, key), `Extra Arabic semantic key: ${key}`);
}

/* -------------------------------------------------------------------------- */
/* Phrase catalog                                                             */
/* -------------------------------------------------------------------------- */
const phraseKeys = Object.keys(phrasesEn);
const arPhraseKeys = Object.keys(phrasesAr);

check(phraseKeys.length > 1000, `Phrase catalog is unexpectedly small (${phraseKeys.length})`);
check(arPhraseKeys.length === phraseKeys.length, `Phrase count differs: en=${phraseKeys.length}, ar=${arPhraseKeys.length}`);

for (const key of phraseKeys) {
  check(Object.prototype.hasOwnProperty.call(phrasesAr, key), `Missing Arabic phrase: ${JSON.stringify(key)}`);
  check(String(phrasesEn[key] || '').trim().length > 0, `Empty English phrase: ${JSON.stringify(key)}`);
  check(String(phrasesAr[key] || '').trim().length > 0, `Empty Arabic phrase: ${JSON.stringify(key)}`);
  check(phrasesEn[key] !== phrasesAr[key], `Untranslated phrase (en === ar): ${JSON.stringify(key)}`);
}
for (const key of arPhraseKeys) {
  check(Object.prototype.hasOwnProperty.call(phrasesEn, key), `Extra Arabic phrase: ${JSON.stringify(key)}`);
}

/* -------------------------------------------------------------------------- */
/* View usage                                                                 */
/* -------------------------------------------------------------------------- */
const viewFiles = walk(VIEWS, '.ejs');

for (const file of viewFiles) {
  const relative = path.relative(ROOT, file);
  const source = fs.readFileSync(file, 'utf8');

  for (const match of source.matchAll(/\btt\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\s*\)/g)) {
    const value = unquote(match[1]);
    if (value === null) continue;
    const key = lib.normalisePhrase(value);
    check(Object.prototype.hasOwnProperty.call(phrasesEn, key), `${relative}: tt() phrase missing from EN catalog: ${JSON.stringify(key)}`);
    check(Object.prototype.hasOwnProperty.call(phrasesAr, key), `${relative}: tt() phrase missing from AR catalog: ${JSON.stringify(key)}`);
  }

  for (const match of source.matchAll(/\bt\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g)) {
    const value = unquote(match[1]);
    if (value === null) continue;
    check(Object.prototype.hasOwnProperty.call(en, value), `${relative}: t() key missing from EN dictionary: ${value}`);
    check(Object.prototype.hasOwnProperty.call(ar, value), `${relative}: t() key missing from AR dictionary: ${value}`);
  }

  // Every translatable literal text node and allow-listed attribute must be
  // produced by tt()/t()/an explicit localized expression. This catches static
  // English left directly in markup, which would never reach the runtime
  // missing-phrase warning.
  const unwrappedText = [];
  const unwrappedAttributes = [];
  lib.processTemplate(source, {
    text(phrase) {
      unwrappedText.push(phrase);
      return null;
    },
    attribute(phrase) {
      unwrappedAttributes.push(phrase);
      return null;
    }
  });
  check(unwrappedText.length === 0, `${relative}: unwrapped translatable text: ${JSON.stringify(unwrappedText.slice(0, 5))}`);
  check(unwrappedAttributes.length === 0, `${relative}: unwrapped translatable attribute: ${JSON.stringify(unwrappedAttributes.slice(0, 5))}`);

  for (const tag of ['pre', 'textarea', 'code']) {
    const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
    for (const match of source.matchAll(pattern)) {
      const text = lib.normalisePhrase(stripEjs(match[1]));
      if (lib.isTranslatablePhrase(text)) {
        failures.push(`${relative}: translatable <${tag}> text is not wrapped: ${JSON.stringify(text)}`);
      }
    }
  }

  for (const match of source.matchAll(/\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    const name = match[1].toLowerCase();
    if (!lib.ATTRIBUTE_NAMES.has(name)) continue;
    const value = match[3] !== undefined ? match[3] : match[4];
    if (!value || !value.includes('<%')) continue;
    const outside = lib.normalisePhrase(stripEjs(value));
    if (lib.isTranslatablePhrase(outside)) {
      failures.push(`${relative}: ${name} mixes EJS with untranslated text: ${JSON.stringify(outside)}`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Backend static messages                                                    */
/* -------------------------------------------------------------------------- */
const backendFiles = ['controllers', 'services', 'middleware', 'utils', 'models', 'routes']
  .flatMap((dir) => {
    const full = path.join(ROOT, dir);
    return fs.existsSync(full) ? walk(full, '.js') : [];
  });

const backendPatterns = [
  /req\.flash\(\s*['"](?:success|error|info)['"]\s*,\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")\s*\)/g,
  /new\s+[A-Z]\w*Error\(\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /\.withMessage\(\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /errors\.push\(\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /errors\.[A-Za-z_$][\w$]*\s*=\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /errors\[[^\]]+\]\s*=\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g,
  /check\.message\s*\|\|\s*(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g
];

for (const file of backendFiles) {
  const relative = path.relative(ROOT, file);
  const source = fs.readFileSync(file, 'utf8');
  for (const pattern of backendPatterns) {
    for (const match of source.matchAll(pattern)) {
      const literal = match[1];
      if (literal.startsWith('`') && literal.includes('${')) continue;
      const value = unquote(literal);
      if (value === null || !lib.isTranslatablePhrase(value)) continue;
      const key = lib.normalisePhrase(value);
      check(Object.prototype.hasOwnProperty.call(phrasesEn, key), `${relative}: backend message missing from EN catalog: ${JSON.stringify(key)}`);
      check(Object.prototype.hasOwnProperty.call(phrasesAr, key), `${relative}: backend message missing from AR catalog: ${JSON.stringify(key)}`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Client-side translation keys                                               */
/* -------------------------------------------------------------------------- */
const clientScript = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app.js'), 'utf8');
const clientKeys = new Set();
for (const match of clientScript.matchAll(/\btr\(\s*['"]([^'"]+)['"]/g)) {
  clientKeys.add(match[1]);
}
for (const key of clientKeys) {
  const semanticKey = `client.${key}`;
  check(Object.prototype.hasOwnProperty.call(en, semanticKey), `Client tr() key missing from EN dictionary: ${semanticKey}`);
  check(Object.prototype.hasOwnProperty.call(ar, semanticKey), `Client tr() key missing from AR dictionary: ${semanticKey}`);
}

/* -------------------------------------------------------------------------- */
/* Directional layout                                                         */
/* -------------------------------------------------------------------------- */
const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'app.css'), 'utf8');
const head = fs.readFileSync(path.join(VIEWS, 'partials', 'head.ejs'), 'utf8');

check(/margin-inline-start/.test(css), 'RTL shell should use logical inline margins');
check(/inset-inline-(?:start|end)/.test(css), 'RTL controls should use logical inset properties');
check(/\[dir="rtl"\]\s+input\[type="email"\]/.test(css), 'RTL email inputs should keep LTR data direction');
check(/\[dir="rtl"\]\s+\.bi-arrow-left::before/.test(css), 'RTL directional arrow icons should mirror');
check(/scaleX\(-1\)/.test(css), 'RTL arrow mirroring should use a horizontal transform');
check(/bootstrap\.rtl\.min\.css/.test(head), 'RTL pages should load Bootstrap RTL');
check(/bootstrap\.min\.css/.test(head), 'LTR pages should load Bootstrap LTR');
check(/htmlLocale/.test(head) && /\bdir\b/.test(head), 'Document language and direction should be explicit');

/* -------------------------------------------------------------------------- */
/* Report                                                                     */
/* -------------------------------------------------------------------------- */
if (failures.length) {
  console.log(`FAIL  Localization checks: ${failures.length} failure(s) across ${checks} assertions`);
  for (const failure of failures.slice(0, 100)) console.log(`      ${failure}`);
  if (failures.length > 100) console.log(`      ... ${failures.length - 100} more`);
  process.exitCode = 1;
} else {
  console.log(`PASS  Localization checks: ${checks} assertions`);
  console.log(`      Semantic keys: ${enKeys.length} EN / ${arKeys.length} AR`);
  console.log(`      Phrase catalog: ${phraseKeys.length} EN / ${arPhraseKeys.length} AR`);
  console.log(`      Views scanned: ${viewFiles.length}`);
  console.log(`      Backend files scanned: ${backendFiles.length}`);
  console.log(`      Client tr() keys checked: ${clientKeys.size}`);
}
