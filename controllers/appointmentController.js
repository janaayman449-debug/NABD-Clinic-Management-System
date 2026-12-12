/**
 * Appointments module — booking, rescheduling, cancellation, completion, reminders.
 * Requirements: FR-03, FR-04, FR-05, FR-06, FR-17, FR-20.
 */
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const DoctorSchedule = require('../models/DoctorSchedule');
const Notification = require('../models/Notification');
const Invoice = require('../models/Invoice');
const MedicalRecord = require('../models/MedicalRecord');
const ActivityLog = require('../models/ActivityLog');
const appointmentService = require('../services/appointmentService');
const notificationService = require('../services/notificationService');
const { APPOINTMENT_STATUSES } = require('../config/constants');
const asyncHandler = require('../utils/asyncHandler');
const { text } = require('../utils/validators');
const {
  pagination, todayISO, formatDateLong, formatTime, addDays, toISODate
} = require('../utils/helpers');

const { AppointmentError } = appointmentService;

function bookingForm(body = {}) {
  return {
    patient_id: text(body.patient_id || body.patientId),
    doctor_id: text(body.doctor_id || body.doctorId),
    appointment_date: text(body.appointment_date || body.date) || todayISO(),
    appointment_time: text(body.appointment_time || body.time),
    reason: text(body.reason)
  };
}

function renderBookingForm(res, {
  mode = 'create', appointment = null, form, errors = {}, message = null,
  alternatives = [], status = 200
}) {
  return res.status(status).render('appointments/form', {
    pageTitle: mode === 'create' ? 'Book appointment' : 'Reschedule appointment',
    activeNav: 'appointments',
    mode,
    appointment,
    form,
    errors,
    message,
    alternatives,
    patients: Patient.allActive(),
    doctors: Doctor.listActive(),
    statuses: APPOINTMENT_STATUSES,
    today: todayISO(),
    maxDate: toISODate(addDays(new Date(), 120))
  });
}

async function handleAppointmentError(error, req, res, fallback) {
  if (error instanceof AppointmentError) {
    const form = bookingForm(req.body);
    if (['SLOT_TAKEN', 'DOUBLE_BOOKING', 'DOCTOR_UNAVAILABLE', 'DOCTOR_NOT_WORKING'].includes(error.code)) {
      try {
        const doctor = form.doctor_id ? Doctor.findById(form.doctor_id) : null;
        const patient = form.patient_id ? Patient.findById(form.patient_id) : null;
        await notificationService.notifyUnavailable({
          staffUser: req.user,
          patient,
          doctor,
          date: form.appointment_date,
          time: form.appointment_time,
          alternatives: error.alternatives || []
        });
      } catch (notifyError) {
        console.error('Unavailable-slot notification failed:', notifyError.message);
      }
    }
    return renderBookingForm(res, {
      mode: fallback.mode,
      appointment: fallback.appointment || null,
      form,
      errors: { form: error.message },
      message: error.message,
      alternatives: error.alternatives || [],
      status: 422
    });
  }
  throw error;
}

// FR-03.1 / FR-17.1 — appointment list with filters.
exports.index = (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const filters = {
    q: text(req.query.q),
    status: APPOINTMENT_STATUSES.includes(req.query.status) ? req.query.status : '',
    date: text(req.query.date),
    doctorId: Number.parseInt(req.query.doctorId, 10) || null,
    from: text(req.query.from),
    to: text(req.query.to)
  };
  const pager = pagination(0, page, 10);
  const { rows, total } = Appointment.list({
    ...filters,
    page: pager.page,
    limit: pager.limit,
    order: 'upcoming'
  });
  return res.render('appointments/index', {
    pageTitle: 'Appointments',
    activeNav: 'appointments',
    appointments: rows,
    filters,
    doctors: Doctor.listActive(),
    statuses: APPOINTMENT_STATUSES,
    pager: pagination(total, pager.page, pager.limit),
    today: todayISO(),
    query: req.query
  });
};

// FR-03.1 — booking form with available doctors and patients.
exports.showCreate = (req, res) => {
  const preselectedPatient = Number.parseInt(req.query.patientId, 10) || null;
  const preselectedDoctor = Number.parseInt(req.query.doctorId, 10) || null;
  const preselectedDate = text(req.query.date) || todayISO();
  return renderBookingForm(res, {
    mode: 'create',
    form: {
      patient_id: preselectedPatient ? String(preselectedPatient) : '',
      doctor_id: preselectedDoctor ? String(preselectedDoctor) : '',
      appointment_date: preselectedDate,
      appointment_time: text(req.query.time),
      reason: ''
    }
  });
};

