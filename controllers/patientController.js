/**
 * Patient module — registration, duplicate detection, search, profile and insurance.
 * Requirements: FR-02.1–02.4, FR-07.1–07.2, FR-16.1, NFR-14.
 */
const { getDatabase } = require('../config/db');
const Patient = require('../models/Patient');
const Insurance = require('../models/Insurance');
const Appointment = require('../models/Appointment');
const MedicalRecord = require('../models/MedicalRecord');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const ActivityLog = require('../models/ActivityLog');
const Doctor = require('../models/Doctor');
const asyncHandler = require('../utils/asyncHandler');
const { GENDERS } = require('../config/constants');
const { text, validate, isEmail, isISODate } = require('../utils/validators');
const { pagination, todayISO, calculateAge } = require('../utils/helpers');

function emptyPatientForm() {
  return {
    full_name: '', date_of_birth: '', gender: '', contact_number: '', email: '',
    address: '', emergency_contact_name: '', emergency_contact_phone: '', is_active: 1
  };
}

function patientFormFromBody(body = {}) {
  return {
    full_name: text(body.full_name),
    date_of_birth: text(body.date_of_birth),
    gender: text(body.gender),
    contact_number: text(body.contact_number),
    email: text(body.email).toLowerCase(),
    address: text(body.address),
    emergency_contact_name: text(body.emergency_contact_name),
    emergency_contact_phone: text(body.emergency_contact_phone),
    is_active: body.is_active === undefined ? 1 : (body.is_active ? 1 : 0)
  };
}

function insuranceFormFromBody(body = {}) {
  return {
    provider_name: text(body.provider_name),
    policy_number: text(body.policy_number),
    member_id: text(body.member_id),
    coverage_type: text(body.coverage_type),
    coverage_percentage: text(body.coverage_percentage),
    expiry_date: text(body.expiry_date)
  };
}

function validatePatient(form) {
  const errors = validate(form, {
    full_name: [{ required: true, minLength: 2, maxLength: 100, message: 'Enter the patient’s full name.' }],
    date_of_birth: [{
      required: true,
      custom: value => isISODate(value) && value <= todayISO(),
      message: 'Enter a valid date of birth that is not in the future.'
    }],
    gender: [{ required: true, custom: value => GENDERS.includes(value), message: 'Select a valid gender.' }],
    contact_number: [{ required: true, phone: true, message: 'Enter a valid contact number (8–15 digits).' }],
    email: [{ email: true, message: 'Enter a valid email address or leave it blank.' }],
    emergency_contact_phone: [{ phone: true, message: 'Enter a valid emergency contact number.' }],
    address: [{ maxLength: 300, message: 'Address is too long.' }]
  });
  if (form.date_of_birth && isISODate(form.date_of_birth)) {
    const age = calculateAge(form.date_of_birth);
    if (age > 130) errors.date_of_birth = 'Please check the date of birth — the calculated age is over 130 years.';
  }
  return errors;
}

function validateInsurance(form, { required = false } = {}) {
  const errors = {};
  const anyValue = Object.values(form).some(Boolean);
  if (!required && !anyValue) return errors;
  if (!form.provider_name) errors.provider_name = 'Insurance provider is required.';
  if (!form.policy_number) errors.policy_number = 'Policy number is required.';
  if (form.coverage_percentage === '') {
    errors.coverage_percentage = 'Coverage percentage is required.';
  } else {
    const n = Number(form.coverage_percentage);
    if (!Number.isFinite(n) || n < 0 || n > 100) errors.coverage_percentage = 'Coverage must be between 0 and 100.';
  }
  if (form.expiry_date && !isISODate(form.expiry_date)) errors.expiry_date = 'Enter a valid expiry date.';
  return errors;
}

function renderForm(res, { mode, patient, form, errors, insurances, status = 200 }) {
  return res.status(status).render('patients/form', {
    pageTitle: mode === 'create' ? 'Register patient' : 'Edit patient',
    activeNav: 'patients',
    mode,
    patient: patient || null,
    form,
    errors,
    insurances: insurances || [],
    genders: GENDERS
  });
}

