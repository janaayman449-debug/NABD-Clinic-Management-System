const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Patient = require('../models/Patient');
const Appointment = require('../models/Appointment');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Notification = require('../models/Notification');
const MedicalRecord = require('../models/MedicalRecord');
const RecordChangeRequest = require('../models/RecordChangeRequest');
const ActivityLog = require('../models/ActivityLog');
const asyncHandler = require('../utils/asyncHandler');
const { ROLES, ROLE_LABELS, GENDERS, APPOINTMENT_STATUSES } = require('../config/constants');
const { text, validate, isEmail, passwordErrors } = require('../utils/validators');
const { pagination, todayISO } = require('../utils/helpers');

exports.dashboard = (req, res) => {
  const statusCounts = APPOINTMENT_STATUSES.reduce((acc, status) => {
    acc[status] = Appointment.countByStatus(status);
    return acc;
  }, {});
  const revenueRows = Payment.monthlyRevenue(6);
  const revenueMap = new Map(revenueRows.map(row => [row.month, Number(row.total)]));
  const revenueMonths = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    revenueMonths.push({ month: key, total: revenueMap.get(key) || 0 });
  }
  const weekRows = Appointment.last7Days();
  const alerts = [];
  const failedNotifications = Notification.countByStatus('failed');
  const followUp = Notification.countFollowUp();
  const pendingApprovals = RecordChangeRequest.countPending();
  const unbilled = Appointment.completedWithoutInvoice().length;
  if (failedNotifications) {
    const key = failedNotifications === 1 ? 'admin.alert.failedNotification' : 'admin.alert.failedNotifications';
    alerts.push({ type: 'danger', icon: 'bi-envelope-exclamation', text: req.t(key, '', { count: failedNotifications }), href: '/notifications?status=failed' });
  }
  if (followUp) {
    const key = followUp === 1 ? 'admin.alert.followUpOne' : 'admin.alert.followUpMany';
    alerts.push({ type: 'warning', icon: 'bi-person-check', text: req.t(key, '', { count: followUp }), href: '/notifications?followUp=1' });
  }
  if (pendingApprovals) {
    const key = pendingApprovals === 1 ? 'admin.alert.pendingApprovalOne' : 'admin.alert.pendingApprovalMany';
    alerts.push({ type: 'info', icon: 'bi-clipboard-check', text: req.t(key, '', { count: pendingApprovals }), href: '/records/pending' });
  }
  if (unbilled) {
    const key = unbilled === 1 ? 'admin.alert.unbilledOne' : 'admin.alert.unbilledMany';
    alerts.push({ type: 'warning', icon: 'bi-receipt', text: req.t(key, '', { count: unbilled }), href: '/billing/invoices/generate' });
  }

  return res.render('admin/dashboard', {
    pageTitle: 'Administrator overview',
    activeNav: 'dashboard',
    stats: {
      patients: Patient.countActive(),
      doctors: Doctor.countActive(),
      appointments: Appointment.countAll(),
      todayAppointments: Appointment.countToday(),
      revenue: Payment.totalRevenue(),
      todayRevenue: Payment.todayRevenue(),
      outstanding: Invoice.totalOutstanding(),
      pendingInvoices: Invoice.countByStatus('Pending') + Invoice.countByStatus('Partially Paid'),
      paidInvoices: Invoice.countByStatus('Paid'),
      activeUsers: User.count(),
      pendingApprovals,
      failedNotifications,
      followUp,
      unbilled,
      completedThisMonth: Appointment.countCompletedThisMonth(),
      newPatientsThisMonth: Patient.countRegisteredThisMonth()
    },
    statusCounts,
    revenueMonths,
    weekRows,
    recentActivities: ActivityLog.recent(8),
    recentAppointments: Appointment.recent(6),
    recentInvoices: Invoice.recent(5),
    roleCounts: ROLES.reduce((acc, role) => {
      acc[role] = User.countByRole(role);
      return acc;
    }, {}),
    alerts
  });
};

exports.users = (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const { search = '', role = '', status = '', sort = 'newest' } = req.query;
  const pager = pagination(0, page, 10);
  const { rows, total } = User.list({ search, role, status, page: pager.page, limit: pager.limit, sort });
  const pagerWithTotal = pagination(total, pager.page, pager.limit);
  return res.render('admin/users', {
    pageTitle: 'User management',
    activeNav: 'users',
    users: rows,
    filters: { search, role, status, sort },
    pager: pagerWithTotal,
    roles: ROLES,
    query: req.query
  });
};

function userFormData(body = {}) {
  return {
    full_name: body.full_name || '',
    email: body.email || '',
    phone: body.phone || '',
    role: body.role || 'receptionist',
    is_active: body.is_active === undefined ? 1 : (body.is_active ? 1 : 0),
    specialization: body.specialization || '',
    qualification: body.qualification || '',
    consultation_fee: body.consultation_fee || '',
    date_of_birth: body.date_of_birth || '',
    gender: body.gender || '',
    contact_number: body.contact_number || body.phone || '',
    address: body.address || ''
  };
}

