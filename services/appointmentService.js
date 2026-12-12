/**
 * Appointment domain service.
 *
 * Business rules (BR-2, BR-5, BR-6 / FR-03, FR-04, FR-05) live here rather than
 * in route handlers so the same rules apply to every role.
 */
const { getDatabase } = require('../config/db');
const Appointment = require('../models/Appointment');
const Doctor = require('../models/Doctor');
const DoctorSchedule = require('../models/DoctorSchedule');
const Patient = require('../models/Patient');
const { appointmentEvents } = require('./eventBus');
const { todayISO, timeToMinutes, minutesToTime, formatDateLong, formatTime, addDays, toISODate } = require('../utils/helpers');
const { SLOT_MINUTES } = require('../config/constants');

class AppointmentError extends Error {
  constructor(message, code = 'APPOINTMENT_ERROR', alternatives = []) {
    super(message);
    this.name = 'AppointmentError';
    this.code = code;
    this.alternatives = alternatives;
    this.statusCode = 422;
  }
}

function nowMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function isPastDate(dateISO) {
  return dateISO < todayISO();
}

function getAvailableSlots(doctorId, dateISO, excludeAppointmentId = null) {
  const allSlots = DoctorSchedule.slotsForDate(doctorId, dateISO);
  const booked = new Set(Appointment.bookedSlots(doctorId, dateISO));
  // Excluding an appointment during reschedule: remove its own slot from the
  // booked set so the current slot is shown as available.
  if (excludeAppointmentId) {
    const current = Appointment.findById(excludeAppointmentId);
    if (current && current.appointment_date === dateISO) {
      booked.delete(current.appointment_time);
    }
  }
  const isToday = dateISO === todayISO();
  const currentMinutes = nowMinutes();
  return allSlots.filter(slot => {
    if (booked.has(slot)) return false;
    if (isToday && timeToMinutes(slot) <= currentMinutes) return false;
    return true;
  });
}

function suggestAlternatives(doctorId, fromDateISO, excludeAppointmentId = null, limit = 6) {
  const suggestions = [];
  const start = fromDateISO < todayISO() ? todayISO() : fromDateISO;
  for (let offset = 0; offset < 21 && suggestions.length < limit; offset += 1) {
    const date = toISODate(addDays(new Date(`${start}T00:00:00`), offset));
    const slots = getAvailableSlots(doctorId, date, excludeAppointmentId);
    for (const slot of slots) {
      if (suggestions.length >= limit) break;
      suggestions.push({ date, time: slot, label: `${formatDateLong(date)} · ${formatTime(slot)}` });
    }
  }
  return suggestions;
}

function validateBooking({ patientId, doctorId, dateISO, time, excludeAppointmentId = null }) {
  if (!dateISO || !time) {
    throw new AppointmentError('Please choose an appointment date and time.', 'MISSING_SLOT');
  }
  if (isPastDate(dateISO)) {
    throw new AppointmentError('Appointments cannot be booked in the past.', 'PAST_DATE');
  }
  const patient = Patient.findById(patientId);
  if (!patient || !patient.is_active) {
    throw new AppointmentError('The selected patient was not found or is inactive.', 'PATIENT_NOT_FOUND');
  }
  const doctor = Doctor.findById(doctorId);
  if (!doctor || !doctor.is_active) {
    throw new AppointmentError('The selected doctor was not found or is inactive.', 'DOCTOR_NOT_FOUND');
  }
  if (!doctor.is_available) {
    throw new AppointmentError('This doctor is currently not accepting appointments.', 'DOCTOR_UNAVAILABLE');
  }
  const schedule = DoctorSchedule.workingHours(doctorId, dateISO);
  if (!schedule) {
    throw new AppointmentError('The doctor does not work on the selected day.', 'NOT_WORKING',
      suggestAlternatives(doctorId, dateISO, excludeAppointmentId));
  }
  const slots = DoctorSchedule.slotsForDate(doctorId, dateISO);
  if (!slots.includes(String(time).slice(0, 5))) {
    throw new AppointmentError('The selected time is outside the doctor’s working hours or is not a valid slot.',
      'INVALID_SLOT', getAvailableSlots(doctorId, dateISO, excludeAppointmentId).map(slot => ({
        date: dateISO, time: slot, label: `${formatDateLong(dateISO)} · ${formatTime(slot)}`
      })));
  }
  if (dateISO === todayISO() && timeToMinutes(time) <= nowMinutes()) {
    throw new AppointmentError('The selected time has already passed today.', 'PAST_TIME');
  }
  if (Appointment.activeSlotExists(doctorId, dateISO, time, excludeAppointmentId)) {
    throw new AppointmentError('This doctor is already booked at that date and time. Please choose another slot.',
      'DOUBLE_BOOKING', suggestAlternatives(doctorId, dateISO, excludeAppointmentId));
  }
  if (Appointment.patientSlotExists(patientId, dateISO, time, excludeAppointmentId)) {
    throw new AppointmentError('This patient already has another appointment at the same time.',
      'PATIENT_CONFLICT', suggestAlternatives(doctorId, dateISO, excludeAppointmentId));
  }
  return { patient, doctor, schedule };
}

