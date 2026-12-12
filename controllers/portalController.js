/**
 * Patient portal — a patient can only see and act on their own data.
 * Requirements: FR-01.2, FR-03.1, FR-04.1, FR-05.1, FR-08.3, FR-10.1, FR-12.4.
 */
const Appointment = require('../models/Appointment');
const MedicalRecord = require('../models/MedicalRecord');
const Prescription = require('../models/Prescription');
const Invoice = require('../models/Invoice');
const InvoiceItem = require('../models/InvoiceItem');
const Payment = require('../models/Payment');
const Insurance = require('../models/Insurance');
const Notification = require('../models/Notification');
const Doctor = require('../models/Doctor');
const Patient = require('../models/Patient');
const appointmentService = require('../services/appointmentService');
const ActivityLog = require('../models/ActivityLog');
const asyncHandler = require('../utils/asyncHandler');
const { text } = require('../utils/validators');
const {
  pagination, todayISO, calculateAge, roundMoney, toISODate, addDays, formatDateLong, formatTime
} = require('../utils/helpers');

const { AppointmentError } = appointmentService;

function requirePatient(req, res) {
  if (!req.patient) {
    res.status(403).render('errors/403', {
      pageTitle: 'Patient profile missing',
      activeNav: 'dashboard',
      message: 'Your patient profile is not configured yet. Please contact the clinic reception.'
    });
    return null;
  }
  return req.patient;
}

function patientInvoiceSummary(patientId) {
  const { rows } = Invoice.list({ patientId, page: 1, limit: 200, order: 'newest' });
  const totals = rows.reduce((acc, invoice) => {
    acc.billed += Number(invoice.payable_amount || 0);
    acc.paid += Number(invoice.paid_amount || 0);
    acc.outstanding += Math.max(Number(invoice.balance || 0), 0);
    if (invoice.status === 'Paid') acc.paidCount += 1;
    if (invoice.status !== 'Paid') acc.openCount += 1;
    return acc;
  }, { billed: 0, paid: 0, outstanding: 0, paidCount: 0, openCount: 0 });
  return {
    invoices: rows,
    billed: roundMoney(totals.billed),
    paid: roundMoney(totals.paid),
    outstanding: roundMoney(totals.outstanding),
    paidCount: totals.paidCount,
    openCount: totals.openCount
  };
}

function loadOwnAppointment(req, res) {
  const patient = requirePatient(req, res);
  if (!patient) return null;
  const appointment = Appointment.findById(req.params.id);
  if (!appointment || appointment.patient_id !== patient.patient_id) {
    req.flash('error', 'Appointment not found in your account.');
    res.redirect('/patient/appointments');
    return null;
  }
  return appointment;
}

// FR-16.1 — patient dashboard.
exports.dashboard = (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  const billing = patientInvoiceSummary(patient.patient_id);
  const upcoming = Appointment.upcomingByPatient(patient.patient_id, 5);
  const recentRecords = MedicalRecord.byPatient(patient.patient_id, { limit: 4 });
  const prescriptions = Prescription.recentForPatient(patient.patient_id, 5);
  const notifications = Notification.list({ patientId: patient.patient_id, page: 1, limit: 5 }).rows;
  const completed = Appointment.list({ patientId: patient.patient_id, status: 'Completed', limit: 1 }).total;
  return res.render('patient/dashboard', {
    pageTitle: 'My health',
    activeNav: 'dashboard',
    patient,
    age: calculateAge(patient.date_of_birth),
    upcoming,
    recentRecords,
    prescriptions,
    notifications,
    billing,
    activeInsurance: Insurance.findActiveByPatient(patient.patient_id),
    stats: {
      upcoming: Appointment.byPatient(patient.patient_id, { scope: 'upcoming', limit: 1 }).total,
      visits: completed,
      records: MedicalRecord.countForPatient(patient.patient_id),
      prescriptions: Prescription.countForPatient(patient.patient_id)
    }
  });
};

// Patient appointment history with scope tabs.
exports.appointments = (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  const scope = ['all', 'upcoming', 'past'].includes(req.query.scope) ? req.query.scope : 'upcoming';
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const pager = pagination(0, page, 8);
  const { rows, total } = Appointment.byPatient(patient.patient_id, {
    page: pager.page, limit: pager.limit, scope
  });
  return res.render('patient/appointments', {
    pageTitle: 'My appointments',
    activeNav: 'appointments',
    patient,
    appointments: rows,
    scope,
    pager: pagination(total, pager.page, pager.limit),
    query: req.query,
    today: todayISO()
  });
};

