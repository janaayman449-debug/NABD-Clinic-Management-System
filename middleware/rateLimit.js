/**
 * Tiny in-memory login throttle (no external store required for the capstone).
 * A successful sign-in clears the counter for that IP+email pair.
 */
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function key(req) {
  return `${req.ip}|${String(req.body && req.body.email || '').trim().toLowerCase()}`;
}

function loginLimiter(req, res, next) {
  const k = key(req);
  const now = Date.now();
  const entry = attempts.get(k);
  if (!entry || now - entry.first > WINDOW_MS) {
    attempts.set(k, { count: 0, first: now });
    return next();
  }
  if (entry.count >= MAX_ATTEMPTS) {
    const minutes = Math.ceil((WINDOW_MS - (now - entry.first)) / 60000);
    return res.status(429).render('auth/login', {
      pageTitle: 'Sign in',
      email: String(req.body.email || ''),
      errors: { form: `Too many failed sign-in attempts. Please wait ${minutes} minute${minutes === 1 ? '' : 's'} and try again.` },
      timeout: false,
      inactive: false,
      loggedOut: false
    });
  }
  return next();
}

function recordFailure(req) {
  const k = key(req);
  const entry = attempts.get(k) || { count: 0, first: Date.now() };
  entry.count += 1;
  attempts.set(k, entry);
}

function clear(req) {
  attempts.delete(key(req));
}

module.exports = { loginLimiter, recordFailure, clear };
