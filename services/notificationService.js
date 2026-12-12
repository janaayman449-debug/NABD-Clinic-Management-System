/**
 * NABD Notification Service
 *
 * DESIGN PATTERN — OBSERVER
 * This module subscribes to appointment events.  When an appointment is booked,
 * rescheduled, cancelled, completed or reminded, the service builds a message,
 * routes it through the mock gateway and stores a complete delivery record.
 *
 * The gateway is deliberately a MOCK: no real SMS or Email is sent.  Every
 * attempt is logged to the console and stored in the Notifications table so the
 * demonstration can prove what happened.  Replace MockGateway with a real
 * provider adapter later without changing the appointment module.
 */
const { appointmentEvents } = require('./eventBus');
const Notification = require('../models/Notification');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const ActivityLog = require('../models/ActivityLog');
const emailAdapter = require('./emailAdapter');
const { formatDateLong, formatTime } = require('../utils/helpers');
const { NOTIFICATION_MAX_RETRIES } = require('../config/constants');

class MockGateway {
  constructor(name = 'MOCK_SMS_EMAIL_GATEWAY') {
    this.name = name;
  }

  send({ channel, address, message }) {
    const label = channel === 'sms' ? 'SMS' : 'EMAIL';
    const forcedFailure = process.env.MOCK_NOTIFICATION_ALWAYS_FAIL === '1';
    const validAddress = channel === 'sms'
      ? /^\+?[\d\s()-]{8,20}$/.test(String(address || ''))
      : /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(String(address || ''));

    if (!address) {
      return { success: false, error: 'No recipient contact details are available.' };
    }
    if (!validAddress) {
      return { success: false, error: `Invalid ${label} recipient address.` };
    }
    if (forcedFailure) {
      return { success: false, error: `${label} gateway unavailable (simulated failure).` };
    }

    // This is intentionally a log, not a real delivery.
    console.log(`[NABD MOCK ${label}] to=${address} :: ${message}`);
    return { success: true, messageId: `MOCK-${channel.toUpperCase()}-${Date.now()}` };
  }
}

const gateway = new MockGateway();
let initialized = false;

function chooseChannel(patient) {
  if (patient.email) return { channel: 'email', address: patient.email };
  if (patient.contact_number) return { channel: 'sms', address: patient.contact_number };
  return { channel: 'email', address: null };
}

function buildMessage(eventType, appointment) {
  const patient = Patient.findById(appointment.patient_id);
  const doctor = Doctor.findById(appointment.doctor_id);
  const patientName = patient?.full_name || 'Patient';
  const doctorName = doctor?.full_name || 'your doctor';
  const when = `${formatDateLong(appointment.appointment_date)} at ${formatTime(appointment.appointment_time)}`;

  switch (eventType) {
    case 'booked':
      return `Hello ${patientName}, your appointment with Dr. ${doctorName} is confirmed for ${when}. Please arrive 10 minutes early. — NABD Clinic`;
    case 'rescheduled':
      return `Hello ${patientName}, your appointment with Dr. ${doctorName} has been rescheduled to ${when}. — NABD Clinic`;
    case 'cancelled':
      return `Hello ${patientName}, your appointment with Dr. ${doctorName} on ${when} has been cancelled. Please contact the clinic to book another time. — NABD Clinic`;
    case 'completed':
      return `Hello ${patientName}, thank you for visiting NABD Clinic. Your visit with Dr. ${doctorName} on ${when} is complete. — NABD Clinic`;
    case 'reminder':
      return `Reminder: Hello ${patientName}, your appointment with Dr. ${doctorName} is on ${when}. Please contact the clinic if you need to reschedule. — NABD Clinic`;
    default:
      return `Hello ${patientName}, there is an update to your NABD Clinic appointment.`;
  }
}

function createRecord({ appointment, eventType, channel, address, message, eventKey = null, deliveryProvider = 'mock' }) {
  const patient = Patient.findById(appointment.patient_id);
  return Notification.create({
    appointment_id: appointment.appointment_id,
    user_id: patient?.user_id || null,
    recipient_type: 'patient',
    recipient_id: appointment.patient_id,
    channel,
    recipient_address: address,
    message,
    status: 'pending',
    retry_count: 0,
    max_retries: NOTIFICATION_MAX_RETRIES,
    follow_up_required: 0,
    event_key: eventKey,
    message_type: eventType,
    reminder_for: eventType === 'reminder' ? appointment.appointment_date : null,
    delivery_provider: deliveryProvider
  });
}

/**
 * Attempt delivery up to max_retries times.  Each failed attempt is persisted so
 * the notifications page shows a genuine retry count.
 */