// FR-03.1–03.4, BR-2 — book a slot and let the Observer notify the patient.
exports.create = asyncHandler(async (req, res) => {
  const form = bookingForm(req.body);
  const errors = {};
  if (!form.patient_id) errors.patient_id = 'Select a patient.';
  if (!form.doctor_id) errors.doctor_id = 'Select a doctor.';
  if (!form.appointment_date) errors.appointment_date = 'Choose a date.';
  if (!form.appointment_time) errors.appointment_time = 'Choose a time slot.';
  if (Object.keys(errors).length) {
    return renderBookingForm(res, { mode: 'create', form, errors, status: 422 });
  }

  try {
    const appointment = appointmentService.bookAppointment({
      patientId: Number(form.patient_id),
      doctorId: Number(form.doctor_id),
      dateISO: form.appointment_date,
      time: form.appointment_time,
      reason: form.reason || null,
      createdBy: req.user.user_id
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'APPOINTMENT_BOOKED', entityType: 'Appointment',
      entityId: appointment.appointment_id,
      description: `Booked ${appointment.patient_name} with ${appointment.doctor_name} on ${formatDateLong(appointment.appointment_date)} at ${formatTime(appointment.appointment_time)}`,
      ip: req.ip
    });
    req.flash('success', `Appointment #${appointment.appointment_id} booked for ${appointment.patient_name}. A confirmation notification was processed.`);
    return res.redirect(`/appointments/${appointment.appointment_id}`);
  } catch (error) {
    return await handleAppointmentError(error, req, res, { mode: 'create' });
  }
});

// FR-17.1 — appointment detail.
exports.show = (req, res) => {
  const appointment = Appointment.findById(req.params.id);
  if (!appointment) {
    req.flash('error', 'Appointment not found.');
    return res.redirect('/appointments');
  }
  return res.render('appointments/show', {
    pageTitle: `Appointment #${appointment.appointment_id}`,
    activeNav: 'appointments',
    appointment,
    notifications: Notification.byAppointment(appointment.appointment_id),
    invoice: Invoice.findByAppointment(appointment.appointment_id),
    record: MedicalRecord.findByAppointment(appointment.appointment_id),
    canComplete: ['admin', 'receptionist', 'doctor'].includes(req.user.role),
    canReschedule: ['Scheduled', 'Rescheduled'].includes(appointment.status),
    canCancel: ['Scheduled', 'Rescheduled'].includes(appointment.status),
    canBill: appointment.status === 'Completed' && !Invoice.findByAppointment(appointment.appointment_id),
    today: todayISO()
  });
};

// FR-04.1–04.3 — reschedule form (only Scheduled/Rescheduled).
exports.showReschedule = (req, res) => {
  const appointment = Appointment.findById(req.params.id);
  if (!appointment) {
    req.flash('error', 'Appointment not found.');
    return res.redirect('/appointments');
  }
  if (!['Scheduled', 'Rescheduled'].includes(appointment.status)) {
    req.flash('error', 'Completed or cancelled appointments cannot be rescheduled.');
    return res.redirect(`/appointments/${appointment.appointment_id}`);
  }
  return renderBookingForm(res, {
    mode: 'reschedule',
    appointment,
    form: {
      patient_id: String(appointment.patient_id),
      doctor_id: String(appointment.doctor_id),
      appointment_date: appointment.appointment_date,
      appointment_time: appointment.appointment_time,
      reason: appointment.reason || ''
    }
  });
};

exports.reschedule = asyncHandler(async (req, res) => {
  const appointment = Appointment.findById(req.params.id);
  if (!appointment) {
    req.flash('error', 'Appointment not found.');
    return res.redirect('/appointments');
  }
  const form = bookingForm(req.body);
  try {
    const updated = appointmentService.rescheduleAppointment(appointment.appointment_id, {
      dateISO: form.appointment_date,
      time: form.appointment_time
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'APPOINTMENT_RESCHEDULED', entityType: 'Appointment',
      entityId: updated.appointment_id,
      description: `Rescheduled to ${formatDateLong(updated.appointment_date)} at ${formatTime(updated.appointment_time)}`,
      ip: req.ip
    });
    req.flash('success', 'Appointment rescheduled. The patient was notified through the mock gateway.');
    return res.redirect(`/appointments/${updated.appointment_id}`);
  } catch (error) {
    return handleAppointmentError(error, req, res, { mode: 'reschedule', appointment });
  }
});

