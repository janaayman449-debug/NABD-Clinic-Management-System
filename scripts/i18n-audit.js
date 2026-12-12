'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const out = [];
function log(...args) { out.push(args.join(' ')); }

function walk(dir, filter, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'backups' || entry.name === '.tmp') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, filter, acc);
    else if (filter(entry.name)) acc.push(full);
  }
  return acc;
}

const views = walk(path.join(ROOT, 'views'), (n) => n.endsWith('.ejs'));
const jsFiles = walk(ROOT, (n) => n.endsWith('.js')).filter((f) => !f.includes('node_modules') && !f.includes('tests') && !f.includes('scripts'));

log(`views: ${views.length}`);
log(`js files: ${jsFiles.length}`);

const outputExpr = new Map();
const textNodes = [];
for (const file of views) {
  const source = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);
  for (const m of source.matchAll(/<%[=-]\s*([\s\S]*?)\s*%>/g)) {
    const expr = m[1].trim();
    if (!expr) continue;
    const key = expr.slice(0, 120);
    outputExpr.set(key, (outputExpr.get(key) || 0) + 1);
  }
  // crude text nodes between tags, ignoring ejs
  const withoutEjs = source.replace(/<%[\s\S]*?%>/g, ' ');
  for (const m of withoutEjs.matchAll(/>([^<>]+)</g)) {
    const text = m[1].replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
    if (text && /[A-Za-z]{2,}/.test(text)) textNodes.push({ file: rel, text });
  }
}

log(`\n=== OUTPUT EXPRESSIONS (${outputExpr.size} unique) ===`);
for (const [expr, count] of [...outputExpr.entries()].sort((a, b) => b[1] - a[1])) {
  log(`${count}\t${expr}`);
}

log(`\n=== TEXT NODES (${textNodes.length} total) ===`);
const byFile = new Map();
for (const item of textNodes) {
  if (!byFile.has(item.file)) byFile.set(item.file, []);
  byFile.get(item.file).push(item.text);
}
for (const [file, texts] of byFile) {
  log(`\n--- ${file} (${texts.length}) ---`);
  for (const text of texts) log(text);
}

// flash / user-facing backend strings
const backendLiterals = new Map();
for (const file of jsFiles) {
  const source = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);
  const patterns = [
    /req\.flash\(\s*['"](?:success|error|info)['"]\s*,\s*(['"])([\s\S]*?)\1/g,
    /flash\(\s*['"](?:success|error|info)['"]\s*,\s*(['"])([\s\S]*?)\1/g,
    /\.withMessage\(\s*(['"])([\s\S]*?)\1\s*\)/g,
    /new Error\(\s*(['"])([\s\S]*?)\1\s*\)/g,
    /message\s*:\s*(['"])([\s\S]*?)\1/g
  ];
  for (const re of patterns) {
    for (const m of source.matchAll(re)) {
      const value = m[2];
      if (value && /[A-Za-z]{2,}/.test(value)) {
        backendLiterals.set(value, (backendLiterals.get(value) || 0) + 1);
      }
    }
  }
}
log(`\n=== BACKEND STRING LITERALS (${backendLiterals.size} unique) ===`);
for (const [value, count] of [...backendLiterals.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  log(`${count}\t${value}`);
}

fs.writeFileSync(path.join(ROOT, 'tests', '.tmp', 'i18n-audit.txt'), out.join('\n'), 'utf8');
console.log('wrote tests/.tmp/i18n-audit.txt');
