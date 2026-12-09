/**
 * Notification module — mock SMS/Email delivery log, retries and follow-up flags.
 * Requirements: FR-10.1–10.4, FR-20.1, NFR-06.
 */
const Notification = require('../models/Notification');
const Appointment = require('../models/Appointment');
const notificationService = require('../services/notificationService');
const ActivityLog = require('../models/ActivityLog');
const { text } = require('../utils/validators');
const { pagination } = require('../utils/helpers');

const STATUSES = ['pending', 'retrying', 'sent', 'failed'];
const CHANNELS = ['email', 'sms'];

function canAccess(req, notification) {
  if (!notification) return false;
  if (['admin', 'receptionist'].includes(req.user.role)) return true;
  if (req.user.role === 'doctor' && req.doctor && notification.appointment_id) {
    const appointment = Appointment.findById(notification.appointment_id);
    return Boolean(appointment && appointment.doctor_id === req.doctor.doctor_id);
  }
  if (req.user.role === 'patient' && req.patient) {
    return notification.recipient_type === 'patient' && notification.recipient_id === req.patient.patient_id;
  }
  return false;
}

exports.index = (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const filters = {
    status: STATUSES.includes(req.query.status) ? req.query.status : '',
    channel: CHANNELS.includes(req.query.channel) ? req.query.channel : '',
    followUp: req.query.followUp === '1' ? '1' : '',
    q: text(req.query.q)
  };
  const pager = pagination(0, page, 10);
  const { rows, total } = Notification.list({
    ...filters,
    doctorId: req.user.role === 'doctor' && req.doctor ? req.doctor.doctor_id : null,
    page: pager.page,
    limit: pager.limit
  });
  return res.render('notifications/index', {
    pageTitle: 'Notifications',
    activeNav: 'notifications',
    notifications: rows,
    filters,
    statuses: STATUSES,
    channels: CHANNELS,
    pager: pagination(total, pager.page, pager.limit),
    query: req.query,
    summary: {
      total: Notification.countAll(),
      today: Notification.countToday(),
      sent: Notification.countByStatus('sent'),
      failed: Notification.countByStatus('failed'),
      pending: Notification.countByStatus('pending') + Notification.countByStatus('retrying'),
      followUp: Notification.countFollowUp()
    }
  });
};

exports.show = (req, res) => {
  const notification = Notification.findById(req.params.id);
  if (!notification) {
    req.flash('error', 'Notification not found.');
    return res.redirect('/notifications');
  }
  if (!canAccess(req, notification)) {
    return res.status(403).render('errors/403', {
      pageTitle: 'Notification access restricted',
      activeNav: 'notifications',
      message: 'You do not have access to this notification.'
    });
  }
  return res.render('notifications/show', {
    pageTitle: `Notification #${notification.notification_id}`,
    activeNav: 'notifications',
    notification,
    appointment: notification.appointment_id ? Appointment.findById(notification.appointment_id) : null
  });
};

// FR-10.3 — retry delivery up to the configured maximum of 3 attempts.
exports.retry = (req, res) => {
  const notification = Notification.findById(req.params.id);
  if (!notification) {
    req.flash('error', 'Notification not found.');
    return res.redirect('/notifications');
  }
  if (!canAccess(req, notification)) {
    req.flash('error', 'You do not have access to this notification.');
    return res.redirect('/notifications');
  }
  try {
    const updated = notificationService.retryNotification(notification.notification_id);
    if (updated.status === 'sent') req.flash('success', 'Notification delivered through the mock gateway.');
    else if (updated.status === 'failed') req.flash('error', 'Delivery failed again. The notification remains flagged for staff follow-up.');
    else req.flash('info', 'A new delivery attempt was queued.');
    ActivityLog.log({
      userId: req.user.user_id, action: 'NOTIFICATION_RETRIED', entityType: 'Notification',
      entityId: notification.notification_id,
      description: `Retried notification #${notification.notification_id}`, ip: req.ip
    });
  } catch (error) {
    req.flash('error', error.message);
  }
  return res.redirect(req.get('referer') || `/notifications/${notification.notification_id}`);
};

// Manual follow-up resolution after staff contact the patient.
exports.resolve = (req, res) => {
  const notification = Notification.findById(req.params.id);
  if (!notification) {
    req.flash('error', 'Notification not found.');
    return res.redirect('/notifications');
  }
  if (!canAccess(req, notification)) {
    req.flash('error', 'You do not have access to this notification.');
    return res.redirect('/notifications');
  }
  Notification.updateAttempt(notification.notification_id, { follow_up_required: 0 });
  ActivityLog.log({
    userId: req.user.user_id, action: 'NOTIFICATION_FOLLOWUP_RESOLVED', entityType: 'Notification',
    entityId: notification.notification_id,
    description: `Marked follow-up as resolved for notification #${notification.notification_id}`, ip: req.ip
  });
  req.flash('success', 'Follow-up marked as resolved.');
  return res.redirect(req.get('referer') || '/notifications');
};

exports.apiRecent = (req, res) => {
  const rows = Notification.recent(5);
  res.json(rows.map(row => ({
    id: row.notification_id,
    status: row.status,
    channel: row.channel,
    recipient: row.recipient_name,
    message: row.message,
    createdAt: row.created_at
  })));
};