// FR-05.1–05.3 — cancellation never deletes, frees the slot and notifies.
exports.cancel = asyncHandler(async (req, res) => {
  const appointment = Appointment.findById(req.params.id);
  if (!appointment) {
    req.flash('error', 'Appointment not found.');
    return res.redirect('/appointments');
  }
  try {
    appointmentService.cancelAppointment(appointment.appointment_id, text(req.body.cancel_reason) || null);
    ActivityLog.log({
      userId: req.user.user_id, action: 'APPOINTMENT_CANCELLED', entityType: 'Appointment',
      entityId: appointment.appointment_id,
      description: `Cancelled appointment for ${appointment.patient_name}`, ip: req.ip
    });
    req.flash('success', 'Appointment cancelled. The slot is now available and the patient was notified.');
  } catch (error) {
    if (error instanceof AppointmentError) req.flash('error', error.message);
    else throw error;
  }
  return res.redirect(`/appointments/${appointment.appointment_id}`);
});

// FR-06.1 / FR-06.4 — mark the visit as Completed.
exports.complete = asyncHandler(async (req, res) => {
  const appointment = Appointment.findById(req.params.id);
  if (!appointment) {
    req.flash('error', 'Appointment not found.');
    return res.redirect('/appointments');
  }
  try {
    appointmentService.completeAppointment(appointment.appointment_id);
    ActivityLog.log({
      userId: req.user.user_id, action: 'APPOINTMENT_COMPLETED', entityType: 'Appointment',
      entityId: appointment.appointment_id,
      description: `Completed appointment for ${appointment.patient_name}`, ip: req.ip
    });
    req.flash('success', 'Visit marked as Completed. It can now be invoiced.');
  } catch (error) {
    if (error instanceof AppointmentError) req.flash('error', error.message);
    else throw error;
  }
  return res.redirect(`/appointments/${appointment.appointment_id}`);
});

// FR-20.1 — manual reminder button.
exports.remind = (req, res) => {
  const appointment = Appointment.findById(req.params.id);
  if (!appointment) {
    req.flash('error', 'Appointment not found.');
    return res.redirect('/appointments');
  }
  try {
    const notification = notificationService.sendManualReminder(appointment.appointment_id);
    ActivityLog.log({
      userId: req.user.user_id, action: 'REMINDER_SENT', entityType: 'Appointment',
      entityId: appointment.appointment_id,
      description: `Manual reminder for ${appointment.patient_name}`, ip: req.ip
    });
    if (notification && notification.status === 'sent') {
      req.flash('success', 'Reminder processed successfully through the mock gateway.');
    } else {
      req.flash('error', 'The reminder could not be delivered. It was flagged for staff follow-up.');
    }
  } catch (error) {
    req.flash('error', error.message);
  }
  return res.redirect(req.get('referer') || `/appointments/${appointment.appointment_id}`);
};

// JSON endpoint used by the live slot picker.
exports.apiSlots = (req, res) => {
  const t = req.t || ((key, fallback) => fallback || key);
  const doctorId = Number.parseInt(req.query.doctorId, 10);
  const dateISO = text(req.query.date);
  const excludeId = Number.parseInt(req.query.exclude, 10) || null;
  if (!doctorId || !dateISO) {
    return res.status(400).json({ error: t('error.doctorDateRequired', 'doctorId and date are required.') });
  }
  const doctor = Doctor.findById(doctorId);
  if (!doctor || !doctor.is_active) {
    return res.status(404).json({ error: t('error.doctorNotFound', 'Doctor not found.') });
  }
  const working = DoctorSchedule.workingHours(doctorId, dateISO);
  const slots = appointmentService.getAvailableSlots(doctorId, dateISO, excludeId);
  const timeLabel = (value) => (res.locals.formatTime ? res.locals.formatTime(value) : formatTime(value));
  const dateLabel = (value) => (res.locals.formatDateLong ? res.locals.formatDateLong(value) : formatDateLong(value));
  return res.json({
    doctor: { id: doctor.doctor_id, name: doctor.full_name, fee: doctor.consultation_fee },
    working: Boolean(working),
    schedule: working ? { start: timeLabel(working.start_time), end: timeLabel(working.end_time) } : null,
    slots: slots.map(time => ({ time, label: timeLabel(time) })),
    alternatives: appointmentService.suggestAlternatives(doctorId, dateISO, excludeId, 6)
      .map(alt => ({ ...alt, label: `${dateLabel(alt.date)} · ${timeLabel(alt.time)}` }))
  });
};
