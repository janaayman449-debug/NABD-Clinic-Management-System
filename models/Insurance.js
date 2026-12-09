const { getDatabase } = require('../config/db');

class Insurance {
  static db() {
    return getDatabase();
  }

  static findByPatient(patientId) {
    return Insurance.db().prepare(
      'SELECT * FROM Insurance WHERE patient_id = ? ORDER BY is_active DESC, insurance_id DESC'
    ).all(patientId);
  }

  static findActiveByPatient(patientId) {
    return Insurance.db().prepare(
      `SELECT * FROM Insurance
       WHERE patient_id = ? AND is_active = 1
         AND (expiry_date IS NULL OR expiry_date >= date('now','localtime'))
       ORDER BY insurance_id DESC LIMIT 1`
    ).get(patientId) || null;
  }

  static findById(insuranceId) {
    return Insurance.db().prepare('SELECT * FROM Insurance WHERE insurance_id = ?').get(insuranceId) || null;
  }

  static create(data) {
    const info = Insurance.db().prepare(
      `INSERT INTO Insurance
       (patient_id, provider_name, policy_number, member_id, coverage_type,
        coverage_percentage, expiry_date, is_active)
       VALUES (@patient_id, @provider_name, @policy_number, @member_id, @coverage_type,
               @coverage_percentage, @expiry_date, @is_active)`
    ).run({
      patient_id: data.patient_id,
      provider_name: data.provider_name,
      policy_number: data.policy_number,
      member_id: data.member_id || null,
      coverage_type: data.coverage_type || null,
      coverage_percentage: Number(data.coverage_percentage || 0),
      expiry_date: data.expiry_date || null,
      is_active: data.is_active === 0 ? 0 : 1
    });
    return Insurance.findById(info.lastInsertRowid);
  }

  static update(insuranceId, data) {
    const allowed = ['provider_name', 'policy_number', 'member_id', 'coverage_type', 'coverage_percentage', 'expiry_date', 'is_active'];
    const entries = Object.entries(data).filter(([key, value]) => allowed.includes(key) && value !== undefined);
    if (!entries.length) return Insurance.findById(insuranceId);
    const assignments = entries.map(([key]) => `${key} = @${key}`).join(', ');
    Insurance.db().prepare(
      `UPDATE Insurance SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE insurance_id = @insurance_id`
    ).run({ ...Object.fromEntries(entries), insurance_id: insuranceId });
    return Insurance.findById(insuranceId);
  }

  static deactivate(insuranceId) {
    Insurance.db().prepare('UPDATE Insurance SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE insurance_id = ?')
      .run(insuranceId);
  }
}

module.exports = Insurance;
