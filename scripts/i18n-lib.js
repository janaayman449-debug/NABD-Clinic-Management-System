'use strict';

/**
 * Template localization helpers.
 *
 * The scanner understands enough HTML + EJS to walk a template without a full
 * parser. It only ever rewrites literal text nodes and a small allow-list of
 * attributes, never dynamic `<%= ... %>` output, so patient names, notes,
 * emails and other user data can never be translated by accident.
 */

const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '\u2014',
  ndash: '\u2013',
  middot: '\u00b7',
  hellip: '\u2026',
  rarr: '\u2192',
  larr: '\u2190',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122'
};

function decodeEntities(value) {
  return String(value || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    const key = body.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_ENTITIES, key) ? HTML_ENTITIES[key] : match;
  });
}

function collapse(value) {
  return String(value || '').replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalisePhrase(value) {
  return collapse(decodeEntities(value));
}

const TECHNICAL_LITERALS = new Set([
  'en-gb', 'ar-eg', 'en', 'ar', 'short', 'long', 'numeric', '2-digit', 'datetime',
  'create', 'edit', 'new', 'active', 'inactive', 'upcoming', 'past', 'all', 'newest',
  'oldest', 'name', 'role', 'ok', 'yes', 'no', 'true', 'false', 'get', 'post',
  'put', 'patch', 'delete', 'utf-8', 'json', 'html', 'application/json', 'sms'
]);

const TECHNICAL_PREFIXES = [
  'bi-', 'badge-', 'btn-', 'icon-', 'strip-', 'text-', 'fill-', 'dot-', 'is-',
  'row-', 'app-', 'col-', 'modal-', 'shadow-', 'border-', 'bg-', 'card-',
  'avatar-', 'slot-', 'alert-', 'form-', 'table-', 'nav-'
];

const SKIP_PHRASES = new Set([
  'NABD', 'NABD Clinic', 'SQLite', 'EGP', 'SMS', 'PDF', 'JPG', 'PNG', 'RESTORE',
  'CSRF', 'API', 'POS', 'OTP', 'EN', 'AR', 'CSV', 'Dr.', 'Dr', 'Ahmed Fathy', 'Nour Salem',
  'Habiba Karim', 'Main Branch', 'Cardiology', 'Dermatology', 'Pediatrics',
  'Orthopedics', 'General Medicine', 'Internal Medicine', 'cash', 'card',
  'basmala', 'dr.hassan', 'sarah.ahmed', 'reception', 'billing', 'item', 'request'
]);

// Lower-case single words that are genuine UI labels rather than usernames,
// handles or technical tokens.
const LOWER_CASE_LABELS = new Set([
  'new', 'today', 'open', 'closed', 'balance', 'invoice', 'invoices', 'completed',
  'cancelled', 'scheduled', 'rescheduled', 'pending', 'paid', 'active', 'inactive',
  'search', 'status', 'date', 'time', 'name', 'email', 'phone', 'address', 'notes',
  'reason', 'amount', 'total', 'subtotal', 'tax', 'discount', 'insurance',
  'payable', 'sent', 'failed', 'retrying', 'manual', 'automatic', 'unknown',
  'required', 'none', 'all', 'yes', 'no', 'of', 'and', 'or', 'to', 'by', 'from',
  'view', 'edit', 'download', 'print', 'back', 'next', 'previous', 'page', 'results',
  'doctor', 'patient', 'status', 'role', 'users', 'staff', 'doctors', 'patients',
  'completed', 'cancelled', 'scheduled', 'revenue', 'outstanding', 'unbilled',
  'follow-up', 'follow-ups', 'messages', 'notifications', 'records', 'claims',
  'system', 'never', 'unknown', 'provider', 'configured', 'demo', 'mode', 'not',
  'newest', 'oldest', 'inactive', 'archived', 'draft', 'submitted', 'approved',
  'rejected', 'rescheduled', 'partially', 'paid', 'signed', 'in', 'out', 'on',
  'off', 'working', 'accepting', 'paused', 'no', 'yes', 'with', 'attempts',
  'retries', 'consultation'
]);

function looksLikeTechnical(value) {
  const lower = String(value || '').toLowerCase();
  if (!lower) return true;
  if (LOWER_CASE_LABELS.has(lower)) return false;
  if (TECHNICAL_LITERALS.has(lower)) return true;
  if (TECHNICAL_PREFIXES.some((prefix) => lower.startsWith(prefix))) return true;
  if (/^[\w.-]+\/[^\s]+$/.test(value)) return true;
  if (/^[a-z][a-z0-9_-]*$/.test(value) && value.length > 3) return true;
  if (/^[A-Z_]+$/.test(value) && value.length <= 4) return true;
  // Translation keys and dotted handles.
  if (/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(value)) return true;
  // Token-like values with digits and no spaces (timestamps, codes, handles).
  if (/\d/.test(value) && !/\s/.test(value)) return true;
  return false;
}

function isTranslatablePhrase(value) {
  const phrase = normalisePhrase(value);
  if (!phrase) return false;
  if (!/[A-Za-z\u0600-\u06ff]/.test(phrase)) return false;
  if (SKIP_PHRASES.has(phrase)) return false;
  if (!/[A-Za-z]/.test(phrase)) return false; // already Arabic
  if (phrase.length < 2) return false;
  // Pure identifiers, numbers, e-mail addresses and URLs stay untouched.
  if (/^[\w.+-]+@[\w.-]+\.\w+$/.test(phrase)) return false;
  if (phrase.includes('@')) return false; // e-mail / password demo values
  if (/^https?:\/\//i.test(phrase)) return false;
  if (phrase.startsWith('/') && !/\s/.test(phrase)) return false; // URL path
  if (phrase.includes('<') || phrase.includes('>')) return false; // never re-wrap HTML strings
  if (/^[\d\s.,:;%+\-()\/]+$/.test(phrase)) return false;
  // Translation keys such as nav.overview never reach the page untranslated.
  if (/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(phrase)) return false;
  // Lower-case handles/usernames are not UI copy unless explicitly listed.
  if (/^[a-z][a-z0-9._-]*$/.test(phrase) && !LOWER_CASE_LABELS.has(phrase)) return false;
  // Mixed handles with digits and no whitespace are credentials/codes.
  if (/\d/.test(phrase) && !/\s/.test(phrase)) return false;
  return true;
}

function isTranslatableLiteral(value) {
  if (!isTranslatablePhrase(value)) return false;
  if (looksLikeTechnical(value)) return false;
  return true;
}

function findEjsEnd(source, start) {
  let quote = null;
  for (let i = start; i < source.length - 1; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === quote && source[i - 1] !== '\\') quote = null;
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '%' && source[i + 1] === '>') {
      return i + 2;
    }
  }
  return source.length;
}

