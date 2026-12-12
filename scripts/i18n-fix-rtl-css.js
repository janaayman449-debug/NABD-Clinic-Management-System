'use strict';

/**
 * Replace physical left/right layout rules with logical properties so the same
 * stylesheet serves LTR English and RTL Arabic without duplicating rules.
 */

const fs = require('fs');
const path = require('path');

const FILE = path.resolve(__dirname, '..', 'public', 'css', 'app.css');
let source = fs.readFileSync(FILE, 'utf8');

const replacements = [
  ['.app-main {\n  min-height: 100vh;\n  margin-left: var(--sidebar-width);', '.app-main {\n  min-height: 100vh;\n  margin-inline-start: var(--sidebar-width);'],
  ['.notification-dot {\n  position: absolute; top: 9px; right: 10px;', '.notification-dot {\n  position: absolute; top: 9px; inset-inline-end: 10px;'],
  ['.password-field .form-control { padding-right: 2.8rem; }', '.password-field .form-control { padding-inline-end: 2.8rem; }'],
  ['position: absolute; right: .6rem; top: 50%; transform: translateY(-50%);', 'position: absolute; inset-inline-end: .6rem; top: 50%; transform: translateY(-50%);'],
  ['position: absolute; left: .85rem; top: 50%; transform: translateY(-50%);', 'position: absolute; inset-inline-start: .85rem; top: 50%; transform: translateY(-50%);'],
  ['.search-field .form-control { padding-left: 2.3rem; }', '.search-field .form-control { padding-inline-start: 2.3rem; }'],
  ['.list-row-meta { font-size: .74rem; color: var(--nabd-muted); text-align: right; white-space: nowrap; }', '.list-row-meta { font-size: .74rem; color: var(--nabd-muted); text-align: end; white-space: nowrap; }'],
  ['.timeline { position: relative; padding-left: 1.4rem; }', '.timeline { position: relative; padding-inline-start: 1.4rem; }'],
  [".timeline::before { content: ''; position: absolute; left: 6px; top: 6px; bottom: 6px; width: 2px; background: var(--nabd-line); }", ".timeline::before { content: ''; position: absolute; inset-inline-start: 6px; top: 6px; bottom: 6px; width: 2px; background: var(--nabd-line); }"],
  ['position: absolute; left: -1.4rem; top: .2rem;', 'position: absolute; inset-inline-start: -1.4rem; top: .2rem;'],
  ['transition: all .16s ease; text-align: left;', 'transition: all .16s ease; text-align: start;'],
  ['.error-brand { align-self: flex-start; position: absolute; top: 1.6rem; left: 1.8rem; }', '.error-brand { align-self: flex-start; position: absolute; top: 1.6rem; inset-inline-start: 1.8rem; }'],
  ['.proof-avatars .avatar { border: 2px solid #0e514d; margin-left: -.55rem; background: linear-gradient(135deg, #2f8d80, #0f5b55); color: #eafaf4; }', '.proof-avatars .avatar { border: 2px solid #0e514d; margin-inline-start: -.55rem; background: linear-gradient(135deg, #2f8d80, #0f5b55); color: #eafaf4; }'],
  ['.proof-avatars .avatar:first-child { margin-left: 0; }', '.proof-avatars .avatar:first-child { margin-inline-start: 0; }'],
  ['.hero-dash-top > span:nth-child(2) { margin-left: auto; }', '.hero-dash-top > span:nth-child(2) { margin-inline-start: auto; }'],
  ['.hero-float-card {\n  position: absolute; right: 1rem; bottom: 1rem;', '.hero-float-card {\n  position: absolute; inset-inline-end: 1rem; bottom: 1rem;'],
  ['.role-orbit { display: flex; flex-wrap: wrap; gap: .4rem; margin-left: auto; }', '.role-orbit { display: flex; flex-wrap: wrap; gap: .4rem; margin-inline-start: auto; }'],
  ['.receipt-meta { text-align: right; font-size: .8rem; color: var(--nabd-muted); }', '.receipt-meta { text-align: end; font-size: .8rem; color: var(--nabd-muted); }'],
  ['.receipt-table th { background: #f6f8f3; text-align: left; padding: .6rem .75rem;', '.receipt-table th { background: #f6f8f3; text-align: start; padding: .6rem .75rem;'],
  ['.receipt-totals { margin-left: auto; width: min(320px, 100%); font-size: .88rem; }', '.receipt-totals { margin-inline-start: auto; width: min(320px, 100%); font-size: .88rem; }'],
  ['.message-preview-head .badge { margin-left: auto; }', '.message-preview-head .badge { margin-inline-start: auto; }'],
  ['.app-main { margin-left: 0; }', '.app-main { margin-inline-start: 0; }'],
  ['.role-orbit { margin-left: 0; }', '.role-orbit { margin-inline-start: 0; }'],
  ['.strip-inner p { margin-left: 0; }', '.strip-inner p { margin-inline-start: 0; }'],
  ['.input-group > .form-control { border-radius: 11px 0 0 11px; }', '.input-group > .form-control { border-start-start-radius: 11px; border-end-start-radius: 11px; border-start-end-radius: 0; border-end-end-radius: 0; }'],
  ['.input-group > .btn { border-radius: 0 11px 11px 0; }', '.input-group > .btn { border-start-start-radius: 0; border-end-start-radius: 0; border-start-end-radius: 11px; border-end-end-radius: 11px; }']
];

let applied = 0;
for (const [from, to] of replacements) {
  if (!source.includes(from)) {
    console.error(`Pattern not found: ${from.slice(0, 80)}`);
    process.exitCode = 1;
    continue;
  }
  source = source.replace(from, to);
  applied += 1;
}

// The old physical RTL overrides are now redundant or actively wrong after the
// logical-property conversion. Keep only the rules that still add value.
source = source.replace(
  /\[dir="rtl"\] \.app-main \{ margin-left: 0; margin-right: var\(--sidebar-width\); \}\n/,
  ''
);
source = source.replace(/\[dir="rtl"\] \.search-field \.form-control \{[^\n]*\}\n/, '');
source = source.replace(/\[dir="rtl"\] \.search-field i \{[^\n]*\}\n/, '');
source = source.replace(/\[dir="rtl"\] \.receipt-totals \{[^\n]*\}\n/, '');
source = source.replace(/\[dir="rtl"\] \.timeline \{[^\n]*\}\n/, '');
source = source.replace(/\[dir="rtl"\] \.timeline-item \.timeline-dot \{[^\n]*\}\n/, '');
source = source.replace(/\[dir="rtl"\] \.app-main \{ margin-right: 0; \}\n/, '');

const rtlAnchor = '[dir="rtl"] .nav-item,\n[dir="rtl"] .sidebar-context,\n[dir="rtl"] .sidebar-tip { text-align: right; }';
if (source.includes(rtlAnchor)) {
  source = source.replace(
    rtlAnchor,
    `${rtlAnchor}\n[dir="rtl"] .nav-item.active { box-shadow: inset -3px 0 0 #6fe0b3; }`
  );
} else {
  console.error('RTL nav anchor not found');
  process.exitCode = 1;
}

fs.writeFileSync(FILE, source, 'utf8');
console.log(`Applied ${applied} logical-property replacements.`);
