'use strict';

/**
 * Replace English-only plural suffixes in views with the locale-aware
 * `plural(count, singular, plural)` helper.
 */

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

const KEYS = {
  result: ['result', 'results'],
  appointment: ['appointment', 'appointments'],
  message: ['message', 'messages'],
  event: ['event', 'events'],
  backup: ['backup', 'backups'],
  branch: ['branch', 'branches'],
  patient: ['patient', 'patients'],
  invoice: ['invoice', 'invoices'],
  payment: ['payment', 'payments'],
  record: ['record', 'records'],
  account: ['account', 'accounts'],
  notification: ['notification', 'notifications'],
  prescription: ['prescription', 'prescriptions'],
  transaction: ['transaction', 'transactions'],
  item: ['item', 'items'],
  request: ['request', 'requests'],
  visit: ['visit', 'visits'],
  row: ['row', 'rows'],
  policy: ['policy', 'policies'],
  'working day': ['workingDay', 'workingDays'],
  'failed notification': ['failedNotification', 'failedNotifications'],
  'open invoice': ['openInvoice', 'openInvoices'],
  'paid invoice': ['paidInvoice', 'paidInvoices'],
  'completed visit': ['completedVisit', 'completedVisits']
};

let replacements = 0;
const unmatched = [];

for (const file of walk(VIEWS)) {
  const source = fs.readFileSync(file, 'utf8');
  let output = source;

  // 1. Nouns already wrapped by tt("...") followed by the English plural tag.
  output = output.replace(
    /<%= tt\("([^"]+)"\) %><%= ([\w.$]+(?:\.[\w$]+)*) === 1 \? '' : '(?:s|es)' %>/g,
    (match, noun, count) => {
      const key = KEYS[noun.toLowerCase()];
      if (!key) {
        unmatched.push({ file, match });
        return match;
      }
      replacements += 1;
      return `<%= plural(${count}, t('common.${key[0]}'), t('common.${key[1]}')) %>`;
    }
  );

  // 2. Truncated "polic" + y/ies.
  output = output.replace(
    /polic<%= ([\w.$]+(?:\.[\w$]+)*) === 1 \? 'y' : 'ies' %>/g,
    (match, count) => {
      replacements += 1;
      return `<%= plural(${count}, t('common.policy'), t('common.policies')) %>`;
    }
  );

  // 3. Literal noun followed by the English plural tag.
  output = output.replace(
    /([A-Za-z][A-Za-z ]*?)(<%= ([\w.$]+(?:\.[\w$]+)*) === 1 \? '' : '(?:s|es)' %>)/g,
    (match, noun, tag, count) => {
      const key = KEYS[noun.trim().toLowerCase()];
      if (!key) {
        unmatched.push({ file, match });
        return match;
      }
      replacements += 1;
      return `plural(${count}, t('common.${key[0]}'), t('common.${key[1]}'))`;
    }
  );

  // 4. The generic replacement above drops the outer EJS delimiters because the
  // captured noun is literal text. Re-add them for every bare plural expression.
  output = output.replace(
    /(?<!<%= )plural\(([\w.$]+(?:\.[\w$]+)*), t\('common\.[^']+'\), t\('common\.[^']+'\)\)/g,
    (match) => `<%= ${match} %>`
  );

  if (output !== source) {
    fs.writeFileSync(file, output, 'utf8');
    console.log(`updated ${path.relative(ROOT, file)}`);
  }
}

console.log(`\nReplacements: ${replacements}`);
if (unmatched.length) {
  console.log(`Unmatched patterns: ${unmatched.length}`);
  for (const item of unmatched) console.log(`  ${path.relative(ROOT, item.file)}: ${item.match}`);
  process.exitCode = 1;
}