exports.showBook = (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  return res.render('patient/book', {
    pageTitle: 'Book an appointment',
    activeNav: 'book',
    patient,
    doctors: Doctor.listActive({ q: text(req.query.q) }),
    form: {
      doctor_id: text(req.query.doctorId),
      appointment_date: text(req.query.date) || todayISO(),
      appointment_time: text(req.query.time),
      reason: ''
    },
    errors: {},
    message: null,
    alternatives: [],
    today: todayISO(),
    maxDate: toISODate(addDays(new Date(), 120))
  });
};

// FR-03.1 — patient books for themselves only.
exports.book = asyncHandler(async (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  const form = {
    doctor_id: text(req.body.doctor_id),
    appointment_date: text(req.body.appointment_date),
    appointment_time: text(req.body.appointment_time),
    reason: text(req.body.reason)
  };
  const errors = {};
  if (!form.doctor_id) errors.doctor_id = 'Choose a doctor.';
  if (!form.appointment_date) errors.appointment_date = 'Choose a date.';
  if (!form.appointment_time) errors.appointment_time = 'Choose an available time slot.';

  const render = (payload = {}) => res.status(payload.status || 200).render('patient/book', {
    pageTitle: 'Book an appointment',
    activeNav: 'book',
    patient,
    doctors: Doctor.listActive(),
    form,
    errors: payload.errors || {},
    alternatives: payload.alternatives || [],
    message: payload.message || null,
    today: todayISO(),
    maxDate: toISODate(addDays(new Date(), 120))
  });

  if (Object.keys(errors).length) return render({ errors, status: 422 });

  try {
    const appointment = appointmentService.bookAppointment({
      patientId: patient.patient_id,
      doctorId: Number(form.doctor_id),
      dateISO: form.appointment_date,
      time: form.appointment_time,
      reason: form.reason || null,
      createdBy: req.user.user_id
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'APPOINTMENT_BOOKED', entityType: 'Appointment',
      entityId: appointment.appointment_id,
      description: `Patient self-booked with ${appointment.doctor_name}`, ip: req.ip
    });
    const formatDateLocal = res.locals.formatDateLong || formatDateLong;
    const formatTimeLocal = res.locals.formatTime || formatTime;
    req.flash('success', `Your appointment is confirmed for ${formatDateLocal(appointment.appointment_date)} at ${formatTimeLocal(appointment.appointment_time)}. A mock confirmation was generated.`);
    return res.redirect('/patient/appointments');
  } catch (error) {
    if (error instanceof AppointmentError) {
      return render({
        errors: { form: error.message },
        message: error.message,
        alternatives: error.alternatives || [],
        status: 422
      });
    }
    throw error;
  }
});

exports.showReschedule = (req, res) => {
  const appointment = loadOwnAppointment(req, res);
  if (!appointment) return undefined;
  if (!['Scheduled', 'Rescheduled'].includes(appointment.status)) {
    req.flash('error', 'Only scheduled or rescheduled appointments can be changed.');
    return res.redirect('/patient/appointments');
  }
  return res.render('patient/reschedule', {
    pageTitle: 'Reschedule appointment',
    activeNav: 'appointments',
    patient: req.patient,
    appointment,
    form: {
      appointment_date: appointment.appointment_date,
      appointment_time: appointment.appointment_time
    },
    errors: {},
    alternatives: [],
    today: todayISO(),
    maxDate: toISODate(addDays(new Date(), 120))
  });
};

exports.reschedule = asyncHandler(async (req, res) => {
  const appointment = loadOwnAppointment(req, res);
  if (!appointment) return undefined;
  const form = {
    appointment_date: text(req.body.appointment_date),
    appointment_time: text(req.body.appointment_time)
  };
  if (!form.appointment_date || !form.appointment_time) {
    return res.status(422).render('patient/reschedule', {
      pageTitle: 'Reschedule appointment',
      activeNav: 'appointments',
      patient: req.patient,
      appointment,
      form,
      errors: { form: 'Choose a new date and time.' },
      alternatives: [],
      today: todayISO(),
      maxDate: toISODate(addDays(new Date(), 120))
    });
  }
  try {
    const updated = appointmentService.rescheduleAppointment(appointment.appointment_id, {
      dateISO: form.appointment_date,
      time: form.appointment_time
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'APPOINTMENT_RESCHEDULED', entityType: 'Appointment',
      entityId: updated.appointment_id, description: 'Patient rescheduled an appointment', ip: req.ip
    });
    const formatDateLocal = res.locals.formatDateLong || formatDateLong;
    const formatTimeLocal = res.locals.formatTime || formatTime;
    req.flash('success', `Your appointment was moved to ${formatDateLocal(updated.appointment_date)} at ${formatTimeLocal(updated.appointment_time)}.`);
    return res.redirect('/patient/appointments');
  } catch (error) {
    if (error instanceof AppointmentError) {
      return res.status(422).render('patient/reschedule', {
        pageTitle: 'Reschedule appointment',
        activeNav: 'appointments',
        patient: req.patient,
        appointment,
        form,
        errors: { form: error.message },
        alternatives: error.alternatives || [],
        today: todayISO(),
        maxDate: toISODate(addDays(new Date(), 120))
      });
    }
    throw error;
  }
});

