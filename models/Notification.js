const { getDatabase } = require('../config/db');

const BASE_SELECT = `
  SELECT n.*,
         COALESCE(pp.full_name, dd.full_name, uu.full_name) AS recipient_name,
         a.appointment_date,
         a.appointment_time,
         pat.full_name AS appointment_patient_name,
         doc.full_name AS appointment_doctor_name
  FROM Notifications n
  LEFT JOIN Patients pp ON n.recipient_type = 'patient' AND pp.patient_id = n.recipient_id
  LEFT JOIN Doctors dd ON n.recipient_type = 'doctor' AND dd.doctor_id = n.recipient_id
  LEFT JOIN Users uu ON n.recipient_type = 'staff' AND uu.user_id = n.recipient_id
  LEFT JOIN Appointments a ON a.appointment_id = n.appointment_id
  LEFT JOIN Patients pat ON pat.patient_id = a.patient_id
  LEFT JOIN Doctors doc ON doc.doctor_id = a.doctor_id
`;

class Notification {
  static db() {
    return getDatabase();
  }

  static create(data) {
    if (data.event_key) {
      const existing = Notification.findByEventKey(data.event_key);
      if (existing) return existing;
    }
    const info = Notification.db().prepare(
      `INSERT INTO Notifications
       (appointment_id, user_id, recipient_type, recipient_id, channel, recipient_address,
        message, status, retry_count, max_retries, next_retry, sent_at, follow_up_required,
        error_message, event_key, message_type, reminder_for, delivery_provider)
       VALUES (@appointment_id, @user_id, @recipient_type, @recipient_id, @channel, @recipient_address,
               @message, @status, @retry_count, @max_retries, @next_retry, @sent_at, @follow_up_required,
               @error_message, @event_key, @message_type, @reminder_for, @delivery_provider)`
    ).run({
      appointment_id: data.appointment_id || null,
      user_id: data.user_id || null,
      recipient_type: data.recipient_type,
      recipient_id: data.recipient_id,
      channel: data.channel || 'email',
      recipient_address: data.recipient_address || null,
      message: data.message,
      status: data.status || 'pending',
      retry_count: data.retry_count || 0,
      max_retries: data.max_retries == null ? 3 : data.max_retries,
      next_retry: data.next_retry || null,
      sent_at: data.sent_at || null,
      follow_up_required: data.follow_up_required ? 1 : 0,
      error_message: data.error_message || null,
      event_key: data.event_key || null,
      message_type: data.message_type || null,
      reminder_for: data.reminder_for || null,
      delivery_provider: data.delivery_provider || null
    });
    return Notification.findById(info.lastInsertRowid);
  }

  static findByEventKey(eventKey) {
    if (!eventKey) return null;
    return Notification.db().prepare(`${BASE_SELECT} WHERE n.event_key = ?`).get(eventKey) || null;
  }

  static findById(notificationId) {
    return Notification.db().prepare(`${BASE_SELECT} WHERE n.notification_id = ?`).get(notificationId) || null;
  }

  static updateAttempt(notificationId, data) {
    const allowed = ['status', 'retry_count', 'next_retry', 'sent_at', 'follow_up_required', 'error_message', 'delivery_provider'];
    const entries = Object.entries(data).filter(([key]) => allowed.includes(key));
    if (!entries.length) return Notification.findById(notificationId);
    const assignments = entries.map(([key]) => `${key} = @${key}`).join(', ');
    Notification.db().prepare(
      `UPDATE Notifications SET ${assignments} WHERE notification_id = @notification_id`
    ).run({ ...Object.fromEntries(entries), notification_id: notificationId });
    return Notification.findById(notificationId);
  }

  static list({
    status = '', channel = '', followUp = '', patientId = null, doctorId = null, q = '',
    page = 1, limit = 10
  } = {}) {
    const where = [];
    const params = {};
    if (status) {
      where.push('n.status = @status');
      params.status = status;
    }
    if (channel) {
      where.push('n.channel = @channel');
      params.channel = channel;
    }
    if (followUp === '1') where.push('n.follow_up_required = 1');
    if (patientId) {
      where.push("n.recipient_type = 'patient' AND n.recipient_id = @patientId");
      params.patientId = patientId;
    }
    if (doctorId) {
      where.push('a.doctor_id = @doctorId');
      params.doctorId = doctorId;
    }
    if (q) {
      where.push('(n.message LIKE @search OR IFNULL(n.recipient_address,\'\') LIKE @search)');
      params.search = `%${q}%`;
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Notification.db().prepare(
      `SELECT COUNT(*) AS c FROM Notifications n
       LEFT JOIN Appointments a ON a.appointment_id = n.appointment_id
       ${whereSql}`
    ).get(params).c;
    const rows = Notification.db().prepare(
      `${BASE_SELECT} ${whereSql} ORDER BY n.created_at DESC, n.notification_id DESC
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static recent(limit = 6) {
    return Notification.db().prepare(
      `${BASE_SELECT} ORDER BY n.created_at DESC, n.notification_id DESC LIMIT ?`
    ).all(limit);
  }

  static byAppointment(appointmentId) {
    return Notification.db().prepare(
      `${BASE_SELECT} WHERE n.appointment_id = ? ORDER BY n.created_at DESC`
    ).all(appointmentId);
  }

  static countByStatus(status) {
    return Notification.db().prepare('SELECT COUNT(*) AS c FROM Notifications WHERE status = ?').get(status).c;
  }

  static countFollowUp() {
    return Notification.db().prepare(
      'SELECT COUNT(*) AS c FROM Notifications WHERE follow_up_required = 1'
    ).get().c;
  }

  static countAll() {
    return Notification.db().prepare('SELECT COUNT(*) AS c FROM Notifications').get().c;
  }

  static countToday() {
    return Notification.db().prepare(
      "SELECT COUNT(*) AS c FROM Notifications WHERE date(created_at) = date('now','localtime')"
    ).get().c;
  }
}

module.exports = Notification;