function bookAppointment({ patientId, doctorId, dateISO, time, reason, createdBy }) {
  validateBooking({ patientId, doctorId, dateISO, time });
  const doctor = Doctor.findById(doctorId);
  const db = getDatabase();
  let appointment;
  try {
    const tx = db.transaction(() => {
      appointment = Appointment.create({
        patient_id: patientId,
        doctor_id: doctorId,
        appointment_date: dateISO,
        appointment_time: String(time).slice(0, 5),
        status: 'Scheduled',
        reason,
        created_by: createdBy,
        branch_id: doctor?.branch_id || 1
      });
      return appointment;
    });
    tx();
  } catch (error) {
    if (error.code && String(error.code).startsWith('SQLITE_CONSTRAINT')) {
      throw new AppointmentError('This slot was just taken. Please choose another available time.',
        'DOUBLE_BOOKING', suggestAlternatives(doctorId, dateISO));
    }
    throw error;
  }
  appointmentEvents.emit('appointment:booked', appointment);
  return appointment;
}

function rescheduleAppointment(appointmentId, { dateISO, time }) {
  const current = Appointment.findById(appointmentId);
  if (!current) throw new AppointmentError('Appointment not found.', 'NOT_FOUND');
  if (current.status === 'Completed' || current.status === 'Cancelled') {
    throw new AppointmentError('Completed or cancelled appointments cannot be rescheduled.', 'LOCKED_STATUS');
  }
  validateBooking({
    patientId: current.patient_id,
    doctorId: current.doctor_id,
    dateISO,
    time,
    excludeAppointmentId: appointmentId
  });
  const db = getDatabase();
  let updated;
  try {
    const tx = db.transaction(() => {
      updated = Appointment.updateSlot(appointmentId, {
        appointment_date: dateISO,
        appointment_time: String(time).slice(0, 5),
        status: 'Rescheduled'
      });
      return updated;
    });
    tx();
  } catch (error) {
    if (error.code && String(error.code).startsWith('SQLITE_CONSTRAINT')) {
      throw new AppointmentError('This slot was just taken. Please choose another available time.',
        'DOUBLE_BOOKING', suggestAlternatives(current.doctor_id, dateISO, appointmentId));
    }
    throw error;
  }
  appointmentEvents.emit('appointment:rescheduled', updated);
  return updated;
}

function cancelAppointment(appointmentId, reason = null) {
  const current = Appointment.findById(appointmentId);
  if (!current) throw new AppointmentError('Appointment not found.', 'NOT_FOUND');
  if (current.status === 'Completed') {
    throw new AppointmentError('A completed appointment cannot be cancelled.', 'LOCKED_STATUS');
  }
  if (current.status === 'Cancelled') {
    throw new AppointmentError('This appointment is already cancelled.', 'ALREADY_CANCELLED');
  }
  Appointment.updateStatus(appointmentId, 'Cancelled', reason || null);
  if (reason) Appointment.updateNotes(appointmentId, `${current.reason ? `${current.reason} | ` : ''}Cancellation: ${reason}`);
  const finalAppointment = Appointment.findById(appointmentId);
  appointmentEvents.emit('appointment:cancelled', finalAppointment);
  return finalAppointment;
}

function completeAppointment(appointmentId) {
  const current = Appointment.findById(appointmentId);
  if (!current) throw new AppointmentError('Appointment not found.', 'NOT_FOUND');
  if (current.status === 'Completed') {
    throw new AppointmentError('This appointment is already completed.', 'ALREADY_COMPLETED');
  }
  if (current.status === 'Cancelled') {
    throw new AppointmentError('A cancelled appointment cannot be completed.', 'LOCKED_STATUS');
  }
  const updated = Appointment.updateStatus(appointmentId, 'Completed');
  appointmentEvents.emit('appointment:completed', updated);
  return updated;
}

module.exports = {
  AppointmentError,
  getAvailableSlots,
  suggestAlternatives,
  validateBooking,
  bookAppointment,
  rescheduleAppointment,
  cancelAppointment,
  completeAppointment
};
