const { getDatabase } = require('../config/db');

const BASE_SELECT = `
  SELECT i.*,
         (SELECT IFNULL(SUM(pay.amount),0) FROM Payments pay
          WHERE pay.invoice_id = i.invoice_id AND pay.status = 'Completed') AS paid_amount,
         (i.payable_amount - (SELECT IFNULL(SUM(pay.amount),0) FROM Payments pay
          WHERE pay.invoice_id = i.invoice_id AND pay.status = 'Completed')) AS balance,
         p.full_name AS patient_name,
         p.contact_number AS patient_phone,
         p.email AS patient_email,
         d.full_name AS doctor_name,
         d.specialization AS doctor_specialization,
         d.consultation_fee,
         a.appointment_date,
         a.appointment_time,
         a.status AS appointment_status,
         ins.provider_name AS insurance_provider,
         ins.policy_number AS insurance_policy,
         ins.coverage_percentage AS insurance_coverage
  FROM Invoices i
  JOIN Patients p ON p.patient_id = i.patient_id
  JOIN Appointments a ON a.appointment_id = i.appointment_id
  LEFT JOIN Doctors d ON d.doctor_id = i.doctor_id
  LEFT JOIN Insurance ins ON ins.insurance_id = i.insurance_id
`;

class Invoice {
  static db() {
    return getDatabase();
  }

  static findById(invoiceId) {
    return Invoice.db().prepare(`${BASE_SELECT} WHERE i.invoice_id = ?`).get(invoiceId) || null;
  }

  static findByAppointment(appointmentId) {
    return Invoice.db().prepare(`${BASE_SELECT} WHERE i.appointment_id = ?`).get(appointmentId) || null;
  }

  static findByNumber(invoiceNumber) {
    return Invoice.db().prepare(`${BASE_SELECT} WHERE i.invoice_number = ?`).get(invoiceNumber) || null;
  }

