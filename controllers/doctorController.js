/**
 * Doctor workspace — personal schedule, appointments and patient list.
 * Requirements: FR-06.1–06.4, FR-17.1, FR-18.1.
 */
const Doctor = require('../models/Doctor');
const DoctorSchedule = require('../models/DoctorSchedule');
const Appointment = require('../models/Appointment');
const MedicalRecord = require('../models/MedicalRecord');
const Patient = require('../models/Patient');
const Notification = require('../models/Notification');
const ActivityLog = require('../models/ActivityLog');
const appointmentService = require('../services/appointmentService');
const notificationService = require('../services/notificationService');
const { APPOINTMENT_STATUSES } = require('../config/constants');
const asyncHandler = require('../utils/asyncHandler');
const { text } = require('../utils/validators');
const {
  pagination, todayISO, addDays, toISODate, formatDateLong, formatTime, timeToMinutes
} = require('../utils/helpers');

const { AppointmentError } = appointmentService;

function requireProfile(req, res) {
  if (!req.doctor) {
    res.status(403).render('errors/403', {
      pageTitle: 'Doctor profile missing',
      activeNav: 'dashboard',
      message: 'Your doctor profile is not configured. Please contact the administrator.'
    });
    return null;
  }
  return req.doctor;
}

function ownAppointment(req, res) {
  const appointment = Appointment.findById(req.params.id);
  const doctor = requireProfile(req, res);
  if (!doctor) return null;
  if (!appointment || appointment.doctor_id !== doctor.doctor_id) {
    req.flash('error', 'Appointment not found in your schedule.');
    res.redirect('/doctor/appointments');
    return null;
  }
  return appointment;
}

// FR-06.1 / FR-17.1 — today's schedule and personal statistics.
exports.dashboard = (req, res) => {
  const doctor = requireProfile(req, res);
  if (!doctor) return undefined;
  const today = todayISO();
  const todayAppointments = Appointment.byDoctorOnDate(doctor.doctor_id, today);
  const weekRows = Appointment.last7Days(doctor.doctor_id);
  const statusCounts = APPOINTMENT_STATUSES.reduce((acc, status) => {
    acc[status] = Appointment.countByStatus(status, doctor.doctor_id);
    return acc;
  }, {});
  return res.render('doctor/dashboard', {
    pageTitle: 'My day',
    activeNav: 'dashboard',
    doctor,
    today,
    todayAppointments,
    upcoming: Appointment.upcomingByDoctor(doctor.doctor_id, 6),
    recentRecords: MedicalRecord.list({ doctorId: doctor.doctor_id, limit: 5 }).rows,
    stats: {
      today: Appointment.countToday(doctor.doctor_id),
      completedMonth: Appointment.countCompletedThisMonth(doctor.doctor_id),
      uniquePatients: Appointment.uniquePatientsSeen(doctor.doctor_id),
      recordsMonth: MedicalRecord.countByDoctorThisMonth(doctor.doctor_id),
      workingDays: DoctorSchedule.countWorkingDays(doctor.doctor_id)
    },
    statusCounts,
    weekRows,
    todayStatus: Appointment.todayByStatus(doctor.doctor_id)
  });
};

// FR-18.1 — working days and hours.
exports.showSchedule = (req, res) => {
  const doctor = requireProfile(req, res);
  if (!doctor) return undefined;
  return res.render('doctor/schedule', {
    pageTitle: 'My availability',
    activeNav: 'schedule',
    doctor,
    week: DoctorSchedule.findByDoctor(doctor.doctor_id),
    today: todayISO()
  });
};

exports.saveSchedule = (req, res) => {
  const doctor = requireProfile(req, res);
  if (!doctor) return undefined;
  const submitted = req.body.days || {};
  const rows = {};
  const errors = [];
  for (const [day, value] of Object.entries(submitted)) {
    const isAvailable = value && (value.is_available === 'on' || value.is_available === '1' || value.is_available === true);
    const start = text(value && value.start_time);
    const end = text(value && value.end_time);
    if (isAvailable) {
      const startMinutes = timeToMinutes(start);
      const endMinutes = timeToMinutes(end);
      if (startMinutes == null || endMinutes == null) {
        errors.push(`${day}: enter valid start and end times.`);
        continue;
      }
      if (endMinutes - startMinutes < 30) {
        errors.push(`${day}: the working window must be at least 30 minutes.`);
        continue;
      }
    }
    rows[day] = {
      is_available: isAvailable ? 1 : 0,
      start_time: start || '09:00',
      end_time: end || '17:00'
    };
  }
  if (errors.length) {
    req.flash('error', errors[0]);
    return res.redirect('/doctor/schedule');
  }
  DoctorSchedule.saveWeek(doctor.doctor_id, rows);
  ActivityLog.log({
    userId: req.user.user_id, action: 'SCHEDULE_UPDATED', entityType: 'Doctor',
    entityId: doctor.doctor_id, description: 'Updated weekly availability', ip: req.ip
  });
  req.flash('success', 'Your weekly availability has been saved. New bookings will follow these hours.');
  return res.redirect('/doctor/schedule');
};

// Doctor's own appointment list.
exports.appointments = (req, res) => {
  const doctor = requireProfile(req, res);
  if (!doctor) return undefined;
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const filters = {
    status: APPOINTMENT_STATUSES.includes(req.query.status) ? req.query.status : '',
    date: text(req.query.date),
    q: text(req.query.q)
  };
  const pager = pagination(0, page, 10);
  const { rows, total } = Appointment.list({
    doctorId: doctor.doctor_id,
    ...filters,
    page: pager.page,
    limit: pager.limit,
    order: 'upcoming'
  });
  return res.render('doctor/appointments', {
    pageTitle: 'My appointments',
    activeNav: 'appointments',
    doctor,
    appointments: rows,
    filters,
    statuses: APPOINTMENT_STATUSES,
    pager: pagination(total, pager.page, pager.limit),
    today: todayISO(),
    query: req.query
  });
};

