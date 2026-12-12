const { getDatabase } = require('../config/db');

class Patient {
  static db() {
    return getDatabase();
  }

  static findById(patientId) {
    return Patient.db().prepare(
      `SELECT p.*, u.email AS account_email, u.is_active AS account_active
       FROM Patients p
       LEFT JOIN Users u ON u.user_id = p.user_id
       WHERE p.patient_id = ?`
    ).get(patientId) || null;
  }

  static findByUserId(userId) {
    return Patient.db().prepare('SELECT * FROM Patients WHERE user_id = ?').get(userId) || null;
  }

  static findByContact(contactNumber) {
    return Patient.db().prepare('SELECT * FROM Patients WHERE contact_number = ?').get(contactNumber) || null;
  }

  /** Duplicate detection for FR-02.3 — phone, national ID, name+DOB, email. */
  static findDuplicate({ fullName, dateOfBirth, contactNumber, email, nationalId }) {
    const clauses = [];
    const params = {};
    if (contactNumber) {
      clauses.push('contact_number = @contactNumber');
      params.contactNumber = contactNumber;
    }
    if (nationalId) {
      clauses.push('national_id = @nationalId');
      params.nationalId = nationalId;
    }
    if (fullName && dateOfBirth) {
      clauses.push('(full_name = @fullName COLLATE NOCASE AND date_of_birth = @dateOfBirth)');
      params.fullName = fullName;
      params.dateOfBirth = dateOfBirth;
    }
    if (email) {
      clauses.push('(email = @email COLLATE NOCASE)');
      params.email = email;
    }
    if (!clauses.length) return null;
    return Patient.db().prepare(
      `SELECT * FROM Patients WHERE ${clauses.join(' OR ')} ORDER BY patient_id LIMIT 1`
    ).get(params) || null;
  }

  static create(data) {
    const info = Patient.db().prepare(
      `INSERT INTO Patients
       (user_id, full_name, date_of_birth, gender, contact_number, email, address,
        emergency_contact_name, emergency_contact_phone, national_id, registration_source, is_active)
       VALUES (@user_id, @full_name, @date_of_birth, @gender, @contact_number, @email, @address,
               @emergency_contact_name, @emergency_contact_phone, @national_id, @registration_source, @is_active)`
    ).run({
      user_id: data.user_id || null,
      full_name: data.full_name,
      date_of_birth: data.date_of_birth,
      gender: data.gender,
      contact_number: data.contact_number,
      email: data.email || null,
      address: data.address || null,
      emergency_contact_name: data.emergency_contact_name || null,
      emergency_contact_phone: data.emergency_contact_phone || null,
      national_id: data.national_id || null,
      registration_source: data.registration_source || 'staff',
      is_active: data.is_active === 0 ? 0 : 1
    });
    return Patient.findById(info.lastInsertRowid);
  }

  static update(patientId, data) {
    const allowed = [
      'full_name', 'date_of_birth', 'gender', 'contact_number', 'email', 'address',
      'emergency_contact_name', 'emergency_contact_phone', 'national_id', 'is_active'
    ];
    const entries = Object.entries(data).filter(([key, value]) => allowed.includes(key) && value !== undefined);
    if (!entries.length) return Patient.findById(patientId);
    const assignments = entries.map(([key]) => `${key} = @${key}`).join(', ');
    Patient.db().prepare(
      `UPDATE Patients SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE patient_id = @patient_id`
    ).run({ ...Object.fromEntries(entries), patient_id: patientId });
    return Patient.findById(patientId);
  }

  static linkUser(patientId, userId) {
    Patient.db().prepare(
      'UPDATE Patients SET user_id = ?, updated_at = CURRENT_TIMESTAMP WHERE patient_id = ?'
    ).run(userId, patientId);
  }

  static search({ q = '', page = 1, limit = 10, activeOnly = true } = {}) {
    const where = [];
    const params = {};
    if (activeOnly) where.push('p.is_active = 1');
    if (q) {
      const numericId = /^\d+$/.test(String(q).trim());
      if (numericId) {
        where.push('(p.patient_id = @id OR p.full_name LIKE @search OR p.contact_number LIKE @search OR IFNULL(p.email,\'\') LIKE @search OR IFNULL(p.national_id,\'\') LIKE @search)');
        params.id = Number(q);
      } else {
        where.push('(p.full_name LIKE @search OR p.contact_number LIKE @search OR IFNULL(p.email,\'\') LIKE @search OR IFNULL(p.national_id,\'\') LIKE @search)');
      }
      params.search = `%${q}%`;
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Patient.db().prepare(`SELECT COUNT(*) AS c FROM Patients p ${whereSql}`).get(params).c;
    const rows = Patient.db().prepare(
      `SELECT p.*,
              (SELECT COUNT(*) FROM Appointments a WHERE a.patient_id = p.patient_id) AS appointment_count,
              (SELECT COUNT(*) FROM MedicalRecords r WHERE r.patient_id = p.patient_id AND r.is_archived = 0) AS record_count
       FROM Patients p
       ${whereSql}
       ORDER BY p.full_name COLLATE NOCASE
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static withRecordSummary({ q = '', page = 1, limit = 10 } = {}) {
    const where = ['p.is_active = 1'];
    const params = {};
    if (q) {
      where.push('(p.full_name LIKE @search OR p.contact_number LIKE @search OR IFNULL(p.national_id,\'\') LIKE @search OR CAST(p.patient_id AS TEXT) = @exact)');
      params.search = `%${q}%`;
      params.exact = String(q).trim();
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = Patient.db().prepare(`SELECT COUNT(*) AS c FROM Patients p ${whereSql}`).get(params).c;
    const rows = Patient.db().prepare(
      `SELECT p.*,
              COUNT(r.record_id) AS record_count,
              MAX(r.created_at) AS last_record_at,
              (SELECT COUNT(*) FROM Appointments a WHERE a.patient_id = p.patient_id AND a.appointment_date >= date('now')) AS upcoming_count
       FROM Patients p
       LEFT JOIN MedicalRecords r ON r.patient_id = p.patient_id AND r.is_archived = 0
       ${whereSql}
       GROUP BY p.patient_id
       ORDER BY p.full_name COLLATE NOCASE
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static allActive() {
    return Patient.db().prepare(
      'SELECT patient_id, full_name, contact_number, email FROM Patients WHERE is_active = 1 ORDER BY full_name COLLATE NOCASE'
    ).all();
  }

  static countActive() {
    return Patient.db().prepare('SELECT COUNT(*) AS c FROM Patients WHERE is_active = 1').get().c;
  }

  static countRegisteredToday() {
    return Patient.db().prepare(
      "SELECT COUNT(*) AS c FROM Patients WHERE date(date_registered) = date('now','localtime')"
    ).get().c;
  }

  static countRegisteredThisMonth() {
    return Patient.db().prepare(
      "SELECT COUNT(*) AS c FROM Patients WHERE strftime('%Y-%m', date_registered) = strftime('%Y-%m','now','localtime')"
    ).get().c;
  }
}

module.exports = Patient;
