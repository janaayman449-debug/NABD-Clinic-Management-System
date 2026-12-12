'use strict';

/**
 * Apply the static-copy localization transform to every EJS view.
 *
 * Only literal text nodes and a small allow-list of attributes are rewritten.
 * Dynamic `<%= ... %>` output is left alone except for known UI fields:
 * page titles, validation errors, statuses, payment methods, genders, channels
 * and role labels. Patient names, notes, addresses and other user data can
 * therefore never be translated by this pass.
 */

const fs = require('fs');
const path = require('path');
const lib = require('./i18n-lib');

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

function jsString(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function ejs(expression) {
  return `<%= ${expression} %>`;
}

const ENUM_RULES = [
  { test: /^[\w$.\[\]'"]+\.(status|payment_status|claim_status|delivery_status|integrity_status)$/, wrap: 'statusLabel' },
  { test: /^[\w$.\[\]'"]+\.method$/, wrap: 'methodLabel' },
  { test: /^[\w$.\[\]'"]+\.gender$/, wrap: 'genderLabel' },
  { test: /^[\w$.\[\]'"]+\.channel$/, wrap: 'channelLabel' },
  { test: /^[\w$.\[\]'"]+\.channel\.toUpperCase\(\)$/, wrap: 'channelLabel', strip: /\.toUpperCase\(\)$/ },
  { test: /^[\w$.\[\]'"]+\.role$/, wrap: 'roleLabel' },
  { test: /^[\w$.\[\]'"]+\.recipient_type$/, wrap: 'roleLabel' }
];

function transformExpression(inner, raw) {
  const expression = String(inner || '').trim();
  if (!expression) return raw;
  if (/^(include|csrfField)\s*\(/.test(expression)) return raw;
  if (/^(t|tt|roleLabels|statusLabels|methodLabels|genderLabels|channelLabels|statusLabel|methodLabel|genderLabel|channelLabel|roleLabel)\s*\(/.test(expression)) {
    return raw;
  }

  if (expression === 'pageTitle' || expression === 'message' || expression === 'formError') {
    return ejs(`tt(${expression})`);
  }
  if (/^errors\.[A-Za-z0-9_]+$/.test(expression)) {
    return ejs(`tt(${expression})`);
  }
  if (/^status\.charAt\(0\)\.toUpperCase\(\)\s*\+\s*status\.slice\(1\)$/.test(expression)) {
    return ejs('statusLabel(status)');
  }

  for (const rule of ENUM_RULES) {
    if (rule.test.test(expression)) {
      const target = rule.strip ? expression.replace(rule.strip, '') : expression;
      return ejs(`${rule.wrap}(${target})`);
    }
  }

  const wrapped = lib.wrapLiterals(expression, {
    literal(value) {
      return `tt(${jsString(value)})`;
    }
  });
  if (wrapped !== expression) return ejs(wrapped);
  return raw;
}

let changedFiles = 0;
let textReplacements = 0;
let attributeReplacements = 0;
let expressionReplacements = 0;

for (const file of walk(VIEWS)) {
  const source = fs.readFileSync(file, 'utf8');
  let fileText = 0;
  let fileAttributes = 0;
  let fileExpressions = 0;
  const output = lib.processTemplate(source, {
    text(phrase) {
      fileText += 1;
      return ejs(`tt(${jsString(phrase)})`);
    },
    attribute(phrase) {
      fileAttributes += 1;
      return ejs(`tt(${jsString(phrase)})`);
    },
    expression(inner, raw) {
      const replacement = transformExpression(inner, raw);
      if (replacement !== raw) fileExpressions += 1;
      return replacement;
    }
  });
  if (output !== source) {
    fs.writeFileSync(file, output, 'utf8');
    changedFiles += 1;
    textReplacements += fileText;
    attributeReplacements += fileAttributes;
    expressionReplacements += fileExpressions;
    console.log(`updated ${path.relative(ROOT, file)} (${fileText} text, ${fileAttributes} attrs, ${fileExpressions} exprs)`);
  }
}

console.log(`\nFiles changed: ${changedFiles}`);
console.log(`Text nodes wrapped: ${textReplacements}`);
console.log(`Attributes wrapped: ${attributeReplacements}`);
console.log(`Expressions wrapped: ${expressionReplacements}`);