exports.showCreateUser = (req, res) => {
  res.render('admin/user-form', {
    pageTitle: 'Create user account',
    activeNav: 'users',
    mode: 'create',
    userRecord: null,
    form: userFormData(),
    errors: {},
    roles: ROLES,
    genders: GENDERS
  });
};

function validateUserForm(body, { isEdit = false, existingRole = null, existingUser = null } = {}) {
  const form = userFormData(body);
  const errors = validate(body, {
    full_name: [{ required: true, minLength: 2, message: 'Enter the full name.' }],
    email: [{ required: true, email: true }],
    role: [{ required: true, custom: value => ROLES.includes(value), message: 'Select a valid role.' }]
  });
  if (!isEdit || body.password) {
    const pwd = passwordErrors(body.password || '');
    if (pwd.length) errors.password = pwd.join(' ');
    if ((body.password || '') !== (body.confirmPassword || '')) errors.confirmPassword = 'Passwords do not match.';
  }
  if (body.role === 'doctor') {
    if (!text(body.specialization)) errors.specialization = 'Specialization is required for a doctor.';
    if (body.consultation_fee !== undefined && body.consultation_fee !== ''
      && (Number.isNaN(Number(body.consultation_fee)) || Number(body.consultation_fee) < 0)) {
      errors.consultation_fee = 'Consultation fee must be zero or greater.';
    }
  }
  if (body.role === 'patient') {
    if (!text(body.date_of_birth)) errors.date_of_birth = 'Date of birth is required for a patient.';
    if (!text(body.gender)) errors.gender = 'Gender is required for a patient.';
    if (!text(body.contact_number || body.phone)) errors.contact_number = 'Contact number is required for a patient.';
  }
  return { form, errors };
}

exports.createUser = asyncHandler(async (req, res) => {
  const { form, errors } = validateUserForm(req.body);
  if (User.emailExists(form.email)) errors.email = 'An account with this email already exists.';
  if (Object.keys(errors).length) {
    return res.status(422).render('admin/user-form', {
      pageTitle: 'Create user account',
      activeNav: 'users',
      mode: 'create',
      userRecord: null,
      form,
      errors,
      roles: ROLES,
        genders: GENDERS
    });
  }

  const passwordHash = await bcrypt.hash(req.body.password, 10);
  const created = User.create({
    full_name: form.full_name,
    email: form.email,
    phone: form.phone || null,
    password_hash: passwordHash,
    role: form.role,
    is_active: form.is_active
  });

  if (form.role === 'doctor') {
    Doctor.create({
      user_id: created.user_id,
      full_name: form.full_name,
      specialization: form.specialization,
      qualification: form.qualification,
      phone: form.phone,
      email: form.email,
      consultation_fee: form.consultation_fee || 0,
      is_available: 1,
      is_active: 1
    });
  }
  if (form.role === 'patient') {
    Patient.create({
      user_id: created.user_id,
      full_name: form.full_name,
      date_of_birth: form.date_of_birth,
      gender: form.gender,
      contact_number: form.contact_number || form.phone,
      email: form.email,
      address: form.address,
      emergency_contact_name: null,
      emergency_contact_phone: null
    });
  }

  ActivityLog.log({
    userId: req.user.user_id,
    action: 'USER_CREATED',
    entityType: 'User',
    entityId: created.user_id,
    description: `Created ${ROLE_LABELS[form.role]} account for ${form.full_name}`,
    ip: req.ip
  });
  req.flash('success', `${ROLE_LABELS[form.role]} account created for ${form.full_name}.`);
  return res.redirect('/admin/users');
});

exports.showEditUser = (req, res) => {
  const userRecord = User.findById(req.params.id);
  if (!userRecord) {
    req.flash('error', 'User not found.');
    return res.redirect('/admin/users');
  }
  const doctor = Doctor.findByUserId(userRecord.user_id);
  const patient = Patient.findByUserId(userRecord.user_id);
  const form = {
    ...userFormData(userRecord),
    specialization: doctor?.specialization || '',
    qualification: doctor?.qualification || '',
    consultation_fee: doctor?.consultation_fee || '',
    date_of_birth: patient?.date_of_birth || '',
    gender: patient?.gender || '',
    contact_number: patient?.contact_number || userRecord.phone || '',
    address: patient?.address || ''
  };
  return res.render('admin/user-form', {
    pageTitle: 'Edit user account',
    activeNav: 'users',
    mode: 'edit',
    userRecord,
    form,
    errors: {},
    roles: ROLES,
    genders: GENDERS
  });
};

