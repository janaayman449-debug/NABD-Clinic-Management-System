/**
 * Small synchronizer-token CSRF protection.
 * Tokens are stored in the session and rendered into every form by csrfField().
 * Multipart forms also pass the token in the query string because multer has not
 * parsed the body yet when this middleware runs.
 */
const crypto = require('crypto');

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function csrfProtection(req, res, next) {
  if (!req.session) return next();

  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }

  res.locals.csrfToken = req.session.csrfToken;
  res.locals.csrfField = () => `<input type="hidden" name="_csrf" value="${req.session.csrfToken}">`;

  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const supplied = (req.body && req.body._csrf)
    || req.query._csrf
    || req.get('x-csrf-token');

  if (!safeEqual(supplied, req.session.csrfToken)) {
    return res.status(403).render('errors/403', {
      pageTitle: 'Security check failed',
      activeNav: '',
      message: 'Your form session expired or the security token was invalid. Please go back and try again.'
    });
  }
  return next();
}

module.exports = { csrfProtection };