// FR-07.1 / FR-07.2 — searchable patient directory.
exports.index = (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const q = text(req.query.q);
  const activeOnly = req.query.status !== 'inactive';
  const pager = pagination(0, page, 10);
  const { rows, total } = Patient.search({ q, page: pager.page, limit: pager.limit, activeOnly });
  return res.render('patients/index', {
    pageTitle: 'Patients',
    activeNav: 'patients',
    patients: rows,
    filters: { q, status: activeOnly ? 'active' : 'inactive' },
    pager: pagination(total, pager.page, pager.limit),
    query: req.query
  });
};

// FR-02.1 — registration form.
exports.showCreate = (req, res) => {
  renderForm(res, {
    mode: 'create',
    patient: null,
    form: emptyPatientForm(),
    errors: {},
    insurances: []
  });
};

// FR-02.1–02.4 — validate, detect duplicates and save patient + insurance.
exports.create = asyncHandler(async (req, res) => {
  const form = patientFormFromBody(req.body);
  const insurance = insuranceFormFromBody(req.body);
  const errors = validatePatient(form);
  Object.assign(errors, validateInsurance(insurance));
  const hasInsurance = Boolean(insurance.provider_name || insurance.policy_number);

  if (!errors.contact_number || !errors.full_name || !errors.date_of_birth) {
    const duplicate = Patient.findDuplicate({
      fullName: form.full_name,
      dateOfBirth: form.date_of_birth,
      contactNumber: form.contact_number,
      email: form.email || null
    });
    if (duplicate) {
      req.flash('error', `A matching patient already exists: ${duplicate.full_name} (ID #${duplicate.patient_id}). The existing record was opened instead of creating a duplicate.`);
      return res.redirect(`/patients/${duplicate.patient_id}`);
    }
  }

  if (Object.keys(errors).length) {
    return renderForm(res, {
      mode: 'create', patient: null, form, errors, insurances: [insurance], status: 422
    });
  }

  const db = getDatabase();
  let patientId;
  try {
    const tx = db.transaction(() => {
      const patient = Patient.create({
        full_name: form.full_name,
        date_of_birth: form.date_of_birth,
        gender: form.gender,
        contact_number: form.contact_number,
        email: form.email || null,
        address: form.address || null,
        emergency_contact_name: form.emergency_contact_name || null,
        emergency_contact_phone: form.emergency_contact_phone || null,
        is_active: form.is_active
      });
      patientId = patient.patient_id;
      if (hasInsurance) {
        Insurance.create({
          patient_id: patientId,
          provider_name: insurance.provider_name,
          policy_number: insurance.policy_number,
          member_id: insurance.member_id || null,
          coverage_type: insurance.coverage_type || null,
          coverage_percentage: Number(insurance.coverage_percentage || 0),
          expiry_date: insurance.expiry_date || null
        });
      }
    });
    tx();
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      errors.policy_number = 'These insurance details are already registered.';
      return renderForm(res, {
        mode: 'create', patient: null, form, errors, insurances: [insurance], status: 422
      });
    }
    throw error;
  }

  ActivityLog.log({
    userId: req.user.user_id,
    action: 'PATIENT_REGISTERED',
    entityType: 'Patient',
    entityId: patientId,
    description: `Registered patient ${form.full_name}`,
    ip: req.ip
  });
  req.flash('success', `${form.full_name} was registered successfully.`);
  return res.redirect(`/patients/${patientId}`);
});

