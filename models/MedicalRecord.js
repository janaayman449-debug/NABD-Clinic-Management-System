const { getDatabase } = require('../config/db');

const BASE_SELECT = `
  SELECT r.*,
         p.full_name AS patient_name,
         p.contact_number AS patient_phone,
         p.date_of_birth AS patient_dob,
         p.gender AS patient_gender,
         d.full_name AS doctor_name,
         d.specialization AS doctor_specialization,
         a.appointment_date,
         a.appointment_time,
         (SELECT COUNT(*) FROM Prescriptions pr WHERE pr.record_id = r.record_id) AS prescription_count,
         (SELECT COUNT(*) FROM RecordChangeRequests cr WHERE cr.record_id = r.record_id AND cr.status = 'Pending') AS pending_changes
  FROM MedicalRecords r
  JOIN Patients p ON p.patient_id = r.patient_id
  LEFT JOIN Doctors d ON d.doctor_id = r.doctor_id
  LEFT JOIN Appointments a ON a.appointment_id = r.appointment_id
`;

class MedicalRecord {
  static db() {
    return getDatabase();
  }

  static findById(recordId) {
    return MedicalRecord.db().prepare(`${BASE_SELECT} WHERE r.record_id = ?`).get(recordId) || null;
  }

  static list({
    q = '', patientId = null, doctorId = null, archived = '0',
    page = 1, limit = 10, order = 'newest'
  } = {}) {
    const where = [];
    const params = {};
    if (q) {
      where.push(`(p.full_name LIKE @search OR r.diagnosis LIKE @search
        OR IFNULL(r.treatment_notes,'') LIKE @search OR CAST(r.record_id AS TEXT) = @exact)`);
      params.search = `%${q}%`;
      params.exact = String(q).trim();
    }
    if (patientId) {
      where.push('r.patient_id = @patientId');
      params.patientId = patientId;
    }
    if (doctorId) {
      where.push('r.doctor_id = @doctorId');
      params.doctorId = doctorId;
    }
    if (archived === '0') where.push('r.is_archived = 0');
    if (archived === '1') where.push('r.is_archived = 1');
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const orderMap = {
      newest: 'r.created_at DESC, r.record_id DESC',
      oldest: 'r.created_at ASC, r.record_id ASC',
      patient: 'p.full_name COLLATE NOCASE ASC, r.created_at DESC'
    };
    const total = MedicalRecord.db().prepare(
      `SELECT COUNT(*) AS c FROM MedicalRecords r
       JOIN Patients p ON p.patient_id = r.patient_id ${whereSql}`
    ).get(params).c;
    const rows = MedicalRecord.db().prepare(
      `${BASE_SELECT} ${whereSql}
       ORDER BY ${orderMap[order] || orderMap.newest}
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static findByAppointment(appointmentId) {
    return MedicalRecord.db().prepare(`${BASE_SELECT} WHERE r.appointment_id = ?`).get(appointmentId) || null;
  }

  static byPatient(patientId, { includeArchived = false, limit = 100 } = {}) {
    const archivedSql = includeArchived ? '' : 'AND r.is_archived = 0';
    return MedicalRecord.db().prepare(
      `${BASE_SELECT} WHERE r.patient_id = ? ${archivedSql}
       ORDER BY r.created_at DESC, r.record_id DESC LIMIT ?`
    ).all(patientId, limit);
  }

  static recent(limit = 6) {
    return MedicalRecord.db().prepare(
      `${BASE_SELECT} ORDER BY r.created_at DESC, r.record_id DESC LIMIT ?`
    ).all(limit);
  }

  static create(data) {
    const info = MedicalRecord.db().prepare(
      `INSERT INTO MedicalRecords
       (patient_id, doctor_id, appointment_id, diagnosis, treatment_notes, attachment_path, branch_id, is_archived)
       VALUES (@patient_id, @doctor_id, @appointment_id, @diagnosis, @treatment_notes, @attachment_path, @branch_id, 0)`
    ).run({
      patient_id: data.patient_id,
      doctor_id: data.doctor_id || null,
      appointment_id: data.appointment_id || null,
      diagnosis: data.diagnosis,
      treatment_notes: data.treatment_notes || null,
      attachment_path: data.attachment_path || null,
      branch_id: data.branch_id || 1
    });
    return MedicalRecord.findById(info.lastInsertRowid);
  }

  static update(recordId, { diagnosis, treatment_notes }) {
    MedicalRecord.db().prepare(
      `UPDATE MedicalRecords
       SET diagnosis = ?, treatment_notes = ?, updated_at = CURRENT_TIMESTAMP
       WHERE record_id = ?`
    ).run(diagnosis, treatment_notes || null, recordId);
    return MedicalRecord.findById(recordId);
  }

  static setAttachment(recordId, attachmentPath) {
    MedicalRecord.db().prepare(
      'UPDATE MedicalRecords SET attachment_path = ?, updated_at = CURRENT_TIMESTAMP WHERE record_id = ?'
    ).run(attachmentPath, recordId);
  }

  static archive(recordId) {
    MedicalRecord.db().prepare(
      'UPDATE MedicalRecords SET is_archived = 1, updated_at = CURRENT_TIMESTAMP WHERE record_id = ?'
    ).run(recordId);
  }

  static restore(recordId) {
    MedicalRecord.db().prepare(
      'UPDATE MedicalRecords SET is_archived = 0, updated_at = CURRENT_TIMESTAMP WHERE record_id = ?'
    ).run(recordId);
  }

  /** Old history is anything created more than `hours` ago (used by approval rule). */
  static isOlderThan(recordId, hours = 24) {
    const row = MedicalRecord.db().prepare(
      `SELECT ((julianday('now') - julianday(created_at)) * 24) AS age_hours
       FROM MedicalRecords WHERE record_id = ?`
    ).get(recordId);
    return Boolean(row && Number(row.age_hours) > hours);
  }

  static countForPatient(patientId) {
    return MedicalRecord.db().prepare(
      'SELECT COUNT(*) AS c FROM MedicalRecords WHERE patient_id = ? AND is_archived = 0'
    ).get(patientId).c;
  }

  static countByDoctorThisMonth(doctorId) {
    return MedicalRecord.db().prepare(
      `SELECT COUNT(*) AS c FROM MedicalRecords
       WHERE doctor_id = ? AND strftime('%Y-%m', created_at) = strftime('%Y-%m','now','localtime')`
    ).get(doctorId).c;
  }

  static countAll() {
    return MedicalRecord.db().prepare('SELECT COUNT(*) AS c FROM MedicalRecords WHERE is_archived = 0').get().c;
  }
}

module.exports = MedicalRecord;
