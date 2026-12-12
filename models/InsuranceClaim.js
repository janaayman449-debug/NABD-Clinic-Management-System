'use strict';

const { getDatabase } = require('../config/db');

class InsuranceClaim {
  static db() {
    return getDatabase();
  }

  static findByInvoice(invoiceId) {
    return InsuranceClaim.db().prepare(
      `SELECT c.*, ins.provider_name AS insurance_provider, ins.policy_number
       FROM InsuranceClaims c
       JOIN Insurance ins ON ins.insurance_id = c.insurance_id
       WHERE c.invoice_id = ?
       ORDER BY c.claim_id DESC`
    ).all(invoiceId);
  }

  static findById(claimId) {
    return InsuranceClaim.db().prepare(
      `SELECT c.*, ins.provider_name AS insurance_provider, ins.policy_number,
              p.full_name AS patient_name, i.invoice_number
       FROM InsuranceClaims c
       JOIN Insurance ins ON ins.insurance_id = c.insurance_id
       JOIN Patients p ON p.patient_id = c.patient_id
       JOIN Invoices i ON i.invoice_id = c.invoice_id
       WHERE c.claim_id = ?`
    ).get(claimId) || null;
  }

  static createOrUpdateForInvoice({ invoiceId, patientId, insuranceId, amount, notes = null }) {
    if (!insuranceId || Number(amount) <= 0) return null;
    const db = InsuranceClaim.db();
    const existing = db.prepare(
      'SELECT * FROM InsuranceClaims WHERE invoice_id = ? ORDER BY claim_id DESC LIMIT 1'
    ).get(invoiceId);
    if (existing) {
      db.prepare(
        `UPDATE InsuranceClaims SET amount = ?, insurance_id = ?, notes = COALESCE(?, notes),
         updated_at = CURRENT_TIMESTAMP WHERE claim_id = ?`
      ).run(Number(amount), insuranceId, notes, existing.claim_id);
      return InsuranceClaim.findById(existing.claim_id);
    }
    const year = new Date().getFullYear();
    const count = db.prepare(
      "SELECT COUNT(*) AS c FROM InsuranceClaims WHERE claim_number LIKE ?"
    ).get(`CLM-${year}-%`).c + 1;
    const claimNumber = `CLM-${year}-${String(count).padStart(4, '0')}`;
    const info = db.prepare(
      `INSERT INTO InsuranceClaims
       (claim_number, invoice_id, patient_id, insurance_id, amount, status, submitted_at, notes)
       VALUES (?, ?, ?, ?, ?, 'Submitted', CURRENT_TIMESTAMP, ?)`
    ).run(claimNumber, invoiceId, patientId, insuranceId, Number(amount), notes);
    return InsuranceClaim.findById(info.lastInsertRowid);
  }

  static updateStatus(claimId, status, notes = null) {
    InsuranceClaim.db().prepare(
      `UPDATE InsuranceClaims SET status = ?, notes = COALESCE(?, notes),
       resolved_at = CASE WHEN ? IN ('Approved','Rejected','Paid') THEN CURRENT_TIMESTAMP ELSE resolved_at END,
       updated_at = CURRENT_TIMESTAMP WHERE claim_id = ?`
    ).run(status, notes, status, claimId);
    return InsuranceClaim.findById(claimId);
  }

  static list({ page = 1, limit = 20 } = {}) {
    const db = InsuranceClaim.db();
    const total = db.prepare('SELECT COUNT(*) AS c FROM InsuranceClaims').get().c;
    const rows = db.prepare(
      `SELECT c.*, ins.provider_name AS insurance_provider, p.full_name AS patient_name,
              i.invoice_number
       FROM InsuranceClaims c
       JOIN Insurance ins ON ins.insurance_id = c.insurance_id
       JOIN Patients p ON p.patient_id = c.patient_id
       JOIN Invoices i ON i.invoice_id = c.invoice_id
       ORDER BY c.created_at DESC, c.claim_id DESC LIMIT ? OFFSET ?`
    ).all(limit, (page - 1) * limit);
    return { rows, total };
  }
}

module.exports = InsuranceClaim;