  static list({
    q = '', status = '', patientId = null, from = '', to = '',
    page = 1, limit = 10, order = 'newest'
  } = {}) {
    const where = [];
    const params = {};
    if (q) {
      where.push(`(i.invoice_number LIKE @search OR p.full_name LIKE @search
        OR p.contact_number LIKE @search OR CAST(i.invoice_id AS TEXT) = @exact)`);
      params.search = `%${q}%`;
      params.exact = String(q).trim();
    }
    if (status) {
      where.push('i.status = @status');
      params.status = status;
    }
    if (patientId) {
      where.push('i.patient_id = @patientId');
      params.patientId = patientId;
    }
    if (from) {
      where.push('date(i.issue_date) >= @from');
      params.from = from;
    }
    if (to) {
      where.push('date(i.issue_date) <= @to');
      params.to = to;
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const orderMap = {
      newest: 'i.issue_date DESC, i.invoice_id DESC',
      oldest: 'i.issue_date ASC, i.invoice_id ASC',
      amount: 'i.payable_amount DESC',
      patient: 'p.full_name COLLATE NOCASE ASC'
    };
    const total = Invoice.db().prepare(
      `SELECT COUNT(*) AS c FROM Invoices i JOIN Patients p ON p.patient_id = i.patient_id ${whereSql}`
    ).get(params).c;
    const rows = Invoice.db().prepare(
      `${BASE_SELECT} ${whereSql} ORDER BY ${orderMap[order] || orderMap.newest}
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static create(data) {
    const info = Invoice.db().prepare(
      `INSERT INTO Invoices
       (invoice_number, appointment_id, patient_id, doctor_id, insurance_id,
        total_amount, discount_amount, insurance_amount, payable_amount, status, notes,
        branch_id, subtotal, tax_rate, tax_amount)
       VALUES (@invoice_number, @appointment_id, @patient_id, @doctor_id, @insurance_id,
               @total_amount, @discount_amount, @insurance_amount, @payable_amount, @status, @notes,
               @branch_id, @subtotal, @tax_rate, @tax_amount)`
    ).run({
      invoice_number: data.invoice_number,
      appointment_id: data.appointment_id,
      patient_id: data.patient_id,
      doctor_id: data.doctor_id || null,
      insurance_id: data.insurance_id || null,
      total_amount: data.total_amount,
      discount_amount: data.discount_amount || 0,
      insurance_amount: data.insurance_amount || 0,
      payable_amount: data.payable_amount,
      status: data.status || 'Pending',
      notes: data.notes || null,
      branch_id: data.branch_id || 1,
      subtotal: data.subtotal == null ? data.total_amount : data.subtotal,
      tax_rate: data.tax_rate || 0,
      tax_amount: data.tax_amount || 0
    });
    return Invoice.findById(info.lastInsertRowid);
  }

  static updateAdjustments(invoiceId, data) {
    Invoice.db().prepare(
      `UPDATE Invoices
       SET discount_amount = @discount_amount, insurance_id = @insurance_id,
           insurance_amount = @insurance_amount, payable_amount = @payable_amount,
           total_amount = COALESCE(@total_amount, total_amount),
           subtotal = COALESCE(@subtotal, subtotal),
           tax_rate = COALESCE(@tax_rate, tax_rate),
           tax_amount = COALESCE(@tax_amount, tax_amount),
           status = @status, notes = @notes, updated_at = CURRENT_TIMESTAMP
       WHERE invoice_id = @invoice_id`
    ).run({
      discount_amount: data.discount_amount,
      insurance_id: data.insurance_id || null,
      insurance_amount: data.insurance_amount,
      payable_amount: data.payable_amount,
      total_amount: data.total_amount == null ? null : data.total_amount,
      subtotal: data.subtotal == null ? null : data.subtotal,
      tax_rate: data.tax_rate == null ? null : data.tax_rate,
      tax_amount: data.tax_amount == null ? null : data.tax_amount,
      status: data.status,
      notes: data.notes || null,
      invoice_id: invoiceId
    });
    return Invoice.findById(invoiceId);
  }

  static updateStatus(invoiceId, status) {
    Invoice.db().prepare('UPDATE Invoices SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE invoice_id = ?')
      .run(status, invoiceId);
    return Invoice.findById(invoiceId);
  }

  static nextInvoiceNumber() {
    const prefix = `INV-${new Date().getFullYear()}-`;
    const row = Invoice.db().prepare(
      "SELECT invoice_number FROM Invoices WHERE invoice_number LIKE ? ORDER BY invoice_id DESC LIMIT 1"
    ).get(`${prefix}%`);
    let next = 1;
    if (row) {
      const seq = Number.parseInt(row.invoice_number.split('-').pop(), 10);
      if (Number.isFinite(seq)) next = seq + 1;
    }
    return `${prefix}${String(next).padStart(4, '0')}`;
  }

  static recent(limit = 6) {
    return Invoice.db().prepare(
      `${BASE_SELECT} ORDER BY i.issue_date DESC, i.invoice_id DESC LIMIT ?`
    ).all(limit);
  }

  static countAll() {
    return Invoice.db().prepare('SELECT COUNT(*) AS c FROM Invoices').get().c;
  }

  static countByStatus(status) {
    return Invoice.db().prepare('SELECT COUNT(*) AS c FROM Invoices WHERE status = ?').get(status).c;
  }

  static totalBilled() {
    return Invoice.db().prepare('SELECT IFNULL(SUM(payable_amount),0) AS total FROM Invoices').get().total;
  }

  static totalOutstanding() {
    return Invoice.db().prepare(
      `SELECT IFNULL(SUM(
         i.payable_amount - (SELECT IFNULL(SUM(p.amount),0) FROM Payments p
                             WHERE p.invoice_id = i.invoice_id AND p.status = 'Completed')
       ),0) AS total
       FROM Invoices i WHERE i.status <> 'Paid'`
    ).get().total;
  }

  static countCreatedThisMonth() {
    return Invoice.db().prepare(
      "SELECT COUNT(*) AS c FROM Invoices WHERE strftime('%Y-%m', issue_date) = strftime('%Y-%m','now','localtime')"
    ).get().c;
  }
}

module.exports = Invoice;
