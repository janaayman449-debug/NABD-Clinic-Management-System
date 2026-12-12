const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Patient = require('../models/Patient');
const ActivityLog = require('../models/ActivityLog');
const asyncHandler = require('../utils/asyncHandler');
const { getDatabase } = require('../config/db');
const { ROLE_HOME } = require('../config/constants');
const { text, isEmail, isPhone, isISODate, passwordErrors, validate } = require('../utils/validators');
const { recordFailure, clear: clearLoginAttempts } = require('../middleware/rateLimit');
const notificationService = require('../services/notificationService');
const emailAdapter = require('../services/emailAdapter');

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

function registrationForm(body = {}) {
  return {
    full_name: text(body.full_name),
    email: text(body.email).toLowerCase(),
    phone: text(body.phone),
    date_of_birth: text(body.date_of_birth),
    gender: text(body.gender),
    national_id: text(body.national_id),
    address: text(body.address),
    emergency_contact_name: text(body.emergency_contact_name),
    emergency_contact_phone: text(body.emergency_contact_phone)
  };
}

// FR-02.1/FR-02.2 — public patient self-registration.
exports.showRegister = (req, res) => {
  if (req.user) return res.redirect(ROLE_HOME[req.user.role] || '/');
  return res.render('auth/register', {
    pageTitle: 'Create a patient account',
    form: registrationForm(),
    errors: {}
  });
};

exports.register = asyncHandler(async (req, res) => {
  const form = registrationForm(req.body);
  const password = req.body.password || '';
  const confirmPassword = req.body.confirmPassword || '';
  const errors = validate(req.body, {
    full_name: [{ required: true, minLength: 2, maxLength: 100, message: 'Enter your full name.' }],
    email: [{ required: true, email: true, message: 'Enter a valid email address.' }],
    phone: [{ required: true, phone: true, message: 'Enter a valid phone number.' }],
    date_of_birth: [{ required: true, date: true, message: 'Enter your date of birth.' }],
    gender: [{ required: true, message: 'Select your gender.' }]
  });

  if (!['Male', 'Female', 'Other'].includes(form.gender)) {
    errors.gender = 'Select a valid gender.';
  }
  if (form.date_of_birth) {
    const dob = new Date(`${form.date_of_birth}T00:00:00`);
    if (dob > new Date()) errors.date_of_birth = 'Date of birth cannot be in the future.';
  }
  // The SRS requires the national ID where available; self-registration makes
  // it mandatory so duplicate patient detection is reliable.
  if (!form.national_id) {
    errors.national_id = 'National ID is required.';
  } else if (!/^\d{14}$/.test(form.national_id)) {
    errors.national_id = 'National ID must be exactly 14 digits.';
  }
  if (form.phone && !isPhone(form.phone)) errors.phone = 'Enter a valid phone number.';
  const pwdErrors = passwordErrors(password);
  if (pwdErrors.length) errors.password = pwdErrors.join(' ');
  if (password !== confirmPassword) errors.confirmPassword = 'Passwords do not match.';
  if (req.body.terms !== 'on' && req.body.terms !== '1') {
    errors.terms = 'Please accept the clinic privacy and treatment notice.';
  }
  if (form.email && User.emailExists(form.email)) {
    errors.email = 'An account already uses this email address. Please sign in or reset your password.';
  }
  if (!errors.email && !errors.phone && !errors.national_id) {
    const duplicate = Patient.findDuplicate({
      fullName: form.full_name,
      dateOfBirth: form.date_of_birth,
      contactNumber: form.phone,
      email: form.email,
      nationalId: form.national_id
    });
    if (duplicate) {
      errors.form = `A patient record already matches these details (patient #${duplicate.patient_id}). Please contact reception to link your account.`;
    }
  }
  if (Object.keys(errors).length) {
    return res.status(422).render('auth/register', {
      pageTitle: 'Create a patient account',
      form,
      errors
    });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const db = getDatabase();
  let created;
  try {
    const createAccount = db.transaction(() => {
      const user = User.create({
        full_name: form.full_name,
        email: form.email,
        phone: form.phone,
        password_hash: passwordHash,
        role: 'patient',
        is_active: 1,
        language: req.session.lang === 'ar' ? 'ar' : 'en',
        branch_id: 1
      });
      const patient = Patient.create({
        user_id: user.user_id,
        full_name: form.full_name,
        date_of_birth: form.date_of_birth,
        gender: form.gender,
        contact_number: form.phone,
        email: form.email,
        address: form.address || null,
        emergency_contact_name: form.emergency_contact_name || null,
        emergency_contact_phone: form.emergency_contact_phone || null,
        national_id: form.national_id,
        registration_source: 'self',
        is_active: 1
      });
      return { user, patient };
    });
    created = createAccount();
  } catch (error) {
    if (/UNIQUE constraint failed: Users.email/i.test(error.message)) {
      return res.status(422).render('auth/register', {
        pageTitle: 'Create a patient account',
        form,
        errors: { email: 'An account already uses this email address.' }
      });
    }
    if (/UNIQUE constraint failed: Patients.national_id/i.test(error.message)) {
      return res.status(422).render('auth/register', {
        pageTitle: 'Create a patient account',
        form,
        errors: { national_id: 'A patient with this national ID already exists. Please contact reception.' }
      });
    }
    throw error;
  }

  let confirmation = 'not_configured';
  try {
    const notification = await notificationService.sendRegistrationConfirmation(created);
    confirmation = notification && notification.status === 'sent' ? 'sent' : 'not_sent';
  } catch (error) {
    console.error('Registration confirmation failed:', error.message);
    confirmation = 'not_sent';
  }
  ActivityLog.log({
    userId: created.user.user_id,
    action: 'PATIENT_REGISTRATION',
    entityType: 'Patient',
    entityId: created.patient.patient_id,
    description: 'Patient self-registration completed.',
    ip: req.ip
  });
  const suffix = confirmation === 'sent'
    ? 'A confirmation email has been sent.'
    : 'Your account is ready. A confirmation email could not be sent because no email provider is configured; reception can confirm your registration.';
  req.flash('success', `Your patient account was created. ${suffix} Please sign in.`);
  return res.redirect('/auth/login');
});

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

// FR-01.3 — forgot/reset password. A real provider is used when configured;
// otherwise the UI clearly labels the development demo link.
exports.showForgotPassword = (req, res) => {
  res.render('auth/forgot-password', {
    pageTitle: 'Forgot password',
    email: '',
    errors: {},
    mockLink: null,
    demoLink: null,
    emailStatus: null,
    providerConfigured: emailAdapter.isConfigured(),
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
      demoLink: null,
      emailStatus: null,
      providerConfigured: emailAdapter.isConfigured(),
      sent: false
    });
  }
  const user = User.findByEmail(email, false);
  let demoLink = null;
  let emailStatus = 'not_requested';
  if (user && user.is_active) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    User.setResetToken(user.user_id, token, expires);
    const result = await emailAdapter.sendPasswordReset({ user: { ...user, email }, token });
    demoLink = result.demoLink || null;
    emailStatus = result.status;
    ActivityLog.log({
      userId: user.user_id,
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'User',
      entityId: user.user_id,
      description: `Password reset requested; email status: ${result.status}.`,
      ip: req.ip
    });
  }
  return res.render('auth/forgot-password', {
    pageTitle: 'Forgot password',
    email,
    errors: {},
    mockLink: null,
    demoLink,
    emailStatus,
    providerConfigured: emailAdapter.isConfigured(),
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
