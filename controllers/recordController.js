/**
 * Medical records module — records, prescriptions, attachments, archive and
 * administrator approval for edits to old history.
 * Requirements: FR-08.1–08.3, FR-09.1–09.4, FR-16.2, NFR-15, BR-1.
 */
const path = require('path');
const fs = require('fs');
const { getDatabase } = require('../config/db');
const MedicalRecord = require('../models/MedicalRecord');
const RecordChangeRequest = require('../models/RecordChangeRequest');
const Prescription = require('../models/Prescription');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const Appointment = require('../models/Appointment');
const ActivityLog = require('../models/ActivityLog');
const asyncHandler = require('../utils/asyncHandler');
const { uploadMedical, uploadRoot } = require('../middleware/upload');
const { text } = require('../utils/validators');
const { pagination, calculateAge, truncate } = require('../utils/helpers');

const OLD_RECORD_HOURS = 24;

function recordAccess(req, record) {
  if (!record) return false;
  if (req.user.role === 'admin' || req.user.role === 'receptionist') return true;
  if (req.user.role === 'doctor' && req.doctor) {
    return record.doctor_id === req.doctor.doctor_id
      || Doctor.hasPatient(req.doctor.doctor_id, record.patient_id);
  }
  if (req.user.role === 'patient' && req.patient) return record.patient_id === req.patient.patient_id;
  return false;
}

function deny(req, res, message = 'You do not have access to this medical record.') {
  return res.status(403).render('errors/403', {
    pageTitle: 'Record access restricted',
    activeNav: 'records',
    message
  });
}

function parsePrescriptions(body = {}) {
  const asArray = value => (Array.isArray(value) ? value : value === undefined ? [] : [value]);
  const medications = asArray(body.medication);
  const dosages = asArray(body.dosage);
  const durations = asArray(body.duration);
  const instructions = asArray(body.instructions);
  const rows = medications.map((medication, index) => ({
    medication: text(medication),
    dosage: text(dosages[index]),
    duration: text(durations[index]),
    instructions: text(instructions[index])
  })).filter(row => row.medication || row.dosage || row.duration || row.instructions);
  return rows;
}

function prescriptionErrors(rows) {
  const errors = [];
  rows.forEach((row, index) => {
    if (!row.medication) errors.push(`Prescription ${index + 1}: medication is required.`);
    if (!row.dosage) errors.push(`Prescription ${index + 1}: dosage is required.`);
    if (!row.duration) errors.push(`Prescription ${index + 1}: duration is required.`);
  });
  return errors;
}

function recordFormData(body = {}, record = null) {
  return {
    patient_id: text(body.patient_id) || (record ? String(record.patient_id) : ''),
    doctor_id: text(body.doctor_id) || (record && record.doctor_id ? String(record.doctor_id) : ''),
    appointment_id: text(body.appointment_id) || (record && record.appointment_id ? String(record.appointment_id) : ''),
    diagnosis: text(body.diagnosis) || (record ? record.diagnosis : ''),
    treatment_notes: text(body.treatment_notes) || (record ? record.treatment_notes : '')
  };
}

function renderCreateForm(req, res, {
  form, prescriptions = [], errors = {}, formError = null, status = 200
}) {
  const doctorPatients = req.user.role === 'doctor' && req.doctor
    ? Doctor.patientsOf(req.doctor.doctor_id, { page: 1, limit: 200 }).rows
    : Patient.allActive();
  return res.status(status).render('records/form', {
    pageTitle: 'New medical record',
    activeNav: 'records',
    form,
    prescriptions,
    errors,
    formError,
    patients: doctorPatients,
    doctors: req.user.role === 'admin' ? Doctor.listActive() : [],
    isAdmin: req.user.role === 'admin',
    today: new Date().toISOString().slice(0, 10)
  });
}