// Doctor's own patients.
exports.patients = (req, res) => {
  const doctor = requireProfile(req, res);
  if (!doctor) return undefined;
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const q = text(req.query.q);
  const pager = pagination(0, page, 10);
  const { rows, total } = Doctor.patientsOf(doctor.doctor_id, { q, page: pager.page, limit: pager.limit });
  return res.render('doctor/patients', {
    pageTitle: 'My patients',
    activeNav: 'patients',
    doctor,
    patients: rows,
    filters: { q },
    pager: pagination(total, pager.page, pager.limit),
    query: req.query
  });
};

// Doctor's records list.
exports.records = (req, res) => {
  const doctor = requireProfile(req, res);
  if (!doctor) return undefined;
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const q = text(req.query.q);
  const pager = pagination(0, page, 10);
  const { rows, total } = MedicalRecord.list({
    q, doctorId: doctor.doctor_id, page: pager.page, limit: pager.limit
  });
  return res.render('records/index', {
    pageTitle: 'My medical records',
    activeNav: 'records',
    records: rows,
    filters: { q, archived: '0', doctorId: doctor.doctor_id },
    pager: pagination(total, pager.page, pager.limit),
    query: req.query,
    canCreate: true,
    canApprove: false,
    roleView: 'doctor'
  });
};

exports.showReschedule = (req, res) => {
  const appointment = ownAppointment(req, res);
  if (!appointment) return undefined;
  if (!['Scheduled', 'Rescheduled'].includes(appointment.status)) {
    req.flash('error', 'Completed or cancelled appointments cannot be rescheduled.');
    return res.redirect('/doctor/appointments');
  }
  return res.render('appointments/form', {
    pageTitle: 'Reschedule appointment',
    activeNav: 'appointments',
    mode: 'reschedule',
    formAction: `/doctor/appointments/${appointment.appointment_id}/reschedule`,
    appointment,
    form: {
      patient_id: String(appointment.patient_id),
      doctor_id: String(appointment.doctor_id),
      appointment_date: appointment.appointment_date,
      appointment_time: appointment.appointment_time,
      reason: appointment.reason || ''
    },
    errors: {},
    message: null,
    alternatives: [],
    patients: [],
    doctors: [req.doctor],
    statuses: APPOINTMENT_STATUSES,
    today: todayISO(),
    maxDate: toISODate(addDays(new Date(), 120))
  });
};

exports.reschedule = asyncHandler(async (req, res) => {
  const appointment = ownAppointment(req, res);
  if (!appointment) return undefined;
  try {
    const updated = appointmentService.rescheduleAppointment(appointment.appointment_id, {
      dateISO: text(req.body.appointment_date),
      time: text(req.body.appointment_time)
    });
    ActivityLog.log({
      userId: req.user.user_id, action: 'APPOINTMENT_RESCHEDULED', entityType: 'Appointment',
      entityId: updated.appointment_id,
      description: `Doctor rescheduled to ${formatDateLong(updated.appointment_date)} at ${formatTime(updated.appointment_time)}`,
      ip: req.ip
    });
    req.flash('success', 'Appointment rescheduled. The patient was notified through the mock gateway.');
    return res.redirect('/doctor/appointments');
  } catch (error) {
    if (error instanceof AppointmentError) {
      req.flash('error', error.message);
      return res.redirect(`/doctor/appointments/${appointment.appointment_id}/reschedule`);
    }
    throw error;
  }
});

// FR-06.1 / FR-06.4 — doctor marks a visit Completed.
exports.complete = asyncHandler(async (req, res) => {
  const appointment = ownAppointment(req, res);
  if (!appointment) return undefined;
  try {
    appointmentService.completeAppointment(appointment.appointment_id);
    ActivityLog.log({
      userId: req.user.user_id, action: 'APPOINTMENT_COMPLETED', entityType: 'Appointment',
      entityId: appointment.appointment_id,
      description: `Completed visit for ${appointment.patient_name}`, ip: req.ip
    });
    req.flash('success', 'Visit marked as Completed. You can now add the medical record.');
  } catch (error) {
    if (error instanceof AppointmentError) req.flash('error', error.message);
    else throw error;
  }
  return res.redirect(req.get('referer') || '/doctor/appointments');
});

exports.remind = (req, res) => {
  const appointment = ownAppointment(req, res);
  if (!appointment) return undefined;
  const notification = notificationService.sendManualReminder(appointment.appointment_id);
  if (notification && notification.status === 'sent') req.flash('success', 'Reminder processed through the mock gateway.');
  else req.flash('error', 'Reminder failed and was flagged for staff follow-up.');
  return res.redirect(req.get('referer') || '/doctor/appointments');
};

// Convenience action from a patient row: start a record for the latest completed visit.
exports.startRecord = (req, res) => {
  const doctor = requireProfile(req, res);
  if (!doctor) return undefined;
  const patient = Patient.findById(req.params.patientId);
  if (!patient || !Doctor.hasPatient(doctor.doctor_id, patient.patient_id)) {
    req.flash('error', 'Patient not found in your list.');
    return res.redirect('/doctor/patients');
  }
  const completed = Appointment.list({
    doctorId: doctor.doctor_id, patientId: patient.patient_id, status: 'Completed',
    page: 1, limit: 1, order: 'newest'
  }).rows[0];
  return res.redirect(completed
    ? `/records/new?patientId=${patient.patient_id}&appointmentId=${completed.appointment_id}`
    : `/records/new?patientId=${patient.patient_id}`);
};
