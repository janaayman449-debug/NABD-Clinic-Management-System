'use strict';

/**
 * Static compile check:
 *  - every project JavaScript file passes `node --check`
 *  - every EJS template compiles with the installed EJS engine
 *
 * This is deliberately separate from tests/run-tests.js, which exercises the
 * running application over HTTP.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ejs = require('ejs');

const projectRoot = path.join(__dirname, '..');
const ignoredDirectories = new Set(['node_modules', '.tmp', 'storage']);

function walk(directory, extension, output = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (ignoredDirectories.has(entry.name)) continue;
      walk(fullPath, extension, output);
    } else if (entry.isFile() && entry.name.endsWith(extension)) {
      output.push(fullPath);
    }
  }
  return output;
}

function relative(file) {
  return path.relative(projectRoot, file).replace(/\\/g, '/');
}

const jsFiles = walk(projectRoot, '.js');
const viewFiles = walk(path.join(projectRoot, 'views'), '.ejs');
const failures = [];

for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (error) {
    failures.push({ file: relative(file), message: error.stderr?.toString() || error.message });
  }
}

for (const file of viewFiles) {
  try {
    ejs.compile(fs.readFileSync(file, 'utf8'), { filename: file });
  } catch (error) {
    failures.push({ file: relative(file), message: error.message });
  }
}

// Error pages are the last line of defence. Render them with only the locals
// that the central error handler supplies, so a broken shared local cannot turn
// a 404/500 into another exception.
for (const name of ['403', '404', '500']) {
  const file = path.join(projectRoot, 'views', 'errors', `${name}.ejs`);
  try {
    ejs.render(fs.readFileSync(file, 'utf8'), {
      pageTitle: 'Error',
      role: 'patient',
      tt: (value) => value,
      t: (key) => key,
      pageTitleText: (value) => value,
      plural: (count, singular, pluralValue) => (Number(count) === 1 ? singular : pluralValue),
      htmlLocale: 'en-GB',
      dateLocale: 'en-GB',
      isRtl: false,
      dir: 'ltr',
      otherLang: 'ar',
      roleLabels: {},
      clientI18n: { lang: 'en', dir: 'ltr' }
    }, { filename: file });
  } catch (error) {
    failures.push({ file: relative(file), message: `render smoke failed: ${error.message}` });
  }
}

console.log(`JavaScript files checked: ${jsFiles.length}`);
console.log(`EJS templates compiled: ${viewFiles.length}`);
if (failures.length) {
  console.log(`Failures: ${failures.length}`);
  failures.forEach(failure => {
    console.log(`\n${failure.file}\n${failure.message}`);
  });
  process.exitCode = 1;
} else {
  console.log('Result: all JavaScript files parsed and all EJS templates compiled.');
}