// FR-07.2 / FR-16.1 — full patient profile.
exports.show = (req, res) => {
  const patient = Patient.findById(req.params.id);
  if (!patient) {
    req.flash('error', 'Patient not found.');
    return res.redirect('/patients');
  }

  const role = req.user.role;
  if (role === 'doctor' && req.doctor && !Doctor.hasPatient(req.doctor.doctor_id, patient.patient_id)) {
    return res.status(403).render('errors/403', {
      pageTitle: 'Record access restricted',
      activeNav: 'patients',
      message: 'You can only open patients who have an appointment with you.'
    });
  }

  const canViewClinical = role !== 'billing';
  const appointments = Appointment.byPatient(patient.patient_id, { limit: 20 }).rows;
  const records = canViewClinical
    ? MedicalRecord.byPatient(patient.patient_id, { includeArchived: false, limit: 50 })
    : [];
  const invoices = ['admin', 'billing', 'receptionist'].includes(role)
    ? Invoice.list({ patientId: patient.patient_id, limit: 20 }).rows
    : [];
  const payments = ['admin', 'billing'].includes(role)
    ? Payment.list({ patientId: patient.patient_id, limit: 20 }).rows
    : [];
  const insurances = Insurance.findByPatient(patient.patient_id);

  return res.render('patients/show', {
    pageTitle: patient.full_name,
    activeNav: 'patients',
    patient,
    age: calculateAge(patient.date_of_birth),
    appointments,
    records,
    invoices,
    payments,
    insurances,
    activeInsurance: Insurance.findActiveByPatient(patient.patient_id),
    canViewClinical,
    showClinicalNotes: role === 'doctor' || role === 'admin' || role === 'patient',
    canEdit: ['admin', 'receptionist'].includes(role),
    canManageInsurance: ['admin', 'receptionist'].includes(role),
    canViewBilling: ['admin', 'billing', 'receptionist'].includes(role),
    canBook: ['admin', 'receptionist'].includes(role)
  });
};

exports.showEdit = (req, res) => {
  const patient = Patient.findById(req.params.id);
  if (!patient) {
    req.flash('error', 'Patient not found.');
    return res.redirect('/patients');
  }
  return renderForm(res, {
    mode: 'edit',
    patient,
    form: {
      full_name: patient.full_name,
      date_of_birth: patient.date_of_birth,
      gender: patient.gender,
      contact_number: patient.contact_number,
      email: patient.email || '',
      address: patient.address || '',
      emergency_contact_name: patient.emergency_contact_name || '',
      emergency_contact_phone: patient.emergency_contact_phone || '',
      is_active: patient.is_active
    },
    errors: {},
    insurances: Insurance.findByPatient(patient.patient_id)
  });
};

// FR-02.4 — update details with server-side validation.
exports.update = asyncHandler(async (req, res) => {
  const patient = Patient.findById(req.params.id);
  if (!patient) {
    req.flash('error', 'Patient not found.');
    return res.redirect('/patients');
  }
  const form = patientFormFromBody(req.body);
  const errors = validatePatient(form);
  if (Object.keys(errors).length) {
    return renderForm(res, {
      mode: 'edit', patient, form, errors,
      insurances: Insurance.findByPatient(patient.patient_id), status: 422
    });
  }
  Patient.update(patient.patient_id, {
    full_name: form.full_name,
    date_of_birth: form.date_of_birth,
    gender: form.gender,
    contact_number: form.contact_number,
    email: form.email || null,
    address: form.address || null,
    emergency_contact_name: form.emergency_contact_name || null,
    emergency_contact_phone: form.emergency_contact_phone || null,
    is_active: form.is_active
  });
  ActivityLog.log({
    userId: req.user.user_id, action: 'PATIENT_UPDATED', entityType: 'Patient',
    entityId: patient.patient_id, description: `Updated patient ${form.full_name}`, ip: req.ip
  });
  req.flash('success', 'Patient details updated.');
  return res.redirect(`/patients/${patient.patient_id}`);
});

// Administrator / receptionist — archive or restore a patient profile.
exports.toggleActive = (req, res) => {
  const patient = Patient.findById(req.params.id);
  if (!patient) {
    req.flash('error', 'Patient not found.');
    return res.redirect('/patients');
  }
  const nextActive = patient.is_active ? 0 : 1;
  Patient.update(patient.patient_id, { is_active: nextActive });
  ActivityLog.log({
    userId: req.user.user_id,
    action: nextActive ? 'PATIENT_RESTORED' : 'PATIENT_ARCHIVED',
    entityType: 'Patient',
    entityId: patient.patient_id,
    description: `${nextActive ? 'Restored' : 'Archived'} patient ${patient.full_name}`,
    ip: req.ip
  });
  req.flash('success', `Patient ${nextActive ? 'restored' : 'archived'} successfully.`);
  return res.redirect(`/patients/${patient.patient_id}`);
};

