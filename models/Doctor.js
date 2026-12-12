const { getDatabase } = require('../config/db');

class Doctor {
  static db() {
    return getDatabase();
  }

  static findById(doctorId) {
    return Doctor.db().prepare(
      `SELECT d.*, u.email AS account_email, u.is_active AS account_active
       FROM Doctors d
       LEFT JOIN Users u ON u.user_id = d.user_id
       WHERE d.doctor_id = ?`
    ).get(doctorId) || null;
  }

  static findByUserId(userId) {
    return Doctor.db().prepare('SELECT * FROM Doctors WHERE user_id = ?').get(userId) || null;
  }

  static create(data) {
    const info = Doctor.db().prepare(
      `INSERT INTO Doctors
       (user_id, full_name, specialization, qualification, phone, email,
        consultation_fee, is_available, is_active, branch_id)
       VALUES (@user_id, @full_name, @specialization, @qualification, @phone, @email,
               @consultation_fee, @is_available, @is_active, @branch_id)`
    ).run({
      user_id: data.user_id || null,
      full_name: data.full_name,
      specialization: data.specialization,
      qualification: data.qualification || null,
      phone: data.phone || null,
      email: data.email || null,
      consultation_fee: Number(data.consultation_fee || 0),
      is_available: data.is_available === 0 ? 0 : 1,
      is_active: data.is_active === 0 ? 0 : 1,
      branch_id: data.branch_id || 1
    });
    return Doctor.findById(info.lastInsertRowid);
  }

  static update(doctorId, data) {
    const allowed = ['full_name', 'specialization', 'qualification', 'phone', 'email', 'consultation_fee', 'is_available', 'is_active', 'branch_id'];
    const entries = Object.entries(data).filter(([key, value]) => allowed.includes(key) && value !== undefined);
    if (!entries.length) return Doctor.findById(doctorId);
    const assignments = entries.map(([key]) => `${key} = @${key}`).join(', ');
    Doctor.db().prepare(
      `UPDATE Doctors SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE doctor_id = @doctor_id`
    ).run({ ...Object.fromEntries(entries), doctor_id: doctorId });
    return Doctor.findById(doctorId);
  }

  static setAvailability(doctorId, available) {
    Doctor.db().prepare(
      'UPDATE Doctors SET is_available = ?, updated_at = CURRENT_TIMESTAMP WHERE doctor_id = ?'
    ).run(available ? 1 : 0, doctorId);
  }

  static listActive({ q = '', branchId = null } = {}) {
    const params = {};
    let where = 'WHERE d.is_active = 1';
    if (q) {
      where += ' AND (d.full_name LIKE @search OR d.specialization LIKE @search)';
      params.search = `%${q}%`;
    }
    if (branchId) {
      where += ' AND d.branch_id = @branchId';
      params.branchId = Number(branchId);
    }
    return Doctor.db().prepare(
      `SELECT d.*, u.is_active AS account_active
       FROM Doctors d
       LEFT JOIN Users u ON u.user_id = d.user_id
       ${where}
       ORDER BY d.full_name COLLATE NOCASE`
    ).all(params);
  }

  static listWithStats({ q = '', page = 1, limit = 12, branchId = null } = {}) {
    const params = {};
    let where = 'WHERE d.is_active = 1';
    if (q) {
      where += ' AND (d.full_name LIKE @search OR d.specialization LIKE @search)';
      params.search = `%${q}%`;
    }
    if (branchId) {
      where += ' AND d.branch_id = @branchId';
      params.branchId = Number(branchId);
    }
    const total = Doctor.db().prepare(`SELECT COUNT(*) AS c FROM Doctors d ${where}`).get(params).c;
    const rows = Doctor.db().prepare(
      `SELECT d.*,
              (SELECT COUNT(*) FROM Appointments a WHERE a.doctor_id = d.doctor_id AND a.appointment_date = date('now','localtime') AND a.status <> 'Cancelled') AS today_count,
              (SELECT COUNT(*) FROM DoctorSchedules s WHERE s.doctor_id = d.doctor_id AND s.is_available = 1) AS working_days
       FROM Doctors d
       ${where}
       ORDER BY d.full_name COLLATE NOCASE
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static countActive() {
    return Doctor.db().prepare('SELECT COUNT(*) AS c FROM Doctors WHERE is_active = 1').get().c;
  }

  /** Patients who have at least one appointment with this doctor. */
  static patientsOf(doctorId, { q = '', page = 1, limit = 10 } = {}) {
    const params = { doctorId };
    let searchSql = '';
    if (q) {
      searchSql = 'AND (p.full_name LIKE @search OR p.contact_number LIKE @search OR CAST(p.patient_id AS TEXT) = @exact)';
      params.search = `%${q}%`;
      params.exact = String(q).trim();
    }
    const total = Doctor.db().prepare(
      `SELECT COUNT(DISTINCT p.patient_id) AS c
       FROM Patients p
       JOIN Appointments a ON a.patient_id = p.patient_id
       WHERE a.doctor_id = @doctorId ${searchSql}`
    ).get(params).c;
    const rows = Doctor.db().prepare(
      `SELECT p.*,
              COUNT(a.appointment_id) AS visit_count,
              MAX(a.appointment_date) AS last_visit,
              MIN(CASE WHEN a.appointment_date >= date('now','localtime')
                        AND a.status IN ('Scheduled','Rescheduled') THEN a.appointment_date END) AS next_visit
       FROM Patients p
       JOIN Appointments a ON a.patient_id = p.patient_id
       WHERE a.doctor_id = @doctorId ${searchSql}
       GROUP BY p.patient_id
       ORDER BY last_visit DESC, p.full_name COLLATE NOCASE
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  /** A doctor may read the history of a patient they have seen or will see. */
  static hasPatient(doctorId, patientId) {
    const row = Doctor.db().prepare(
      'SELECT appointment_id FROM Appointments WHERE doctor_id = ? AND patient_id = ? LIMIT 1'
    ).get(doctorId, patientId);
    return Boolean(row);
  }

  static availableForDate(dateISO, branchId = null) {
    const { dayName } = require('../utils/helpers');
    const branchSql = branchId ? 'AND d.branch_id = ?' : '';
    const params = branchId ? [dayName(dateISO), Number(branchId)] : [dayName(dateISO)];
    return Doctor.db().prepare(
      `SELECT d.*, s.start_time, s.end_time
       FROM Doctors d
       JOIN DoctorSchedules s ON s.doctor_id = d.doctor_id
       WHERE d.is_active = 1 AND d.is_available = 1
         AND s.day_of_week = ? AND s.is_available = 1 ${branchSql}
       ORDER BY d.full_name COLLATE NOCASE`
    ).all(...params);
  }
}

module.exports = Doctor;
