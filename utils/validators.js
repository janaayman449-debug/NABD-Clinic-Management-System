const { parseISODate } = require('./helpers');

function text(value) {
  return typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
}

function isRequired(value) {
  return text(value).length > 0;
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(text(value));
}

function isPhone(value) {
  const digits = text(value).replace(/[^\d]/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

function isISODate(value) {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const d = parseISODate(raw);
  if (!d) return false;
  const [year, month, day] = raw.split('-').map(Number);
  return d.getFullYear() === year && d.getMonth() + 1 === month && d.getDate() === day;
}

function isTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text(value));
}

function isPositiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}

function isNonNegativeNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0;
}

function passwordErrors(password) {
  const errors = [];
  const value = text(password);
  if (value.length < 8) errors.push('Password must be at least 8 characters.');
  if (!/[A-Za-z]/.test(value)) errors.push('Password must contain a letter.');
  if (!/\d/.test(value)) errors.push('Password must contain a number.');
  return errors;
}

/**
 * A tiny field-level validator. Controllers pass a map of rules and receive an
 * errors object shaped for the EJS forms: { field: 'message' }.
 */
function validate(data, rules) {
  const errors = {};
  for (const [field, checks] of Object.entries(rules)) {
    for (const check of checks) {
      if (errors[field]) break;
      const value = data[field];
      if (check.required && !isRequired(value)) {
        errors[field] = check.message || 'This field is required.';
        continue;
      }
      if (!isRequired(value)) continue;
      if (check.email && !isEmail(value)) {
        errors[field] = check.message || 'Enter a valid email address.';
      } else if (check.phone && !isPhone(value)) {
        errors[field] = check.message || 'Enter a valid phone number.';
      } else if (check.date && !isISODate(value)) {
        errors[field] = check.message || 'Enter a valid date.';
      } else if (check.time && !isTime(value)) {
        errors[field] = check.message || 'Enter a valid time.';
      } else if (check.positiveNumber && !isPositiveNumber(value)) {
        errors[field] = check.message || 'Enter a number greater than zero.';
      } else if (check.nonNegativeNumber && !isNonNegativeNumber(value)) {
        errors[field] = check.message || 'Enter a number zero or greater.';
      } else if (check.minLength && text(value).length < check.minLength) {
        errors[field] = check.message || `Must be at least ${check.minLength} characters.`;
      } else if (check.maxLength && text(value).length > check.maxLength) {
        errors[field] = check.message || `Must be at most ${check.maxLength} characters.`;
      } else if (check.custom && !check.custom(value, data)) {
        errors[field] = check.message || 'Invalid value.';
      }
    }
  }
  return errors;
}

module.exports = {
  text,
  isRequired,
  isEmail,
  isPhone,
  isISODate,
  isTime,
  isPositiveNumber,
  isNonNegativeNumber,
  passwordErrors,
  validate
};