exports.cancel = asyncHandler(async (req, res) => {
  const appointment = loadOwnAppointment(req, res);
  if (!appointment) return undefined;
  try {
    appointmentService.cancelAppointment(appointment.appointment_id, text(req.body.cancel_reason) || 'Cancelled by patient');
    ActivityLog.log({
      userId: req.user.user_id, action: 'APPOINTMENT_CANCELLED', entityType: 'Appointment',
      entityId: appointment.appointment_id, description: 'Patient cancelled an appointment', ip: req.ip
    });
    req.flash('success', 'Your appointment was cancelled and the slot was released.');
  } catch (error) {
    if (error instanceof AppointmentError) req.flash('error', error.message);
    else throw error;
  }
  return res.redirect('/patient/appointments');
});

exports.records = (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  const records = MedicalRecord.byPatient(patient.patient_id, { includeArchived: false, limit: 100 });
  return res.render('patient/records', {
    pageTitle: 'My medical records',
    activeNav: 'records',
    patient,
    records,
    prescriptions: Prescription.findByPatient(patient.patient_id, 200)
  });
};

exports.showRecord = (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  const record = MedicalRecord.findById(req.params.id);
  if (!record || record.patient_id !== patient.patient_id || record.is_archived) {
    return res.status(404).render('errors/404', {
      pageTitle: 'Record not found', activeNav: 'records', requestedPath: req.originalUrl
    });
  }
  return res.render('patient/record', {
    pageTitle: `Visit on ${record.appointment_date || record.created_at}`,
    activeNav: 'records',
    patient,
    record,
    age: calculateAge(patient.date_of_birth),
    prescriptions: Prescription.findByRecord(record.record_id)
  });
};

exports.invoices = (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  const billing = patientInvoiceSummary(patient.patient_id);
  return res.render('patient/invoices', {
    pageTitle: 'My bills',
    activeNav: 'billing',
    patient,
    billing
  });
};

exports.showInvoice = (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  const invoice = Invoice.findById(req.params.id);
  if (!invoice || invoice.patient_id !== patient.patient_id) {
    req.flash('error', 'Invoice not found in your account.');
    return res.redirect('/patient/invoices');
  }
  return res.render('patient/invoice', {
    pageTitle: invoice.invoice_number,
    activeNav: 'billing',
    patient,
    invoice,
    items: InvoiceItem.findByInvoice(invoice.invoice_id),
    payments: Payment.findByInvoice(invoice.invoice_id)
  });
};

exports.receipt = (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  const invoice = Invoice.findById(req.params.id);
  if (!invoice || invoice.patient_id !== patient.patient_id) {
    req.flash('error', 'Invoice not found in your account.');
    return res.redirect('/patient/invoices');
  }
  const payments = Payment.findByInvoice(invoice.invoice_id);
  const paymentId = Number.parseInt(req.query.payment, 10) || null;
  return res.render('billing/receipt', {
    pageTitle: `Receipt ${invoice.invoice_number}`,
    activeNav: 'billing',
    portal: true,
    invoice,
    items: InvoiceItem.findByInvoice(invoice.invoice_id),
    payments,
    highlightPayment: paymentId ? payments.find(payment => payment.payment_id === paymentId) || null : null,
    printedAt: new Date()
  });
};

exports.notifications = (req, res) => {
  const patient = requirePatient(req, res);
  if (!patient) return undefined;
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const pager = pagination(0, page, 10);
  const { rows, total } = Notification.list({ patientId: patient.patient_id, page: pager.page, limit: pager.limit });
  return res.render('patient/notifications', {
    pageTitle: 'My notifications',
    activeNav: 'notifications',
    patient,
    notifications: rows,
    pager: pagination(total, pager.page, pager.limit),
    query: req.query
  });
};
