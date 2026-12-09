/**
 * Authentication / authorization middleware.
 *
 * DESIGN PATTERN — MIDDLEWARE CHAIN
 * Each route passes through a chain: session timeout -> user loading -> login
 * check -> role check.  Every module reuses the same requireLogin and
 * requireRole guards.
 */
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Patient = require('../models/Patient');
const { SESSION_TIMEOUT_MS } = require('../config/constants');

function destroySession(req, message) {
  return new Promise(resolve => {
    req.session.destroy(() => {
      if (message) {
        // The session is gone, so flash cannot be stored. The query parameter is
        // used by the login screen to explain the timeout.
        resolve(message);
      } else {
        resolve(null);
      }
    });
  });
}

async function sessionContext(req, res, next) {
  res.locals.currentUser = null;
  res.locals.isAuthenticated = false;
  res.locals.role = null;
  res.locals.currentDoctor = null;
  res.locals.currentPatient = null;

  if (!req.session || !req.session.userId) return next();

  const now = Date.now();
  const lastActivity = Number(req.session.lastActivity || now);
  if (now - lastActivity > SESSION_TIMEOUT_MS) {
    await destroySession(req);
    if (req.method === 'GET') {
      return res.redirect('/auth/login?timeout=1');
    }
    return res.status(401).render('errors/401', {
      pageTitle: 'Session expired',
      activeNav: ''
    });
  }

  const user = User.findById(req.session.userId);
  if (!user || !user.is_active) {
    await destroySession(req);
    return res.redirect('/auth/login?inactive=1');
  }

  req.session.lastActivity = now;
  req.user = user;
  req.doctor = user.role === 'doctor' ? Doctor.findByUserId(user.user_id) : null;
  req.patient = user.role === 'patient' ? Patient.findByUserId(user.user_id) : null;

  res.locals.currentUser = user;
  res.locals.isAuthenticated = true;
  res.locals.role = user.role;
  res.locals.currentDoctor = req.doctor;
  res.locals.currentPatient = req.patient;
  res.locals.unreadNotificationCount = 0;
  return next();
}

function requireLogin(req, res, next) {
  if (req.user) return next();
  if (req.method === 'GET' && req.originalUrl && !req.originalUrl.startsWith('/auth')) {
    req.session.returnTo = req.originalUrl;
  }
  return res.redirect('/auth/login');
}

function requireGuest(req, res, next) {
  if (!req.user) return next();
  const { ROLE_HOME } = require('../config/constants');
  return res.redirect(ROLE_HOME[req.user.role] || '/');
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.redirect('/auth/login');
    if (roles.includes(req.user.role)) return next();
    return res.status(403).render('errors/403', {
      pageTitle: 'Access denied',
      activeNav: '',
      message: 'Your account does not have permission to open this page.'
    });
  };
}

/** Doctor account must have a Doctors profile row. */
function requireDoctorProfile(req, res, next) {
  if (req.user && req.user.role === 'doctor' && !req.doctor) {
    return res.status(403).render('errors/403', {
      pageTitle: 'Doctor profile missing',
      activeNav: 'dashboard',
      message: 'Your doctor profile is not configured yet. Please contact the administrator.'
    });
  }
  return next();
}

/** Patient account must have a Patients profile row. */
function requirePatientProfile(req, res, next) {
  if (req.user && req.user.role === 'patient' && !req.patient) {
    return res.status(403).render('errors/403', {
      pageTitle: 'Patient profile missing',
      activeNav: 'dashboard',
      message: 'Your patient profile is not configured yet. Please contact the clinic reception.'
    });
  }
  return next();
}

module.exports = {
  sessionContext,
  requireLogin,
  requireGuest,
  requireRole,
  requireDoctorProfile,
  requirePatientProfile
};
