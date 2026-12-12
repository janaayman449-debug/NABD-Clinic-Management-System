'use strict';

const { getDatabase } = require('../config/db');

class Branch {
  static db() {
    return getDatabase();
  }

  static findById(branchId) {
    return Branch.db().prepare('SELECT * FROM Branches WHERE branch_id = ?').get(branchId) || null;
  }

  static findByCode(code) {
    return Branch.db().prepare('SELECT * FROM Branches WHERE code = ? COLLATE NOCASE').get(String(code || '')) || null;
  }

  static listActive() {
    return Branch.db().prepare(
      'SELECT * FROM Branches WHERE is_active = 1 ORDER BY name COLLATE NOCASE'
    ).all();
  }

  static listAll() {
    return Branch.db().prepare('SELECT * FROM Branches ORDER BY name COLLATE NOCASE').all();
  }

  static create({ name, code, address = null, phone = null, email = null, is_active = 1 }) {
    const info = Branch.db().prepare(
      `INSERT INTO Branches (name, code, address, phone, email, is_active)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(name, String(code).toUpperCase(), address || null, phone || null, email || null, is_active ? 1 : 0);
    return Branch.findById(info.lastInsertRowid);
  }

  static update(branchId, data) {
    const allowed = ['name', 'code', 'address', 'phone', 'email', 'is_active'];
    const entries = Object.entries(data).filter(([key, value]) => allowed.includes(key) && value !== undefined);
    if (!entries.length) return Branch.findById(branchId);
    const assignments = entries.map(([key]) => `${key} = @${key}`).join(', ');
    const params = { ...Object.fromEntries(entries), branch_id: branchId };
    if (params.code) params.code = String(params.code).toUpperCase();
    Branch.db().prepare(
      `UPDATE Branches SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE branch_id = @branch_id`
    ).run(params);
    return Branch.findById(branchId);
  }

  static stats() {
    return Branch.db().prepare(
      `SELECT b.*,
              (SELECT COUNT(*) FROM Appointments a WHERE a.branch_id = b.branch_id) AS appointment_count,
              (SELECT COUNT(*) FROM Doctors d WHERE d.branch_id = b.branch_id) AS doctor_count,
              (SELECT COUNT(*) FROM Users u WHERE u.branch_id = b.branch_id AND u.is_active = 1) AS staff_count
       FROM Branches b
       ORDER BY b.name COLLATE NOCASE`
    ).all();
  }
}

module.exports = Branch;