function findTagEnd(source, start) {
  let quote = null;
  for (let i = start; i < source.length; i += 1) {
    if (source.startsWith('<%', i)) {
      i = findEjsEnd(source, i + 2) - 1;
      continue;
    }
    const char = source[i];
    if (quote) {
      if (char === quote && source[i - 1] !== '\\') quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return i;
    }
  }
  return source.length - 1;
}

function parseTag(raw) {
  const inner = raw.slice(1, -1);
  const selfClosing = /\/\s*$/.test(inner);
  const nameMatch = inner.match(/^([a-zA-Z][\w:-]*)/);
  const name = nameMatch ? nameMatch[1].toLowerCase() : '';
  const typeMatch = inner.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const type = typeMatch ? (typeMatch[1] || typeMatch[2] || typeMatch[3] || '').toLowerCase() : '';
  return { name, selfClosing, type };
}

const ATTRIBUTE_NAMES = new Set([
  'placeholder', 'title', 'aria-label', 'alt', 'data-confirm', 'data-confirm-title',
  'data-confirm-accept', 'data-loading-label', 'data-empty-label', 'data-tooltip',
  'data-label', 'data-noun', 'data-verb'
]);

const SKIP_TAGS = new Set(['script', 'style', 'pre', 'code', 'textarea', 'svg', 'math']);

function transformText(text, handlers) {
  const match = String(text).match(/^(\s*)([\s\S]*?)(\s*)$/);
  const lead = match ? match[1] : '';
  const core = match ? match[2] : text;
  const trail = match ? match[3] : '';
  const phrase = normalisePhrase(core);
  if (!isTranslatablePhrase(phrase)) return text;
  const replacement = handlers.text ? handlers.text(phrase, core) : null;
  return replacement ? `${lead}${replacement}${trail}` : text;
}

function transformAttributes(rawTag, tag, handlers) {
  if (!handlers.attribute) return rawTag;
  return rawTag.replace(
    /(\s)([a-zA-Z_:][-a-zA-Z0-9_:.]*)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
    (match, space, name, eq, doubleValue, singleValue, bareValue) => {
      const lower = name.toLowerCase();
      const value = doubleValue !== undefined ? doubleValue : (singleValue !== undefined ? singleValue : bareValue);
      if (value === undefined || value === null) return match;
      if (value.includes('<%') || value.includes('{{')) return match;
      let translatable = ATTRIBUTE_NAMES.has(lower);
      if (lower === 'value' && tag.name === 'input' && (tag.type === 'submit' || tag.type === 'button')) {
        translatable = true;
      }
      if (!translatable) return match;
      const phrase = normalisePhrase(value);
      if (!isTranslatablePhrase(phrase)) return match;
      const replacement = handlers.attribute(phrase, value, lower, tag);
      if (!replacement) return match;
      const quote = doubleValue !== undefined ? '"' : (singleValue !== undefined ? "'" : '"');
      return `${space}${name}${eq}${quote}${replacement}${quote}`;
    }
  );
}

