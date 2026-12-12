'use strict';

/** Use the Latin-digit Arabic date locale for numeric date labels. */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const VIEWS = path.join(ROOT, 'views');

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith('.ejs')) acc.push(full);
  }
  return acc;
}

let changed = 0;
for (const file of walk(VIEWS)) {
  const source = fs.readFileSync(file, 'utf8');
  const output = source.replace(/toLocaleDateString\(htmlLocale \|\| 'en-GB'/g, "toLocaleDateString(dateLocale || 'en-GB'");
  if (output !== source) {
    fs.writeFileSync(file, output, 'utf8');
    changed += 1;
    console.log(`updated ${path.relative(ROOT, file)}`);
  }
}
console.log(`Files changed: ${changed}`);
