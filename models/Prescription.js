const { getDatabase } = require('../config/db');

class Prescription {
  static db() {
    return getDatabase();
  }

  static findByRecord(recordId) {
    return Prescription.db().prepare(
      'SELECT * FROM Prescriptions WHERE record_id = ? ORDER BY prescription_id ASC'
    ).all(recordId);
  }

  static findByPatient(patientId, limit = 100) {
    return Prescription.db().prepare(
      `SELECT pr.*, r.diagnosis, r.created_at AS record_date,
              d.full_name AS doctor_name
       FROM Prescriptions pr
       JOIN MedicalRecords r ON r.record_id = pr.record_id
       LEFT JOIN Doctors d ON d.doctor_id = r.doctor_id
       WHERE r.patient_id = ? AND r.is_archived = 0
       ORDER BY pr.created_at DESC LIMIT ?`
    ).all(patientId, limit);
  }

  static findById(prescriptionId) {
    return Prescription.db().prepare(
      `SELECT pr.*, r.patient_id, r.doctor_id, r.record_id
       FROM Prescriptions pr JOIN MedicalRecords r ON r.record_id = pr.record_id
       WHERE pr.prescription_id = ?`
    ).get(prescriptionId) || null;
  }

  static create({ record_id, medication, dosage, duration, instructions }) {
    const info = Prescription.db().prepare(
      `INSERT INTO Prescriptions (record_id, medication, dosage, duration, instructions)
       VALUES (?, ?, ?, ?, ?)`
    ).run(record_id, medication, dosage, duration, instructions || null);
    return Prescription.findById(info.lastInsertRowid);
  }

  static countForPatient(patientId) {
    return Prescription.db().prepare(
      `SELECT COUNT(*) AS c FROM Prescriptions pr
       JOIN MedicalRecords r ON r.record_id = pr.record_id
       WHERE r.patient_id = ? AND r.is_archived = 0`
    ).get(patientId).c;
  }

  static recentForPatient(patientId, limit = 5) {
    return Prescription.db().prepare(
      `SELECT pr.*, r.diagnosis, r.created_at AS record_date, d.full_name AS doctor_name
       FROM Prescriptions pr
       JOIN MedicalRecords r ON r.record_id = pr.record_id
       LEFT JOIN Doctors d ON d.doctor_id = r.doctor_id
       WHERE r.patient_id = ? AND r.is_archived = 0
       ORDER BY pr.created_at DESC LIMIT ?`
    ).all(patientId, limit);
  }
}

module.exports = Prescription;