// FR-09.1 — searchable record list. Archived records remain visible by filter.
exports.index = (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const isDoctor = req.user.role === 'doctor' && req.doctor;
  const filters = {
    q: text(req.query.q),
    archived: ['1', 'all'].includes(req.query.archived) ? req.query.archived : '0',
    patientId: Number.parseInt(req.query.patientId, 10) || null,
    doctorId: isDoctor ? req.doctor.doctor_id : null
  };
  const pager = pagination(0, page, 10);
  const { rows, total } = MedicalRecord.list({
    q: filters.q,
    archived: filters.archived,
    patientId: filters.patientId,
    doctorId: filters.doctorId,
    page: pager.page,
    limit: pager.limit,
    order: 'newest'
  });
  return res.render('records/index', {
    pageTitle: 'Medical records',
    activeNav: 'records',
    records: rows,
    filters,
    pager: pagination(total, pager.page, pager.limit),
    query: req.query,
    canCreate: ['doctor', 'admin'].includes(req.user.role),
    canApprove: req.user.role === 'admin',
    roleView: req.user.role
  });
};

exports.showCreate = (req, res) => {
  const patientId = Number.parseInt(req.query.patientId, 10) || null;
  const appointmentId = Number.parseInt(req.query.appointmentId, 10) || null;
  let patient = null;
  if (patientId) patient = Patient.findById(patientId);
  if (req.user.role === 'doctor' && patient && req.doctor
    && !Doctor.hasPatient(req.doctor.doctor_id, patient.patient_id)) {
    return deny(req, res, 'You can only create records for patients who have an appointment with you.');
  }
  return renderCreateForm(req, res, {
    form: {
      patient_id: patientId ? String(patientId) : '',
      doctor_id: req.doctor ? String(req.doctor.doctor_id) : '',
      appointment_id: appointmentId ? String(appointmentId) : '',
      diagnosis: '',
      treatment_notes: ''
    },
    prescriptions: [{ medication: '', dosage: '', duration: '', instructions: '' }]
  });
};

// FR-08.1, FR-08.2, FR-09.2 — create diagnosis, notes, prescriptions and upload.
exports.create = asyncHandler(async (req, res) => {
  const form = recordFormData(req.body);
  const prescriptions = parsePrescriptions(req.body);
  const errors = {};
  if (!form.patient_id) errors.patient_id = 'Select a patient.';
  if (!form.diagnosis) errors.diagnosis = 'Diagnosis is required.';
  if (form.diagnosis.length > 4000) errors.diagnosis = 'Diagnosis is too long (maximum 4000 characters).';

  const patient = form.patient_id ? Patient.findById(Number(form.patient_id)) : null;
  if (!patient) errors.patient_id = 'The selected patient was not found.';

  let appointment = null;
  if (form.appointment_id) {
    appointment = Appointment.findById(Number(form.appointment_id));
    if (!appointment || !patient || appointment.patient_id !== patient.patient_id) {
      errors.appointment_id = 'The selected appointment does not belong to this patient.';
    }
  }

  let doctorId = form.doctor_id ? Number(form.doctor_id) : null;
  if (req.user.role === 'doctor' && req.doctor) doctorId = req.doctor.doctor_id;
  if (doctorId) {
    const doctor = Doctor.findById(doctorId);
    if (!doctor) errors.doctor_id = 'The selected doctor was not found.';
  } else if (appointment) {
    doctorId = appointment.doctor_id;
  }

  const rxErrors = prescriptionErrors(prescriptions);
  if (rxErrors.length) errors.prescriptions = rxErrors.join(' ');
  if (req.file && !['application/pdf', 'image/jpeg', 'image/png'].includes(req.file.mimetype)) {
    errors.attachment = 'Upload a PDF, JPG or PNG file.';
  }

  if (Object.keys(errors).length) {
    return renderCreateForm(req, res, {
      form, prescriptions: prescriptions.length ? prescriptions : [{ medication: '', dosage: '', duration: '', instructions: '' }],
      errors,
      formError: Object.values(errors)[0],
      status: 422
    });
  }

  const attachmentPath = req.file ? path.posix.join('medical', req.file.filename) : null;
  const db = getDatabase();
  let recordId;
  try {
    const tx = db.transaction(() => {
      const record = MedicalRecord.create({
        patient_id: patient.patient_id,
        doctor_id: doctorId,
        appointment_id: appointment ? appointment.appointment_id : null,
        diagnosis: form.diagnosis,
        treatment_notes: form.treatment_notes || null,
        attachment_path: attachmentPath,
        branch_id: appointment?.branch_id || req.user.branch_id || 1
      });
      recordId = record.record_id;
      prescriptions.forEach(row => {
        Prescription.create({ record_id: recordId, ...row });
      });
    });
    tx();
  } catch (error) {
    if (req.file) {
      try { fs.unlinkSync(path.join(uploadRoot, req.file.filename)); } catch (_) { /* ignore */ }
    }
    throw error;
  }

  ActivityLog.log({
    userId: req.user.user_id, action: 'RECORD_CREATED', entityType: 'MedicalRecord',
    entityId: recordId, description: `Created record for ${patient.full_name}`, ip: req.ip
  });
  req.flash('success', 'Medical record saved successfully.');
  return res.redirect(`/records/${recordId}`);
});

