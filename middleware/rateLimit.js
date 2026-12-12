/**
 * Persistent login throttling.
 *
 * SQLite is the single source of truth, so counters survive application
 * restarts. The key combines the submitted email with the client IP to avoid
 * one attacker trivially locking every account from a single address.
 *
 * SRS appseccheck: lock after 5 failed attempts in a 15-minute window.
 */
const { getDatabase } = require('../config/db');

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function key(req) {
  const email = String(req.body && req.body.email || '').trim().toLowerCase();
  return `${email || 'unknown'}|${req.ip || req.socket?.remoteAddress || 'unknown'}`;
}

function read(req) {
  try {
    return getDatabase().prepare(
      'SELECT * FROM LoginAttempts WHERE attempt_key = ?'
    ).get(key(req)) || null;
  } catch (error) {
    console.error('Login throttle read failed:', error.message);
    return null;
  }
}

function loginLimiter(req, res, next) {
  const entry = read(req);
  const now = Date.now();
  if (entry && now - entry.first_attempt < WINDOW_MS && entry.count >= MAX_ATTEMPTS) {
    const minutes = Math.max(1, Math.ceil((WINDOW_MS - (now - entry.first_attempt)) / 60000));
    res.setHeader('Retry-After', String(minutes * 60));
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
  try {
    const db = getDatabase();
    const attemptKey = key(req);
    const now = Date.now();
    const existing = db.prepare(
      'SELECT * FROM LoginAttempts WHERE attempt_key = ?'
    ).get(attemptKey);
    if (!existing || now - existing.first_attempt >= WINDOW_MS) {
      db.prepare(
        `INSERT INTO LoginAttempts (attempt_key, count, first_attempt, last_attempt)
         VALUES (?, 1, ?, ?)
         ON CONFLICT(attempt_key) DO UPDATE SET
           count = 1, first_attempt = excluded.first_attempt, last_attempt = excluded.last_attempt`
      ).run(attemptKey, now, now);
      return;
    }
    db.prepare(
      'UPDATE LoginAttempts SET count = count + 1, last_attempt = ? WHERE attempt_key = ?'
    ).run(now, attemptKey);
  } catch (error) {
    console.error('Login throttle write failed:', error.message);
  }
}

function clear(req) {
  try {
    getDatabase().prepare('DELETE FROM LoginAttempts WHERE attempt_key = ?').run(key(req));
  } catch (error) {
    console.error('Login throttle clear failed:', error.message);
  }
}

module.exports = { loginLimiter, recordFailure, clear, MAX_ATTEMPTS, WINDOW_MS };