async function attemptDelivery(notificationId, { channel, address, message }) {
  let record = Notification.findById(notificationId);
  const maxRetries = record.max_retries || NOTIFICATION_MAX_RETRIES;

  if (!address) {
    Notification.updateAttempt(notificationId, {
      status: 'failed',
      retry_count: 0,
      follow_up_required: 1,
      error_message: 'No phone number or email address on the patient record.'
    });
    return Notification.findById(notificationId);
  }

  while (record.retry_count < maxRetries) {
    const attempt = record.retry_count + 1;
    Notification.updateAttempt(notificationId, {
      status: 'retrying',
      retry_count: attempt,
      next_retry: null,
      error_message: null
    });

    let result;
    if (record.delivery_provider === 'email-adapter') {
      const delivered = await emailAdapter.deliver({
        to: address,
        subject: `NABD Clinic — ${record.message_type || 'appointment update'}`,
        text: message,
        template: record.message_type || 'appointment-notification',
        sensitive: false
      });
      result = {
        success: delivered.status === 'sent',
        error: delivered.error || (delivered.status === 'not_configured'
          ? 'No email provider is configured. Email was not sent.'
          : 'The email provider rejected the message.')
      };
      if (delivered.status === 'not_configured') {
        // There is no point retrying a missing provider three times.
        Notification.updateAttempt(notificationId, {
          status: 'failed',
          retry_count: attempt,
          next_retry: null,
          follow_up_required: 1,
          delivery_provider: 'not-configured',
          error_message: result.error
        });
        return Notification.findById(notificationId);
      }
    } else {
      result = gateway.send({ channel, address, message });
    }

    if (result.success) {
      Notification.updateAttempt(notificationId, {
        status: 'sent',
        retry_count: attempt,
        sent_at: new Date().toISOString(),
        next_retry: null,
        follow_up_required: 0,
        error_message: null
      });
      return Notification.findById(notificationId);
    }

    const isFinal = attempt >= maxRetries;
    Notification.updateAttempt(notificationId, {
      status: isFinal ? 'failed' : 'retrying',
      retry_count: attempt,
      next_retry: isFinal ? null : new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      follow_up_required: isFinal ? 1 : 0,
      error_message: result.error || 'Mock gateway rejected the message.'
    });
    record = Notification.findById(notificationId);
  }

  return Notification.findById(notificationId);
}

function eventKeyFor(eventType, appointment) {
  switch (eventType) {
    case 'booked':
      return `booked:${appointment.appointment_id}`;
    case 'cancelled':
      return `cancelled:${appointment.appointment_id}`;
    case 'completed':
      return `completed:${appointment.appointment_id}`;
    case 'rescheduled':
      return `rescheduled:${appointment.appointment_id}:${appointment.appointment_date}:${appointment.appointment_time}`;
    case 'reminder':
      return `reminder:${appointment.appointment_id}:${appointment.appointment_date}`;
    default:
      return null;
  }
}

async function notifyAppointment(eventType, appointment, { eventKey = null, deliveryProvider = 'mock' } = {}) {
  try {
    const patient = Patient.findById(appointment.patient_id);
    const { channel, address } = chooseChannel(patient || {});
    const message = buildMessage(eventType, appointment);
    const record = createRecord({
      appointment,
      eventType,
      channel,
      address,
      message,
      eventKey: eventKey || eventKeyFor(eventType, appointment),
      deliveryProvider
    });
    return await attemptDelivery(record.notification_id, { channel, address, message });
  } catch (error) {
    console.error('Notification service error:', error);
    return null;
  }
}

async function sendManualReminder(appointmentId) {
  const Appointment = require('../models/Appointment');
  const appointment = Appointment.findById(appointmentId);
  if (!appointment) throw new Error('Appointment not found.');
  return notifyAppointment('reminder', appointment, {
    eventKey: `manual-reminder:${appointmentId}:${new Date().toISOString()}`
  });
}

async function retryNotification(notificationId) {
  const notification = Notification.findById(notificationId);
  if (!notification) throw new Error('Notification not found.');
  if (notification.status === 'sent') return notification;
  if (notification.retry_count >= notification.max_retries) {
    Notification.updateAttempt(notificationId, { follow_up_required: 1 });
    return Notification.findById(notificationId);
  }
  return attemptDelivery(notificationId, {
    channel: notification.channel,
    address: notification.recipient_address,
    message: notification.message
  });
}

/**
 * Registration confirmation. The email adapter reports exactly what happened;
 * a missing provider is stored as a failed/manual-follow-up notification rather
 * than being presented as a delivered email.
 */