// FR-16.2 — record detail with prescriptions and approval history.
exports.show = (req, res) => {
  const record = MedicalRecord.findById(req.params.id);
  if (!record) {
    req.flash('error', 'Medical record not found.');
    return res.redirect('/records');
  }
  if (!recordAccess(req, record)) return deny(req, res);
  const canEdit = req.user.role === 'doctor' || req.user.role === 'admin';
  return res.render('records/show', {
    pageTitle: `Record #${record.record_id}`,
    activeNav: 'records',
    record,
    age: calculateAge(record.patient_dob),
    prescriptions: Prescription.findByRecord(record.record_id),
    changeRequests: RecordChangeRequest.listForRecord(record.record_id),
    canEdit,
    canArchive: canEdit && !record.is_archived,
    canRestore: req.user.role === 'admin' && Boolean(record.is_archived),
    canAddPrescription: canEdit,
    showClinicalNotes: req.user.role !== 'receptionist',
    isAdmin: req.user.role === 'admin'
  });
};

exports.showEdit = (req, res) => {
  const record = MedicalRecord.findById(req.params.id);
  if (!record) {
    req.flash('error', 'Medical record not found.');
    return res.redirect('/records');
  }
  if (!recordAccess(req, record)) return deny(req, res);
  if (!['doctor', 'admin'].includes(req.user.role)) return deny(req, res, 'Your role cannot edit medical records.');
  const isOld = MedicalRecord.isOlderThan(record.record_id, OLD_RECORD_HOURS);
  return res.render('records/edit', {
    pageTitle: `Edit record #${record.record_id}`,
    activeNav: 'records',
    record,
    form: {
      diagnosis: record.diagnosis,
      treatment_notes: record.treatment_notes || ''
    },
    errors: {},
    isOld,
    requiresApproval: isOld && req.user.role === 'doctor',
    hasPending: RecordChangeRequest.pendingForRecord(record.record_id).length > 0
  });
};

