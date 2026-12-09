const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Patient = require('../models/Patient');
const ActivityLog = require('../models/ActivityLog');
const asyncHandler = require('../utils/asyncHandler');
const { ROLE_HOME } = require('../config/constants');
const { text, isEmail, passwordErrors, validate } = require('../utils/validators');
const { recordFailure, clear: clearLoginAttempts } = require('../middleware/rateLimit');

function safeRedirect(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')
    ? value
    : null;
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate(error => (error ? reject(error) : resolve()));
  });
}

// FR-01.1, FR-01.2, FR-01.4 — login and role-based redirection.
exports.showLogin = (req, res) => {
  if (req.user) return res.redirect(ROLE_HOME[req.user.role] || '/');
  return res.render('auth/login', {
    pageTitle: 'Sign in',
    email: '',
    errors: {},
    timeout: req.query.timeout === '1',
    inactive: req.query.inactive === '1',
    loggedOut: req.query.logout === '1'
  });
};

exports.login = asyncHandler(async (req, res) => {
  const email = text(req.body.email).toLowerCase();
  const password = req.body.password || '';
  const errors = {};
  if (!email) errors.email = 'Email is required.';
  else if (!isEmail(email)) errors.email = 'Enter a valid email address.';
  if (!password) errors.password = 'Password is required.';

  if (Object.keys(errors).length) {
    return res.status(422).render('auth/login', {
      pageTitle: 'Sign in', email, errors, timeout: false, inactive: false, loggedOut: false
    });
  }

  const user = User.findByEmail(email, true);
  const passwordMatches = user ? await bcrypt.compare(password, user.password_hash) : false;
  if (!user || !passwordMatches) {
    recordFailure(req);
    return res.status(401).render('auth/login', {
      pageTitle: 'Sign in',
      email,
      errors: { form: 'Invalid email or password. Please try again.' },
      timeout: false,
      inactive: false,
      loggedOut: false
    });
  }
  if (!user.is_active) {
    return res.status(403).render('auth/login', {
      pageTitle: 'Sign in',
      email,
      errors: { form: 'This account has been deactivated. Please contact the administrator.' },
      timeout: false,
      inactive: true,
      loggedOut: false
    });
  }

  clearLoginAttempts(req);
  const returnTo = safeRedirect(req.session.returnTo);
  await regenerateSession(req);
  req.session.userId = user.user_id;
  req.session.role = user.role;
  req.session.lastActivity = Date.now();
  User.touchLastLogin(user.user_id);
  ActivityLog.log({
    userId: user.user_id,
    action: 'LOGIN',
    entityType: 'User',
    entityId: user.user_id,
    description: `${user.full_name} signed in`,
    ip: req.ip
  });

  const displayName = user.full_name.replace(/^Dr\.?\s+/i, '').trim().split(/\s+/)[0] || user.full_name;
  req.flash('success', `Welcome back, ${displayName}!`);
  return res.redirect(returnTo || ROLE_HOME[user.role] || '/');
});

exports.logout = (req, res) => {
  if (req.user) {
    ActivityLog.log({
      userId: req.user.user_id,
      action: 'LOGOUT',
      entityType: 'User',
      entityId: req.user.user_id,
      description: `${req.user.full_name} signed out`,
      ip: req.ip
    });
  }
  req.session.destroy(() => {
    res.clearCookie('nabd.sid');
    res.redirect('/auth/login?logout=1');
  });
};

// FR-01.3 — forgot/reset password. The demo uses a reset link shown on screen
// (TBD-6 decision: no external email provider is required).
exports.showForgotPassword = (req, res) => {
  res.render('auth/forgot-password', {
    pageTitle: 'Forgot password',
    email: '',
    errors: {},
    mockLink: null,
    sent: false
  });
};

exports.forgotPassword = asyncHandler(async (req, res) => {
  const email = text(req.body.email).toLowerCase();
  if (!email || !isEmail(email)) {
    return res.status(422).render('auth/forgot-password', {
      pageTitle: 'Forgot password',
      email,
      errors: { email: 'Enter a valid email address.' },
      mockLink: null,
      sent: false
    });
  }
  const user = User.findByEmail(email);
  let mockLink = null;
  if (user && user.is_active) {
    const token = crypto.randomBytes(24).toString('hex');
    const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    User.setResetToken(user.user_id, token, expires);
    mockLink = `/auth/reset-password/${token}`;
    console.log(`[NABD MOCK EMAIL] Password reset link for ${email}: ${mockLink}`);
  }
  return res.render('auth/forgot-password', {
    pageTitle: 'Forgot password',
    email,
    errors: {},
    mockLink,
    sent: true
  });
});

exports.showResetPassword = (req, res) => {
  const token = req.params.token || req.query.token || '';
  const user = token ? User.findByResetToken(token) : null;
  if (!user) {
    return res.status(400).render('auth/reset-password', {
      pageTitle: 'Reset password',
      token,
      errors: { form: 'This reset link is invalid or has expired. Please request a new one.' },
      invalid: true
    });
  }
  return res.render('auth/reset-password', {
    pageTitle: 'Reset password',
    token,
    errors: {},
    invalid: false
  });
};