async function sendRegistrationConfirmation({ user, patient }) {
  if (!user || !user.email) return null;
  const existing = Notification.findByEventKey(`registration:${user.user_id}`);
  if (existing) return existing;
  const result = await emailAdapter.sendRegistrationConfirmation({ user, patient });
  const sent = result.status === 'sent';
  const notification = Notification.create({
    user_id: user.user_id,
    recipient_type: 'patient',
    recipient_id: patient.patient_id,
    channel: 'email',
    recipient_address: user.email,
    message: [
      `Hello ${user.full_name},`,
      'Your NABD Clinic patient account has been created successfully.',
      'You can now sign in to book appointments, view your medical records and manage your bills.',
      '— NABD Clinic'
    ].join('\n'),
    status: sent ? 'sent' : 'failed',
    retry_count: 1,
    max_retries: NOTIFICATION_MAX_RETRIES,
    next_retry: null,
    sent_at: sent ? new Date().toISOString() : null,
    follow_up_required: sent ? 0 : 1,
    error_message: sent ? null : (result.error || 'Email provider is not configured.'),
    event_key: `registration:${user.user_id}`,
    message_type: 'registration',
    delivery_provider: result.provider || 'none'
  });
  ActivityLog.log({
    userId: user.user_id,
    action: 'PATIENT_REGISTRATION',
    entityType: 'Patient',
    entityId: patient.patient_id,
    description: `Patient account created via public registration (${sent ? 'confirmation email sent' : 'confirmation email not sent — provider not configured'}).`
  });
  return notification;
}

/**
 * When a requested slot is no longer available, record a clear notice for the
 * patient (self-service) or the staff member who attempted the booking.
 */
async function notifyUnavailable({ appointment = null, patient = null, staffUser = null, doctor = null, date = '', time = '', alternatives = [] }) {
  const when = date && time ? `${formatDateLong(date)} at ${formatTime(time)}` : 'the requested time';
  const doctorName = doctor?.full_name ? `Dr. ${doctor.full_name}` : 'the selected doctor';
  const alternativeText = alternatives.length
    ? ` Available alternatives: ${alternatives.slice(0, 4).map(item => item.label).join('; ')}.`
    : ' Please choose another time.';
  const message = `The requested appointment with ${doctorName} on ${when} is no longer available.${alternativeText}`;
  const recipient = patient
    ? { type: 'patient', id: patient.patient_id, userId: patient.user_id, address: patient.email || patient.contact_number || null, channel: patient.email ? 'email' : 'sms' }
    : staffUser
      ? { type: 'staff', id: staffUser.user_id, userId: staffUser.user_id, address: staffUser.email || null, channel: 'email' }
      : null;
  if (!recipient) return null;
  const eventKey = `unavailable:${doctor?.doctor_id || 0}:${date}:${time}:${recipient.type}:${recipient.id}:${Math.floor(Date.now() / 60000)}`;
  const record = Notification.create({
    appointment_id: appointment?.appointment_id || null,
    user_id: recipient.userId,
    recipient_type: recipient.type,
    recipient_id: recipient.id,
    channel: recipient.channel,
    recipient_address: recipient.address,
    message,
    status: 'pending',
    retry_count: 0,
    max_retries: NOTIFICATION_MAX_RETRIES,
    follow_up_required: 0,
    event_key: eventKey,
    message_type: 'unavailable',
    delivery_provider: 'mock'
  });
  return attemptDelivery(record.notification_id, {
    channel: recipient.channel,
    address: recipient.address,
    message
  });
}

/**
 * Automatic reminder sweep. The unique event_key on Notifications makes this
 * idempotent: restarting the process or running every 15 minutes cannot create
 * duplicate reminders for the same appointment/date.
 */
async function runReminderSweep({ horizonHours = 24 } = {}) {
  const Appointment = require('../models/Appointment');
  const candidates = Appointment.reminderCandidates({ horizonHours });
  const results = [];
  for (const appointment of candidates) {
    const eventKey = `reminder:${appointment.appointment_id}:${appointment.appointment_date}`;
    if (Notification.findByEventKey(eventKey)) continue;
    results.push(await notifyAppointment('reminder', appointment, { eventKey }));
  }
  return results;
}

/**
 * Register the observer.  Called once from app.js after the database is ready.
 */
function initialize() {
  if (initialized) return;
  initialized = true;
  appointmentEvents.on('appointment:booked', appointment => notifyAppointment('booked', appointment));
  appointmentEvents.on('appointment:rescheduled', appointment => notifyAppointment('rescheduled', appointment));
  appointmentEvents.on('appointment:cancelled', appointment => notifyAppointment('cancelled', appointment));
  appointmentEvents.on('appointment:completed', appointment => notifyAppointment('completed', appointment));
}

module.exports = {
  initialize,
  notifyAppointment,
  sendManualReminder,
  retryNotification,
  sendRegistrationConfirmation,
  notifyUnavailable,
  runReminderSweep,
  MockGateway
};