// FR-09.3 / BR-1 — old history is changed only after Administrator approval.
exports.update = asyncHandler(async (req, res) => {
  const record = MedicalRecord.findById(req.params.id);
  if (!record) {
    req.flash('error', 'Medical record not found.');
    return res.redirect('/records');
  }
  if (!recordAccess(req, record)) return deny(req, res);
  if (!['doctor', 'admin'].includes(req.user.role)) return deny(req, res, 'Your role cannot edit medical records.');

  const diagnosis = text(req.body.diagnosis);
  const treatmentNotes = text(req.body.treatment_notes);
  const errors = {};
  if (!diagnosis) errors.diagnosis = 'Diagnosis is required.';
  if (diagnosis.length > 4000) errors.diagnosis = 'Diagnosis is too long (maximum 4000 characters).';
  if (treatmentNotes.length > 8000) errors.treatment_notes = 'Treatment notes are too long (maximum 8000 characters).';
  const isOld = MedicalRecord.isOlderThan(record.record_id, OLD_RECORD_HOURS);
  const requiresApproval = isOld && req.user.role === 'doctor';

  if (Object.keys(errors).length) {
    return res.status(422).render('records/edit', {
      pageTitle: `Edit record #${record.record_id}`,
      activeNav: 'records',
      record,
      form: { diagnosis, treatment_notes: treatmentNotes },
      errors,
      isOld,
      requiresApproval,
      hasPending: RecordChangeRequest.pendingForRecord(record.record_id).length > 0
    });
  }

  if (requiresApproval) {
    if (RecordChangeRequest.pendingForRecord(record.record_id).length) {
      req.flash('error', 'There is already a pending change request for this record. Please wait for the administrator to review it.');
      return res.redirect(`/records/${record.record_id}`);
    }
    const request = RecordChangeRequest.create({
      record_id: record.record_id,
      requested_by: req.user.user_id,
      proposed_diagnosis: diagnosis,
      proposed_treatment_notes: treatmentNotes || null
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'RECORD_CHANGE_REQUESTED', entityType: 'MedicalRecord',
      entityId: record.record_id,
      description: `Requested approval for record change (request #${request.request_id})`, ip: req.ip
    });
    req.flash('success', 'This record is older than 24 hours, so your edit was submitted to the administrator for approval.');
    return res.redirect(`/records/${record.record_id}`);
  }

  MedicalRecord.update(record.record_id, { diagnosis, treatment_notes: treatmentNotes || null });
  if (req.file) {
    MedicalRecord.setAttachment(record.record_id, path.posix.join('medical', req.file.filename));
  }
  ActivityLog.log({
    userId: req.user.user_id, action: 'RECORD_UPDATED', entityType: 'MedicalRecord',
    entityId: record.record_id,
    description: `${req.user.role === 'admin' ? 'Administrator' : 'Doctor'} updated the medical record`, ip: req.ip
  });
  req.flash('success', 'Medical record updated successfully.');
  return res.redirect(`/records/${record.record_id}`);
});

// FR-09.1 — archive instead of delete.
exports.archive = (req, res) => {
  const record = MedicalRecord.findById(req.params.id);
  if (!record) {
    req.flash('error', 'Medical record not found.');
    return res.redirect('/records');
  }
  if (!recordAccess(req, record) || !['doctor', 'admin'].includes(req.user.role)) return deny(req, res);
  MedicalRecord.archive(record.record_id);
  ActivityLog.log({
    userId: req.user.user_id, action: 'RECORD_ARCHIVED', entityType: 'MedicalRecord',
    entityId: record.record_id, description: 'Archived a medical record (no deletion)', ip: req.ip
  });
  req.flash('success', 'Record archived. It remains available under the archived filter — nothing was deleted.');
  return res.redirect(`/records/${record.record_id}`);
};

exports.restore = (req, res) => {
  const record = MedicalRecord.findById(req.params.id);
  if (!record) {
    req.flash('error', 'Medical record not found.');
    return res.redirect('/records');
  }
  MedicalRecord.restore(record.record_id);
  ActivityLog.log({
    userId: req.user.user_id, action: 'RECORD_RESTORED', entityType: 'MedicalRecord',
    entityId: record.record_id, description: 'Restored an archived medical record', ip: req.ip
  });
  req.flash('success', 'Record restored to the active history.');
  return res.redirect(`/records/${record.record_id}`);
};

