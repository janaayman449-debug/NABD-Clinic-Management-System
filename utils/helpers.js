const { CURRENCY, DAYS, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } = require('../config/constants');

function toISODate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayISO() {
  return toISODate(new Date());
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function parseISODate(value) {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function dayName(dateOrISO) {
  const d = typeof dateOrISO === 'string' ? parseISODate(dateOrISO) : dateOrISO;
  if (!d) return '';
  return DAYS[d.getDay()];
}

function formatDate(value) {
  if (!value) return '—';
  const d = typeof value === 'string' && value.length === 10
    ? parseISODate(value)
    : new Date(value);
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateLong(value) {
  if (!value) return '—';
  const d = typeof value === 'string' && value.length === 10
    ? parseISODate(value)
    : new Date(value);
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    weekday: 'short', day: '2-digit', month: 'short', year: 'numeric'
  });
}

function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

function formatTime(value) {
  if (!value) return '—';
  const [hourString, minuteString] = String(value).slice(0, 5).split(':');
  const hour = Number(hourString);
  const minute = Number(minuteString);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return value;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function formatMoney(value) {
  const n = Number(value || 0);
  return new Intl.NumberFormat('en-EG', {
    style: 'currency',
    currency: CURRENCY,
    currencyDisplay: 'code',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(n);
}

function calculateAge(dateOfBirth) {
  if (!dateOfBirth) return null;
  const dob = typeof dateOfBirth === 'string' && dateOfBirth.length === 10
    ? parseISODate(dateOfBirth)
    : new Date(dateOfBirth);
  if (!dob || Number.isNaN(dob.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const beforeBirthday = today.getMonth() < dob.getMonth()
    || (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate());
  if (beforeBirthday) age -= 1;
  return Math.max(age, 0);
}

function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0] ? part[0].toUpperCase() : '')
    .join('') || '?';
}

function statusBadgeClass(status) {
  const map = {
    Scheduled: 'badge-soft-blue',
    Rescheduled: 'badge-soft-amber',
    Cancelled: 'badge-soft-red',
    Completed: 'badge-soft-green',
    Pending: 'badge-soft-amber',
    'Partially Paid': 'badge-soft-blue',
    Paid: 'badge-soft-green',
    sent: 'badge-soft-green',
    failed: 'badge-soft-red',
    pending: 'badge-soft-amber',
    retrying: 'badge-soft-blue',
    Completed_Payment: 'badge-soft-green',
    Failed: 'badge-soft-red',
    Refunded: 'badge-soft-slate',
    Draft: 'badge-soft-slate',
    Submitted: 'badge-soft-blue',
    Approved: 'badge-soft-green',
    Rejected: 'badge-soft-red',
    Archived: 'badge-soft-slate',
    Cash: 'badge-soft-green',
    Card: 'badge-soft-blue',
    Insurance: 'badge-soft-purple'
  };
  return map[status] || 'badge-soft-slate';
}

function roleBadgeClass(role) {
  return {
    admin: 'badge-soft-purple',
    doctor: 'badge-soft-blue',
    receptionist: 'badge-soft-cyan',
    billing: 'badge-soft-amber',
    patient: 'badge-soft-green'
  }[role] || 'badge-soft-slate';
}

function pagination(total, page, limit = DEFAULT_PAGE_SIZE) {
  const safeLimit = Math.min(Math.max(Number(limit) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const totalPages = Math.max(Math.ceil(Number(total) / safeLimit), 1);
  const safePage = Math.min(Math.max(Number(page) || 1, 1), totalPages);
  return {
    total: Number(total),
    page: safePage,
    limit: safeLimit,
    totalPages,
    offset: (safePage - 1) * safeLimit,
    hasPrev: safePage > 1,
    hasNext: safePage < totalPages
  };
}

function queryString(params = {}, overrides = {}) {
  const search = new URLSearchParams();
  const merged = { ...params, ...overrides };
  Object.entries(merged).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, value);
    }
  });
  const s = search.toString();
  return s ? `?${s}` : '';
}

function parsePositiveInt(value, fallback = 1) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function timeToMinutes(value) {
  if (!value) return null;
  const [h, m] = String(value).slice(0, 5).split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function minutesToTime(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function classNames(...values) {
  return values.filter(Boolean).join(' ');
}

function fullMonthLabel(value) {
  if (!value) return '';
  const [year, month] = String(value).split('-');
  const d = new Date(Number(year), Number(month) - 1, 1);
  return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function truncate(value, length = 90) {
  const s = String(value || '');
  return s.length > length ? `${s.slice(0, length - 1)}…` : s;
}

module.exports = {
  toISODate,
  todayISO,
  addDays,
  parseISODate,
  dayName,
  formatDate,
  formatDateLong,
  formatDateTime,
  formatTime,
  formatMoney,
  calculateAge,
  initials,
  statusBadgeClass,
  roleBadgeClass,
  pagination,
  queryString,
  parsePositiveInt,
  roundMoney,
  timeToMinutes,
  minutesToTime,
  classNames,
  fullMonthLabel,
  safeJson,
  truncate
};
