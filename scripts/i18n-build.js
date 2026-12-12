'use strict';

/**
 * Build the static-copy phrase catalog.
 *
 * Source phrases come from:
 *   - literal text nodes and translatable attributes in every EJS view
 *   - literal labels inside display expressions
 *   - page titles passed to views
 *   - user-facing strings in controllers, services, routes and middleware
 *
 * Translations are cached in tests/.tmp/i18n-cache.json. The generated files
 * locales/phrases.en.js and locales/phrases.ar.js are the runtime source of
 * truth; the network is never contacted by the application at runtime.
 */

const fs = require('fs');
const path = require('path');
const lib = require('./i18n-lib');

const ROOT = path.resolve(__dirname, '..');
const VIEWS = path.join(ROOT, 'views');
const CACHE_FILE = path.join(ROOT, 'tests', '.tmp', 'i18n-cache.json');
const REPORT_FILE = path.join(ROOT, 'tests', '.tmp', 'i18n-build-report.json');
const EN_FILE = path.join(ROOT, 'locales', 'phrases.en.js');
const AR_FILE = path.join(ROOT, 'locales', 'phrases.ar.js');

let glossary = { overrides: {}, skip: [] };
try {
  glossary = require('./i18n-glossary');
  const backendOverrides = require('./i18n-backend-overrides');
  glossary.overrides = Object.assign({}, backendOverrides, glossary.overrides);
} catch (error) {
  // Glossary is optional.
}

function walk(dir, extension, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.tmp') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, extension, acc);
    else if (entry.name.endsWith(extension)) acc.push(full);
  }
  return acc;
}

function addPhrase(set, value) {
  if (typeof value !== 'string') return;
  const phrase = lib.normalisePhrase(value);
  if (!lib.isTranslatablePhrase(phrase)) return;
  if (glossary.skip && glossary.skip.includes(phrase)) return;
  set.add(phrase);
}