// FR-08.2 — add a prescription to an existing record.
exports.addPrescription = (req, res) => {
  const record = MedicalRecord.findById(req.params.id);
  if (!record) {
    req.flash('error', 'Medical record not found.');
    return res.redirect('/records');
  }
  if (!recordAccess(req, record) || !['doctor', 'admin'].includes(req.user.role)) return deny(req, res);
  const row = {
    medication: text(req.body.medication),
    dosage: text(req.body.dosage),
    duration: text(req.body.duration),
    instructions: text(req.body.instructions)
  };
  const errors = prescriptionErrors([row]);
  if (errors.length) {
    req.flash('error', errors[0]);
    return res.redirect(`/records/${record.record_id}#prescriptions`);
  }
  Prescription.create({ record_id: record.record_id, ...row });
  ActivityLog.log({
    userId: req.user.user_id, action: 'PRESCRIPTION_ADDED', entityType: 'MedicalRecord',
    entityId: record.record_id, description: `Added prescription ${row.medication}`, ip: req.ip
  });
  req.flash('success', 'Prescription added.');
  return res.redirect(`/records/${record.record_id}#prescriptions`);
};

// FR-09.3 — administrator approval queue.
exports.pending = (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const status = ['Pending', 'Approved', 'Rejected'].includes(req.query.status) ? req.query.status : '';
  const pager = pagination(0, page, 10);
  const { rows, total } = RecordChangeRequest.listAll({ status, page: pager.page, limit: pager.limit });
  return res.render('records/pending', {
    pageTitle: 'Record change approvals',
    activeNav: 'approvals',
    requests: rows,
    filters: { status },
    pending: RecordChangeRequest.listPending(),
    pager: pagination(total, pager.page, pager.limit),
    query: req.query
  });
};

exports.approve = (req, res) => {
  const request = RecordChangeRequest.findById(req.params.id);
  if (!request) {
    req.flash('error', 'Change request not found.');
    return res.redirect('/records/pending');
  }
  const ok = RecordChangeRequest.approve(request.request_id, req.user.user_id, text(req.body.review_notes) || null);
  if (!ok) {
    req.flash('error', 'This request has already been reviewed.');
    return res.redirect('/records/pending');
  }
  ActivityLog.log({
    userId: req.user.user_id, action: 'RECORD_CHANGE_APPROVED', entityType: 'MedicalRecord',
    entityId: request.record_id,
    description: `Approved record change request #${request.request_id} for ${request.patient_name}`, ip: req.ip
  });
  req.flash('success', `Change approved. Record #${request.record_id} now contains the updated diagnosis and notes.`);
  return res.redirect('/records/pending');
};

exports.reject = (req, res) => {
  const request = RecordChangeRequest.findById(req.params.id);
  if (!request) {
    req.flash('error', 'Change request not found.');
    return res.redirect('/records/pending');
  }
  RecordChangeRequest.reject(request.request_id, req.user.user_id, text(req.body.review_notes) || null);
  ActivityLog.log({
    userId: req.user.user_id, action: 'RECORD_CHANGE_REJECTED', entityType: 'MedicalRecord',
    entityId: request.record_id,
    description: `Rejected record change request #${request.request_id}`, ip: req.ip
  });
  req.flash('success', 'Change request rejected. The original history is unchanged.');
  return res.redirect('/records/pending');
};

// FR-09.2 — authenticated attachment download (files are never publicly served).
exports.downloadAttachment = (req, res) => {
  const record = MedicalRecord.findById(req.params.id);
  if (!record || !record.attachment_path) {
    req.flash('error', 'Attachment not found.');
    return res.redirect('/records');
  }
  if (!recordAccess(req, record)) return deny(req, res);
  const filename = path.basename(record.attachment_path);
  const absolute = path.join(uploadRoot, filename);
  if (!fs.existsSync(absolute)) {
    req.flash('error', 'The attachment file is missing from storage.');
    return res.redirect(`/records/${record.record_id}`);
  }
  return res.download(absolute, `${record.patient_name.replace(/[^\w-]+/g, '_')}-record-${record.record_id}${path.extname(filename)}`);
};

exports.upload = uploadMedical.single('attachment');
