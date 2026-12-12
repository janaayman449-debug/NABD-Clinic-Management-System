const { getDatabase } = require('../config/db');
const { todayISO, addDays, toISODate } = require('../utils/helpers');

const BASE_SELECT = `
  SELECT a.*,
         p.full_name AS patient_name,
         p.contact_number AS patient_phone,
         p.email AS patient_email,
         p.date_of_birth AS patient_dob,
         p.gender AS patient_gender,
         d.full_name AS doctor_name,
         d.specialization AS doctor_specialization,
         d.consultation_fee,
         i.invoice_id,
         i.invoice_number,
         i.status AS invoice_status,
         i.payable_amount,
         (SELECT IFNULL(SUM(pay.amount),0) FROM Payments pay WHERE pay.invoice_id = i.invoice_id AND pay.status = 'Completed') AS paid_amount
  FROM Appointments a
  JOIN Patients p ON p.patient_id = a.patient_id
  JOIN Doctors d ON d.doctor_id = a.doctor_id
  LEFT JOIN Invoices i ON i.appointment_id = a.appointment_id
`;

class Appointment {
  static db() {
    return getDatabase();
  }

  static findById(appointmentId) {
    return Appointment.db().prepare(`${BASE_SELECT} WHERE a.appointment_id = ?`).get(appointmentId) || null;
  }

