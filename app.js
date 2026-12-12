/**
 * NABD Clinic Management System — application entry point.
 *
 * Layered architecture: presentation (EJS + Bootstrap 5) → controllers →
 * models/services → SQLite. The database connection itself is a Singleton.
 */
const path = require('path');
const express = require('express');
const session = require('express-session');
const flash = require('connect-flash');

const { getDatabase, projectRoot } = require('./config/db');
const { seedIfEmpty } = require('./database/seed');
const notificationService = require('./services/notificationService');
const reminderScheduler = require('./services/reminderScheduler');
const backupService = require('./services/backupService');
const { sessionContext } = require('./middleware/auth');
const { i18n, setLanguage } = require('./middleware/i18n');
const { csrfProtection } = require('./middleware/csrf');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { ROLES, ROLE_LABELS, ROLE_HOME, CURRENCY } = require('./config/constants');
const helpers = require('./utils/helpers');

const sessionSecret = process.env.SESSION_SECRET || '';
if (process.env.NODE_ENV === 'production' && sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be set to at least 32 characters in production.');
}
if (!sessionSecret) {
  console.warn('SESSION_SECRET is not set. A development-only fallback secret is in use.');
}

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(projectRoot, 'views'));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));
app.use('/assets', express.static(path.join(projectRoot, 'public'), { maxAge: '1h' }));
app.use('/vendor/bootstrap', express.static(path.join(projectRoot, 'node_modules', 'bootstrap', 'dist')));
app.use('/vendor/bootstrap-icons', express.static(path.join(projectRoot, 'node_modules', 'bootstrap-icons', 'font')));

app.use(session({
  name: 'nabd.sid',
  secret: sessionSecret || 'nabd-clinic-demo-session-secret-change-in-production',
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.HTTPS === '1' || (process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== '0'),
    maxAge: 30 * 60 * 1000
  }
}));
app.use(flash());

app.use(sessionContext);

// Shared locals must exist before the CSRF middleware renders an error page.
app.use((req, res, next) => {
  res.locals.appName = 'NABD Clinic';
  res.locals.currency = CURRENCY;
  res.locals.roles = ROLES;
  res.locals.roleLabels = ROLE_LABELS;
  res.locals.roleHome = ROLE_HOME;
  res.locals.currentPath = req.path;
  res.locals.currentUrl = req.originalUrl;
  res.locals.successMessages = req.flash('success');
  res.locals.errorMessages = req.flash('error');
  res.locals.infoMessages = req.flash('info');
  res.locals.year = new Date().getFullYear();
  Object.assign(res.locals, helpers);
  next();
});

app.use(i18n);
app.get('/language/:lang', setLanguage);

app.use(csrfProtection);

app.use('/', require('./routes/public'));
app.use('/auth', require('./routes/auth'));
app.use('/profile', require('./routes/profile'));
app.use('/dashboard', require('./routes/dashboard'));
app.use('/receptionist', require('./routes/receptionist'));
app.use('/patient', require('./routes/patient'));
app.use('/patients', require('./routes/patients'));
app.use('/appointments', require('./routes/appointments'));
app.use('/doctor', require('./routes/doctor'));
app.use('/records', require('./routes/records'));
app.use('/billing', require('./routes/billing'));
app.use('/reports', require('./routes/reports'));
app.use('/notifications', require('./routes/notifications'));
app.use('/admin', require('./routes/admin'));
app.use('/api', require('./routes/api'));

app.use(notFoundHandler);
app.use(errorHandler);

/**
 * Boot the database, demo seed (only when Users is empty), the notification
 * observer and then the HTTP listener.
 */
function defaultPort() {
  if (process.env.PORT === undefined || process.env.PORT === '') return 3000;
  const parsed = Number(process.env.PORT);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 3000;
}

function start(port = defaultPort()) {
  getDatabase();
  seedIfEmpty();
  notificationService.initialize();
  reminderScheduler.start();
  backupService.startScheduler();
  const server = app.listen(port, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`NABD Clinic running at http://localhost:${actualPort}`);
    console.log('Mock notification gateway enabled — SMS/Email are logged, not delivered.');
  });
  return server;
}

module.exports = { app, start };

if (require.main === module) {
  start();
}