function collectFromViews() {
  const phrases = new Set();
  const titles = new Set();
  for (const file of walk(VIEWS, '.ejs')) {
    const source = fs.readFileSync(file, 'utf8');
    const result = lib.collectPhrases(source);
    result.phrases.forEach((value) => addPhrase(phrases, value));
    result.attributes.forEach((value) => addPhrase(phrases, value));
    result.expressions.forEach((value) => addPhrase(phrases, value));
    // The applied views store static copy inside tt("...") calls. Collect those
    // literals directly so a rebuild never drops them from the catalog.
    for (const match of source.matchAll(/\btt\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\s*\)/g)) {
      let value = null;
      try {
        value = Function(`"use strict"; return ${match[1]};`)();
      } catch (error) {
        value = null;
      }
      if (value) addPhrase(phrases, value);
    }
    for (const match of source.matchAll(/pageTitle\s*:\s*(['"])([\s\S]*?)\1/g)) {
      addPhrase(titles, match[2]);
    }
  }
  return { phrases, titles };
}

const BACKEND_PATTERNS = [
  /req\.flash\(\s*['"](?:success|error|info)['"]\s*,\s*(['"])([\s\S]*?)\1/g,
  /flash\(\s*['"](?:success|error|info)['"]\s*,\s*(['"])([\s\S]*?)\1/g,
  /\.withMessage\(\s*(['"])([\s\S]*?)\1\s*\)/g,
  /new\s+[A-Z]\w*Error\(\s*(['"])([\s\S]*?)\1/g,
  /errors\.push\(\s*(['"])([\s\S]*?)\1/g,
  /errors\.[A-Za-z_$][\w$]*\s*=\s*(['"])([\s\S]*?)\1/g,
  /errors\[[^\]]+\]\s*=\s*(['"])([\s\S]*?)\1/g,
  /check\.message\s*\|\|\s*(['"])([\s\S]*?)\1/g,
  /pageTitle\s*:\s*(['"])([\s\S]*?)\1/g,
  /message\s*:\s*(['"])([\s\S]*?)\1/g
];

function collectFromBackend() {
  const phrases = new Set();
  const dirs = ['controllers', 'services', 'routes', 'middleware', 'models', 'utils'];
  for (const dir of dirs) {
    const full = path.join(ROOT, dir);
    if (!fs.existsSync(full)) continue;
    for (const file of walk(full, '.js')) {
      const source = fs.readFileSync(file, 'utf8');
      for (const pattern of BACKEND_PATTERNS) {
        for (const match of source.matchAll(pattern)) {
          const value = match[2];
          if (!value) continue;
          if (value.includes('${') || value.includes('+')) continue;
          addPhrase(phrases, value);
        }
      }
      // Inline validation objects such as `errors: { form: '...' }` do not
      // match the assignment patterns above.
      for (const block of source.matchAll(/errors\s*:\s*\{([^{}]*)\}/g)) {
        for (const match of block[1].matchAll(/(['"])([\s\S]*?)\1/g)) {
          const value = match[2];
          if (!value) continue;
          if (value.includes('${') || value.includes('+')) continue;
          addPhrase(phrases, value);
        }
      }
    }
  }
  return phrases;
}

function loadCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  } catch (error) {
    return {};
  }
}

function saveCache(cache) {
  fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), 'utf8');
}

async function googleTranslate(text) {
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ar&dt=t&q='
    + encodeURIComponent(text);
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; NABD-i18n-build/1.0)',
      Accept: 'application/json'
    }
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('Unexpected translation response');
  return data[0].map((part) => (part && part[0]) || '').join('').trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function translateWithRetry(text, cache) {
  if (glossary.overrides && glossary.overrides[text]) {
    cache[text] = glossary.overrides[text];
    return cache[text];
  }
  if (cache[text]) return cache[text];
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const translated = await googleTranslate(text);
      if (!translated) throw new Error('Empty translation');
      cache[text] = translated;
      return translated;
    } catch (error) {
      lastError = error;
      await sleep(400 * (attempt + 1));
    }
  }
  throw lastError || new Error('Translation failed');
}

async function pool(items, concurrency, worker, onProgress) {
  let cursor = 0;
  let completed = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      await worker(items[index], index);
      completed += 1;
      if (onProgress && completed % 50 === 0) onProgress(completed, items.length);
    }
  });
  await Promise.all(runners);
}

function writeCatalog(file, entries) {
  const lines = ["'use strict';", '', '/* Generated by scripts/i18n-build.js. Do not edit by hand. */', 'module.exports = {'];
  Object.keys(entries).sort((a, b) => a.localeCompare(b)).forEach((key) => {
    lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(entries[key])},`);
  });
  lines.push('};', '');
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
}

async function main() {
  const { phrases, titles } = collectFromViews();
  const backend = collectFromBackend();
  const all = new Set([...phrases, ...titles, ...backend]);
  if (glossary.overrides) {
    for (const key of Object.keys(glossary.overrides)) addPhrase(all, key);
  }

  const cache = loadCache();
  const list = [...all].sort((a, b) => a.localeCompare(b));
  const missing = list.filter((phrase) => !cache[phrase] && !(glossary.overrides && glossary.overrides[phrase]));
  console.log(`Unique phrases: ${list.length}`);
  console.log(`Already cached: ${list.length - missing.length}`);
  console.log(`To translate: ${missing.length}`);

  if (process.env.I18N_OFFLINE === '1' && missing.length) {
    console.error('Offline mode: add manual translations for the following phrases:');
    for (const phrase of missing) console.error(`  ${JSON.stringify(phrase)}`);
    process.exit(1);
  }

  const failures = [];
  try {
    await pool(missing, 6, async (phrase) => {
      try {
        await translateWithRetry(phrase, cache);
      } catch (error) {
        failures.push({ phrase, error: error.message });
      }
    }, (done, total) => {
      console.log(`  translated ${done}/${total}`);
      if (done % 200 === 0) saveCache(cache);
    });
  } finally {
    saveCache(cache);
  }

  // Overrides are part of the catalog even though they never needed a network
  // request. Merge them into the cache before writing.
  for (const phrase of list) {
    if (glossary.overrides && glossary.overrides[phrase]) {
      cache[phrase] = glossary.overrides[phrase];
    }
  }
  saveCache(cache);

  const en = {};
  const ar = {};
  for (const phrase of list) {
    const translated = cache[phrase];
    if (!translated) continue;
    en[phrase] = phrase;
    ar[phrase] = translated;
  }

  writeCatalog(EN_FILE, en);
  writeCatalog(AR_FILE, ar);

  const untranslated = list.filter((phrase) => !ar[phrase]);
  const report = {
    generatedAt: new Date().toISOString(),
    uniquePhrases: list.length,
    translated: Object.keys(ar).length,
    untranslated,
    failures,
    overrides: glossary.overrides || {}
  };
  fs.mkdirSync(path.dirname(REPORT_FILE), { recursive: true });
  fs.writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2), 'utf8');

  console.log(`Wrote ${EN_FILE}`);
  console.log(`Wrote ${AR_FILE}`);
  console.log(`Translated: ${Object.keys(ar).length}/${list.length}`);
  if (untranslated.length) {
    console.log(`Untranslated: ${untranslated.length} (see ${REPORT_FILE})`);
    untranslated.slice(0, 20).forEach((phrase) => console.log(`  - ${phrase}`));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