  static list({
    q = '', patientId = null, doctorId = null, status = '', date = '', from = '', to = '',
    branchId = null, page = 1, limit = 10, order = 'upcoming'
  } = {}) {
    const where = [];
    const params = {};
    if (q) {
      where.push(`(p.full_name LIKE @search OR d.full_name LIKE @search
        OR p.contact_number LIKE @search OR CAST(a.appointment_id AS TEXT) = @exact)`);
      params.search = `%${q}%`;
      params.exact = String(q).trim();
    }
    if (patientId) {
      where.push('a.patient_id = @patientId');
      params.patientId = patientId;
    }
    if (doctorId) {
      where.push('a.doctor_id = @doctorId');
      params.doctorId = doctorId;
    }
    if (status) {
      where.push('a.status = @status');
      params.status = status;
    }
    if (date) {
      where.push('a.appointment_date = @date');
      params.date = date;
    }
    if (from) {
      where.push('a.appointment_date >= @from');
      params.from = from;
    }
    if (to) {
      where.push('a.appointment_date <= @to');
      params.to = to;
    }
    if (branchId) {
      where.push('a.branch_id = @branchId');
      params.branchId = Number(branchId);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const orderMap = {
      upcoming: 'a.appointment_date ASC, a.appointment_time ASC',
      newest: 'a.appointment_date DESC, a.appointment_time DESC',
      oldest: 'a.appointment_date ASC, a.appointment_time ASC',
      patient: 'p.full_name COLLATE NOCASE ASC, a.appointment_date DESC'
    };
    const orderSql = orderMap[order] || orderMap.upcoming;
    const total = Appointment.db().prepare(
      `SELECT COUNT(*) AS c FROM Appointments a
       JOIN Patients p ON p.patient_id = a.patient_id
       JOIN Doctors d ON d.doctor_id = a.doctor_id
       ${whereSql}`
    ).get(params).c;
    const rows = Appointment.db().prepare(
      `${BASE_SELECT} ${whereSql} ORDER BY ${orderSql} LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static byDoctorOnDate(doctorId, dateISO) {
    return Appointment.db().prepare(
      `${BASE_SELECT}
       WHERE a.doctor_id = ? AND a.appointment_date = ?
       ORDER BY a.appointment_time ASC`
    ).all(doctorId, dateISO);
  }

  static upcomingByDoctor(doctorId, limit = 5) {
    return Appointment.db().prepare(
      `${BASE_SELECT}
       WHERE a.doctor_id = ? AND a.appointment_date >= ?
         AND a.status IN ('Scheduled','Rescheduled')
       ORDER BY a.appointment_date ASC, a.appointment_time ASC
       LIMIT ?`
    ).all(doctorId, todayISO(), limit);
  }

  static upcomingByPatient(patientId, limit = 5) {
    return Appointment.db().prepare(
      `${BASE_SELECT}
       WHERE a.patient_id = ? AND a.appointment_date >= ?
         AND a.status IN ('Scheduled','Rescheduled')
       ORDER BY a.appointment_date ASC, a.appointment_time ASC
       LIMIT ?`
    ).all(patientId, todayISO(), limit);
  }

  static byPatient(patientId, { page = 1, limit = 10, scope = 'all' } = {}) {
    const where = ['a.patient_id = @patientId'];
    const params = { patientId };
    if (scope === 'upcoming') {
      where.push("a.appointment_date >= @today AND a.status IN ('Scheduled','Rescheduled')");
      params.today = todayISO();
    } else if (scope === 'past') {
      where.push("(a.appointment_date < @today OR a.status IN ('Completed','Cancelled'))");
      params.today = todayISO();
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = Appointment.db().prepare(
      `SELECT COUNT(*) AS c FROM Appointments a ${whereSql}`
    ).get(params).c;
    const rows = Appointment.db().prepare(
      `${BASE_SELECT} ${whereSql}
       ORDER BY a.appointment_date DESC, a.appointment_time DESC
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static recent(limit = 6) {
    return Appointment.db().prepare(
      `${BASE_SELECT}
       ORDER BY a.created_at DESC, a.appointment_id DESC LIMIT ?`
    ).all(limit);
  }

  static create(data) {
    const info = Appointment.db().prepare(
      `INSERT INTO Appointments
       (patient_id, doctor_id, appointment_date, appointment_time, status, reason, created_by, branch_id, cancellation_reason)
       VALUES (@patient_id, @doctor_id, @appointment_date, @appointment_time, @status, @reason, @created_by, @branch_id, @cancellation_reason)`
    ).run({
      patient_id: data.patient_id,
      doctor_id: data.doctor_id,
      appointment_date: data.appointment_date,
      appointment_time: data.appointment_time,
      status: data.status || 'Scheduled',
      reason: data.reason || null,
      created_by: data.created_by || null,
      branch_id: data.branch_id || 1,
      cancellation_reason: data.cancellation_reason || null
    });
    return Appointment.findById(info.lastInsertRowid);
  }

  static updateSlot(appointmentId, { appointment_date, appointment_time, status = 'Rescheduled' }) {
    Appointment.db().prepare(
      `UPDATE Appointments
       SET appointment_date = ?, appointment_time = ?, status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE appointment_id = ?`
    ).run(appointment_date, appointment_time, status, appointmentId);
    return Appointment.findById(appointmentId);
  }

  static updateStatus(appointmentId, status, cancellationReason = null) {
    Appointment.db().prepare(
      `UPDATE Appointments SET status = ?, cancellation_reason = COALESCE(?, cancellation_reason),
       updated_at = CURRENT_TIMESTAMP WHERE appointment_id = ?`
    ).run(status, cancellationReason || null, appointmentId);
    return Appointment.findById(appointmentId);
  }

  /** Appointments due within the reminder horizon (Scheduled/Rescheduled only). */
  static reminderCandidates({ horizonHours = 24, now = new Date() } = {}) {
    const horizon = new Date(now.getTime() + horizonHours * 60 * 60 * 1000);
    return Appointment.db().prepare(
      `SELECT a.*, p.full_name AS patient_name, p.email AS patient_email,
              p.contact_number AS patient_phone, d.full_name AS doctor_name
       FROM Appointments a
       JOIN Patients p ON p.patient_id = a.patient_id
       JOIN Doctors d ON d.doctor_id = a.doctor_id
       WHERE a.status IN ('Scheduled','Rescheduled')
         AND a.appointment_date >= date('now','localtime')
       ORDER BY a.appointment_date ASC, a.appointment_time ASC`
    ).all().filter(row => {
      const at = new Date(`${row.appointment_date}T${row.appointment_time}:00`);
      return !Number.isNaN(at.getTime()) && at >= now && at <= horizon;
    });
  }

  static updateNotes(appointmentId, reason) {
    Appointment.db().prepare(
      'UPDATE Appointments SET reason = ?, updated_at = CURRENT_TIMESTAMP WHERE appointment_id = ?'
    ).run(reason || null, appointmentId);
  }

  static activeSlotExists(doctorId, dateISO, time, excludeAppointmentId = null) {
    let sql = `SELECT appointment_id FROM Appointments
               WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ?
                 AND status <> 'Cancelled'`;
    const params = [doctorId, dateISO, time];
    if (excludeAppointmentId) {
      sql += ' AND appointment_id <> ?';
      params.push(excludeAppointmentId);
    }
    return Boolean(Appointment.db().prepare(sql).get(...params));
  }

  static patientSlotExists(patientId, dateISO, time, excludeAppointmentId = null) {
    let sql = `SELECT appointment_id FROM Appointments
               WHERE patient_id = ? AND appointment_date = ? AND appointment_time = ?
                 AND status <> 'Cancelled'`;
    const params = [patientId, dateISO, time];
    if (excludeAppointmentId) {
      sql += ' AND appointment_id <> ?';
      params.push(excludeAppointmentId);
    }
    return Boolean(Appointment.db().prepare(sql).get(...params));
  }

  static bookedSlots(doctorId, dateISO) {
    return Appointment.db().prepare(
      `SELECT appointment_time FROM Appointments
       WHERE doctor_id = ? AND appointment_date = ? AND status <> 'Cancelled'`
    ).all(doctorId, dateISO).map(row => row.appointment_time);
  }

  static countByStatus(status, doctorId = null) {
    if (doctorId) {
      return Appointment.db().prepare(
        'SELECT COUNT(*) AS c FROM Appointments WHERE status = ? AND doctor_id = ?'
      ).get(status, doctorId).c;
    }
    return Appointment.db().prepare('SELECT COUNT(*) AS c FROM Appointments WHERE status = ?').get(status).c;
  }

  static countToday(doctorId = null) {
    if (doctorId) {
      return Appointment.db().prepare(
        "SELECT COUNT(*) AS c FROM Appointments WHERE doctor_id = ? AND appointment_date = date('now','localtime') AND status <> 'Cancelled'"
      ).get(doctorId).c;
    }
    return Appointment.db().prepare(
      "SELECT COUNT(*) AS c FROM Appointments WHERE appointment_date = date('now','localtime') AND status <> 'Cancelled'"
    ).get().c;
  }

  static countAll(doctorId = null) {
    if (doctorId) {
      return Appointment.db().prepare('SELECT COUNT(*) AS c FROM Appointments WHERE doctor_id = ?').get(doctorId).c;
    }
    return Appointment.db().prepare('SELECT COUNT(*) AS c FROM Appointments').get().c;
  }

  static countCompletedThisMonth(doctorId = null) {
    if (doctorId) {
      return Appointment.db().prepare(
        `SELECT COUNT(*) AS c FROM Appointments
         WHERE doctor_id = ? AND status = 'Completed'
           AND strftime('%Y-%m', appointment_date) = strftime('%Y-%m','now','localtime')`
      ).get(doctorId).c;
    }
    return Appointment.db().prepare(
      `SELECT COUNT(*) AS c FROM Appointments
       WHERE status = 'Completed'
         AND strftime('%Y-%m', appointment_date) = strftime('%Y-%m','now','localtime')`
    ).get().c;
  }

  static uniquePatientsSeen(doctorId) {
    return Appointment.db().prepare(
      "SELECT COUNT(DISTINCT patient_id) AS c FROM Appointments WHERE doctor_id = ? AND status = 'Completed'"
    ).get(doctorId).c;
  }

  static completedWithoutInvoice({ doctorId = null } = {}) {
    const params = {};
    let doctorSql = '';
    if (doctorId) {
      doctorSql = 'AND a.doctor_id = @doctorId';
      params.doctorId = doctorId;
    }
    return Appointment.db().prepare(
      `${BASE_SELECT}
       WHERE a.status = 'Completed' AND i.invoice_id IS NULL ${doctorSql}
       ORDER BY a.appointment_date DESC, a.appointment_time DESC`
    ).all(params);
  }

  static completedWithInvoice() {
    return Appointment.db().prepare(
      `${BASE_SELECT}
       WHERE a.status = 'Completed' AND i.invoice_id IS NOT NULL
       ORDER BY a.appointment_date DESC, a.appointment_time DESC`
    ).all();
  }

  static last7Days(doctorId = null) {
    const start = toISODate(addDays(new Date(), -6));
    const params = { start };
    const doctorSql = doctorId ? 'AND doctor_id = @doctorId' : '';
    if (doctorId) params.doctorId = doctorId;
    const rows = Appointment.db().prepare(
      `SELECT appointment_date AS date, COUNT(*) AS total,
              SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed,
              SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled
       FROM Appointments
       WHERE appointment_date >= @start ${doctorSql}
       GROUP BY appointment_date ORDER BY appointment_date`
    ).all(params);
    const map = new Map(rows.map(r => [r.date, r]));
    return Array.from({ length: 7 }, (_, i) => {
      const iso = toISODate(addDays(new Date(), -6 + i));
      const row = map.get(iso) || { total: 0, completed: 0, cancelled: 0 };
      return { date: iso, total: row.total, completed: row.completed, cancelled: row.cancelled };
    });
  }

  static todayByStatus(doctorId = null) {
    const params = {};
    const doctorSql = doctorId ? 'AND doctor_id = @doctorId' : '';
    if (doctorId) params.doctorId = doctorId;
    const rows = Appointment.db().prepare(
      `SELECT status, COUNT(*) AS total FROM Appointments
       WHERE appointment_date = date('now','localtime') ${doctorSql}
       GROUP BY status`
    ).all(params);
    return rows;
  }

  static monthlyCounts(months = 6) {
    const rows = Appointment.db().prepare(
      `SELECT strftime('%Y-%m', appointment_date) AS month, COUNT(*) AS total
       FROM Appointments
       WHERE appointment_date >= date('now','localtime','start of month','-5 months')
       GROUP BY month ORDER BY month`
    ).all();
    return rows;
  }

  static recentForPatient(patientId, limit = 3) {
    return Appointment.db().prepare(
      `${BASE_SELECT} WHERE a.patient_id = ?
       ORDER BY a.appointment_date DESC, a.appointment_time DESC LIMIT ?`
    ).all(patientId, limit);
  }
}

module.exports = Appointment;