exports.resetPassword = asyncHandler(async (req, res) => {
  const token = req.body.token || '';
  const password = req.body.password || '';
  const confirmPassword = req.body.confirmPassword || '';
  const user = token ? User.findByResetToken(token) : null;
  if (!user) {
    return res.status(400).render('auth/reset-password', {
      pageTitle: 'Reset password',
      token,
      errors: { form: 'This reset link is invalid or has expired.' },
      invalid: true
    });
  }
  const errors = {};
  const pwdErrors = passwordErrors(password);
  if (pwdErrors.length) errors.password = pwdErrors.join(' ');
  if (password !== confirmPassword) errors.confirmPassword = 'Passwords do not match.';
  if (Object.keys(errors).length) {
    return res.status(422).render('auth/reset-password', {
      pageTitle: 'Reset password', token, errors, invalid: false
    });
  }
  User.updatePassword(user.user_id, await bcrypt.hash(password, 10));
  ActivityLog.log({
    userId: user.user_id,
    action: 'PASSWORD_RESET',
    entityType: 'User',
    entityId: user.user_id,
    description: 'Password reset completed',
    ip: req.ip
  });
  req.flash('success', 'Your password has been reset. Please sign in.');
  return res.redirect('/auth/login');
});

exports.showProfile = (req, res) => {
  const doctor = req.user.role === 'doctor' ? Doctor.findByUserId(req.user.user_id) : null;
  const patient = req.user.role === 'patient' ? Patient.findByUserId(req.user.user_id) : null;
  res.render('auth/profile', {
    pageTitle: 'My profile',
    activeNav: 'profile',
    profileDoctor: doctor,
    profilePatient: patient,
    errors: {},
    form: { full_name: req.user.full_name, email: req.user.email, phone: req.user.phone || '' }
  });
};

exports.updateProfile = asyncHandler(async (req, res) => {
  const fullName = text(req.body.full_name);
  const email = text(req.body.email).toLowerCase();
  const phone = text(req.body.phone);
  const errors = validate(req.body, {
    full_name: [{ required: true, minLength: 2, message: 'Enter your full name.' }],
    email: [{ required: true, email: true }]
  });
  if (email && User.emailExists(email, req.user.user_id)) {
    errors.email = 'Another account already uses this email address.';
  }
  if (Object.keys(errors).length) {
    const doctor = req.user.role === 'doctor' ? Doctor.findByUserId(req.user.user_id) : null;
    const patient = req.user.role === 'patient' ? Patient.findByUserId(req.user.user_id) : null;
    return res.status(422).render('auth/profile', {
      pageTitle: 'My profile',
      activeNav: 'profile',
      profileDoctor: doctor,
      profilePatient: patient,
      errors,
      form: { full_name: fullName, email, phone }
    });
  }
  User.update(req.user.user_id, { full_name: fullName, email, phone: phone || null });
  if (req.user.role === 'doctor') {
    const doctor = Doctor.findByUserId(req.user.user_id);
    if (doctor) Doctor.update(doctor.doctor_id, { full_name: fullName, email, phone: phone || null });
  }
  if (req.user.role === 'patient') {
    const patient = Patient.findByUserId(req.user.user_id);
    if (patient) Patient.update(patient.patient_id, { full_name: fullName, email: email || null, contact_number: phone || patient.contact_number });
  }
  ActivityLog.log({
    userId: req.user.user_id, action: 'PROFILE_UPDATED', entityType: 'User',
    entityId: req.user.user_id, description: 'Profile details updated', ip: req.ip
  });
  req.flash('success', 'Your profile has been updated.');
  return res.redirect('/profile');
});

exports.changePassword = asyncHandler(async (req, res) => {
  const currentPassword = req.body.currentPassword || '';
  const newPassword = req.body.newPassword || '';
  const confirmPassword = req.body.confirmPassword || '';
  const user = User.findById(req.user.user_id, true);
  const errors = {};
  if (!currentPassword) errors.currentPassword = 'Enter your current password.';
  else if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
    errors.currentPassword = 'Current password is incorrect.';
  }
  const pwdErrors = passwordErrors(newPassword);
  if (pwdErrors.length) errors.newPassword = pwdErrors.join(' ');
  if (newPassword !== confirmPassword) errors.confirmPassword = 'Passwords do not match.';

  if (Object.keys(errors).length) {
    const doctor = req.user.role === 'doctor' ? Doctor.findByUserId(req.user.user_id) : null;
    const patient = req.user.role === 'patient' ? Patient.findByUserId(req.user.user_id) : null;
    return res.status(422).render('auth/profile', {
      pageTitle: 'My profile',
      activeNav: 'profile',
      profileDoctor: doctor,
      profilePatient: patient,
      errors,
      form: { full_name: req.user.full_name, email: req.user.email, phone: req.user.phone || '' }
    });
  }
  User.updatePassword(req.user.user_id, await bcrypt.hash(newPassword, 10));
  ActivityLog.log({
    userId: req.user.user_id, action: 'PASSWORD_CHANGED', entityType: 'User',
    entityId: req.user.user_id, description: 'Password changed from profile', ip: req.ip
  });
  req.flash('success', 'Your password has been changed.');
  return res.redirect('/profile');
});