exports.updateUser = asyncHandler(async (req, res) => {
  const userRecord = User.findById(req.params.id);
  if (!userRecord) {
    req.flash('error', 'User not found.');
    return res.redirect('/admin/users');
  }
  const { form, errors } = validateUserForm(req.body, { isEdit: true, existingRole: userRecord.role, existingUser: userRecord });
  if (User.emailExists(form.email, userRecord.user_id)) errors.email = 'Another account already uses this email.';
  if (userRecord.user_id === req.user.user_id && form.role !== 'admin') {
    errors.role = 'You cannot remove the administrator role from your own account.';
  }
  if (userRecord.role === 'admin' && form.role !== 'admin' && User.activeAdmins(userRecord.user_id) === 0) {
    errors.role = 'At least one active administrator account must remain.';
  }
  if (form.is_active === 0 && userRecord.user_id === req.user.user_id) {
    errors.is_active = 'You cannot deactivate your own account.';
  }
  if (form.is_active === 0 && userRecord.role === 'admin' && User.activeAdmins(userRecord.user_id) === 0) {
    errors.is_active = 'At least one active administrator account must remain.';
  }

  if (Object.keys(errors).length) {
    return res.status(422).render('admin/user-form', {
      pageTitle: 'Edit user account',
      activeNav: 'users',
      mode: 'edit',
      userRecord,
      form,
      errors,
      roles: ROLES,
        genders: GENDERS
    });
  }

  User.update(userRecord.user_id, {
    full_name: form.full_name,
    email: form.email,
    phone: form.phone || null,
    role: form.role,
    is_active: form.is_active
  });

  if (req.body.password) {
    User.updatePassword(userRecord.user_id, await bcrypt.hash(req.body.password, 10));
  }

  // Keep the linked role profile consistent with the account role.
  let doctorProfile = Doctor.findByUserId(userRecord.user_id);
  if (form.role === 'doctor') {
    if (doctorProfile) {
      Doctor.update(doctorProfile.doctor_id, {
        full_name: form.full_name,
        specialization: form.specialization,
        qualification: form.qualification,
        phone: form.phone,
        email: form.email,
        consultation_fee: form.consultation_fee || 0,
        is_active: 1
      });
    } else {
      Doctor.create({
        user_id: userRecord.user_id,
        full_name: form.full_name,
        specialization: form.specialization || 'General Medicine',
        qualification: form.qualification,
        phone: form.phone,
        email: form.email,
        consultation_fee: form.consultation_fee || 0
      });
    }
  } else if (doctorProfile) {
    Doctor.update(doctorProfile.doctor_id, { is_active: 0 });
  }

  let patientProfile = Patient.findByUserId(userRecord.user_id);
  if (form.role === 'patient') {
    if (patientProfile) {
      Patient.update(patientProfile.patient_id, {
        full_name: form.full_name,
        date_of_birth: form.date_of_birth,
        gender: form.gender,
        contact_number: form.contact_number || form.phone,
        email: form.email,
        address: form.address
      });
    } else {
      Patient.create({
        user_id: userRecord.user_id,
        full_name: form.full_name,
        date_of_birth: form.date_of_birth,
        gender: form.gender,
        contact_number: form.contact_number || form.phone,
        email: form.email,
        address: form.address
      });
    }
  }

  ActivityLog.log({
    userId: req.user.user_id,
    action: 'USER_UPDATED',
    entityType: 'User',
    entityId: userRecord.user_id,
    description: `Updated account for ${form.full_name}`,
    ip: req.ip
  });
  req.flash('success', 'User account updated successfully.');
  return res.redirect('/admin/users');
});

// FR-14 / NFR-16 — audit trail of account and clinical activity.
exports.activity = (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const pager = pagination(0, page, 15);
  const { rows, total } = ActivityLog.list({ page: pager.page, limit: pager.limit });
  return res.render('admin/activity', {
    pageTitle: 'Activity log',
    activeNav: 'activity',
    logs: rows,
    pager: pagination(total, pager.page, pager.limit),
    query: req.query
  });
};

exports.toggleUser = (req, res) => {
  const userRecord = User.findById(req.params.id);
  if (!userRecord) {
    req.flash('error', 'User not found.');
    return res.redirect('/admin/users');
  }
  if (userRecord.user_id === req.user.user_id) {
    req.flash('error', 'You cannot deactivate your own account.');
    return res.redirect('/admin/users');
  }
  if (userRecord.role === 'admin' && userRecord.is_active && User.activeAdmins(userRecord.user_id) === 0) {
    req.flash('error', 'At least one active administrator account must remain.');
    return res.redirect('/admin/users');
  }
  const newActive = userRecord.is_active ? 0 : 1;
  User.setActive(userRecord.user_id, newActive);
  ActivityLog.log({
    userId: req.user.user_id,
    action: newActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
    entityType: 'User',
    entityId: userRecord.user_id,
    description: `${newActive ? 'Activated' : 'Deactivated'} account for ${userRecord.full_name}`,
    ip: req.ip
  });
  req.flash('success', `Account ${newActive ? 'activated' : 'deactivated'} successfully.`);
  return res.redirect('/admin/users');
};
