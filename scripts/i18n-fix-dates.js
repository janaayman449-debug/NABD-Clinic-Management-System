'use strict';

/** Locale-aware date/number fixes for chart and card labels. */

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
  let output = source
    .replace(/toLocaleDateString\('en-GB'/g, "toLocaleDateString(htmlLocale || 'en-GB'")
    .replace(/formatMoney\(month\.total\)\.replace\('EGP ', ''\)/g, 'formatNumberLocale(month.total)')
    .replace(/<%= stats\.billed \? formatMoney\(stats\.billed\) : tt\("EGP 0\.00"\) %>/g, '<%= formatMoney(stats.billed || 0) %>')
    .replace(
      /title="<%= formatDate\(row\.date\) %>: <%= row\.total %> visits"/g,
      'title="<%= formatDate(row.date) %>: <%= row.total %> <%= plural(row.total, t(\'common.visit\'), t(\'common.visits\')) %>"'
    )
    .replace(
      /title="<%= formatDate\(row\.date\) %>: <%= row\.total %> visits, <%= row\.completed %> completed"/g,
      'title="<%= formatDate(row.date) %>: <%= row.total %> <%= plural(row.total, t(\'common.visit\'), t(\'common.visits\')) %>, <%= row.completed %> <%= t(\'status.completed\') %>"'
    )
    .replace(
      /title="<%= month\.month %>: <%= formatMoney\(month\.total\) %>"/g,
      'title="<%= fullMonthLabel(month.month) %>: <%= formatMoney(month.total) %>"'
    );

  if (output !== source) {
    fs.writeFileSync(file, output, 'utf8');
    changed += 1;
    console.log(`updated ${path.relative(ROOT, file)}`);
  }
}

console.log(`\nFiles changed: ${changed}`);