exports.addInsurance = (req, res) => {
  const patient = Patient.findById(req.params.id);
  if (!patient) {
    req.flash('error', 'Patient not found.');
    return res.redirect('/patients');
  }
  const form = insuranceFormFromBody(req.body);
  const errors = validateInsurance(form, { required: true });
  if (Object.keys(errors).length) {
    req.flash('error', Object.values(errors)[0]);
    return res.redirect(`/patients/${patient.patient_id}#insurance`);
  }
  try {
    const insurance = Insurance.create({
      patient_id: patient.patient_id,
      provider_name: form.provider_name,
      policy_number: form.policy_number,
      member_id: form.member_id || null,
      coverage_type: form.coverage_type || null,
      coverage_percentage: Number(form.coverage_percentage || 0),
      expiry_date: form.expiry_date || null
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'INSURANCE_ADDED', entityType: 'Insurance',
      entityId: insurance.insurance_id,
      description: `Added ${form.provider_name} policy for ${patient.full_name}`, ip: req.ip
    });
    req.flash('success', 'Insurance policy added.');
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      req.flash('error', 'These insurance details already exist.');
    } else {
      throw error;
    }
  }
  return res.redirect(`/patients/${patient.patient_id}#insurance`);
};

exports.updateInsurance = (req, res) => {
  const patient = Patient.findById(req.params.id);
  const insurance = Insurance.findById(req.params.insuranceId);
  if (!patient || !insurance || insurance.patient_id !== patient.patient_id) {
    req.flash('error', 'Insurance policy not found for this patient.');
    return res.redirect(`/patients/${req.params.id}#insurance`);
  }
  const form = insuranceFormFromBody(req.body);
  const errors = validateInsurance(form, { required: true });
  if (Object.keys(errors).length) {
    req.flash('error', Object.values(errors)[0]);
    return res.redirect(`/patients/${patient.patient_id}#insurance`);
  }
  Insurance.update(insurance.insurance_id, {
    provider_name: form.provider_name,
    policy_number: form.policy_number,
    member_id: form.member_id || null,
    coverage_type: form.coverage_type || null,
    coverage_percentage: Number(form.coverage_percentage || 0),
    expiry_date: form.expiry_date || null
  });
  ActivityLog.log({
    userId: req.user.user_id, action: 'INSURANCE_UPDATED', entityType: 'Insurance',
    entityId: insurance.insurance_id, description: `Updated insurance policy for ${patient.full_name}`, ip: req.ip
  });
  req.flash('success', 'Insurance policy updated.');
  return res.redirect(`/patients/${patient.patient_id}#insurance`);
};

exports.deactivateInsurance = (req, res) => {
  const patient = Patient.findById(req.params.id);
  const insurance = Insurance.findById(req.params.insuranceId);
  if (!patient || !insurance || insurance.patient_id !== patient.patient_id) {
    req.flash('error', 'Insurance policy not found for this patient.');
    return res.redirect(`/patients/${req.params.id}#insurance`);
  }
  Insurance.deactivate(insurance.insurance_id);
  ActivityLog.log({
    userId: req.user.user_id, action: 'INSURANCE_DEACTIVATED', entityType: 'Insurance',
    entityId: insurance.insurance_id, description: `Deactivated insurance policy for ${patient.full_name}`, ip: req.ip
  });
  req.flash('success', 'Insurance policy deactivated.');
  return res.redirect(`/patients/${patient.patient_id}#insurance`);
};

// Fast JSON lookup used by booking and invoice forms.
exports.apiSearch = (req, res) => {
  const q = text(req.query.q);
  if (q.length < 2) return res.json({ items: [] });
  const { rows } = Patient.search({ q, page: 1, limit: 8 });
  return res.json({
    items: rows.map(patient => ({
      id: patient.patient_id,
      name: patient.full_name,
      phone: patient.contact_number,
      age: calculateAge(patient.date_of_birth),
      gender: patient.gender
    }))
  });
};

// Active insurance policies for a patient (used by the invoice form).
exports.apiInsurance = (req, res) => {
  const patient = Patient.findById(req.params.id);
  if (!patient) return res.status(404).json({ error: 'Patient not found.' });
  return res.json({
    items: Insurance.findByPatient(patient.patient_id)
      .filter(policy => policy.is_active === 1 && (!policy.expiry_date || policy.expiry_date >= todayISO()))
      .map(policy => ({
        id: policy.insurance_id,
        provider: policy.provider_name,
        policyNumber: policy.policy_number,
        coverage: policy.coverage_percentage
      }))
  });
};