function findStringLiterals(expression) {
  const literals = [];
  let i = 0;
  while (i < expression.length) {
    const char = expression[i];
    if (char !== '"' && char !== "'" && char !== '`') {
      i += 1;
      continue;
    }
    const quote = char;
    let value = '';
    let start = i;
    i += 1;
    let closed = false;
    while (i < expression.length) {
      const current = expression[i];
      if (current === '\\' && i + 1 < expression.length) {
        value += expression[i + 1];
        i += 2;
        continue;
      }
      if (current === quote) {
        closed = true;
        i += 1;
        break;
      }
      value += current;
      i += 1;
    }
    if (closed && quote !== '`') {
      literals.push({ start, end: i, value, quote });
    }
  }
  return literals;
}

function wrapLiterals(expression, handlers, context = {}) {
  if (!handlers.literal) return expression;
  const literals = findStringLiterals(expression);
  if (!literals.length) return expression;
  let output = '';
  let cursor = 0;
  for (const literal of literals) {
    const before = expression.slice(0, literal.start).trimEnd();
    // Comparison operands, translation calls and technical lookups must never
    // be translated.
    if (/(===|!==|==|!=|includes\(|startsWith\(|endsWith\(|match\(|test\(|indexOf\(|getAttribute\(|setAttribute\(|querySelector\(|getElementById\(|require\(|import\(|\bt\(|\btt\(|roleLabels\[)$/.test(before)) {
      continue;
    }
    if (!isTranslatableLiteral(literal.value)) continue;
    const replacement = handlers.literal(literal.value, context);
    if (!replacement) continue;
    output += expression.slice(cursor, literal.start) + replacement;
    cursor = literal.end;
  }
  output += expression.slice(cursor);
  return output;
}

function processTemplate(source, handlers = {}) {
  let output = '';
  let index = 0;
  const skipStack = [];

  while (index < source.length) {
    if (source.startsWith('<%', index)) {
      const end = findEjsEnd(source, index + 2);
      const raw = source.slice(index, end);
      const isOutput = raw.startsWith('<%=') || raw.startsWith('<%-');
      const innerStart = isOutput ? index + 3 : index + 2;
      const inner = source.slice(innerStart, end - 2).trim();
      const inSkip = skipStack.length > 0;
      let replacement = raw;
      if (!inSkip && isOutput && handlers.expression) {
        replacement = handlers.expression(inner, raw) || raw;
      }
      output += replacement;
      index = end;
      continue;
    }

    if (source.startsWith('<!--', index)) {
      const end = source.indexOf('-->', index + 4);
      const stop = end === -1 ? source.length : end + 3;
      output += source.slice(index, stop);
      index = stop;
      continue;
    }

    if (source.startsWith('<!', index)) {
      const end = source.indexOf('>', index + 2);
      const stop = end === -1 ? source.length : end + 1;
      output += source.slice(index, stop);
      index = stop;
      continue;
    }

    if (source.startsWith('</', index)) {
      const end = findTagEnd(source, index + 2);
      const raw = source.slice(index, end + 1);
      const nameMatch = raw.match(/^<\/\s*([a-zA-Z][\w:-]*)/);
      const name = nameMatch ? nameMatch[1].toLowerCase() : '';
      output += raw;
      if (skipStack.length && skipStack[skipStack.length - 1] === name) skipStack.pop();
      index = end + 1;
      continue;
    }

    if (source[index] === '<' && /[a-zA-Z]/.test(source[index + 1] || '')) {
      const end = findTagEnd(source, index + 1);
      const raw = source.slice(index, end + 1);
      const tag = parseTag(raw);
      const inSkip = skipStack.length > 0;
      output += inSkip ? raw : transformAttributes(raw, tag, handlers);
      if (!tag.selfClosing && SKIP_TAGS.has(tag.name)) skipStack.push(tag.name);
      index = end + 1;
      continue;
    }

    let next = index;
    while (next < source.length && source[next] !== '<') next += 1;
    const text = source.slice(index, next);
    output += skipStack.length ? text : transformText(text, handlers);
    index = next;
  }

  return output;
}

function collectPhrases(source) {
  const phrases = new Set();
  const attributes = new Set();
  const expressions = new Set();
  processTemplate(source, {
    text(phrase) {
      phrases.add(phrase);
      return null;
    },
    attribute(phrase) {
      attributes.add(phrase);
      return null;
    },
    expression(inner, raw) {
      // Record literal labels as well as the expression shape so the build
      // script can see exactly what the apply pass will translate.
      const literals = findStringLiterals(inner);
      for (const literal of literals) {
        if (isTranslatableLiteral(literal.value)) expressions.add(literal.value);
      }
      return null;
    }
  });
  return { phrases, attributes, expressions };
}

module.exports = {
  decodeEntities,
  normalisePhrase,
  isTranslatablePhrase,
  isTranslatableLiteral,
  processTemplate,
  collectPhrases,
  findStringLiterals,
  wrapLiterals,
  ATTRIBUTE_NAMES,
  SKIP_PHRASES,
  looksLikeTechnical
};
