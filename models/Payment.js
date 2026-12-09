const { getDatabase } = require('../config/db');

const BASE_SELECT = `
  SELECT pay.*,
         i.invoice_number,
         i.payable_amount,
         i.status AS invoice_status,
         p.full_name AS patient_name,
         p.contact_number AS patient_phone,
         u.full_name AS processed_by_name
  FROM Payments pay
  JOIN Invoices i ON i.invoice_id = pay.invoice_id
  JOIN Patients p ON p.patient_id = i.patient_id
  LEFT JOIN Users u ON u.user_id = pay.processed_by
`;

class Payment {
  static db() {
    return getDatabase();
  }

  static findById(paymentId) {
    return Payment.db().prepare(`${BASE_SELECT} WHERE pay.payment_id = ?`).get(paymentId) || null;
  }

  static findByInvoice(invoiceId) {
    return Payment.db().prepare(
      `${BASE_SELECT} WHERE pay.invoice_id = ? ORDER BY pay.payment_date ASC, pay.payment_id ASC`
    ).all(invoiceId);
  }

  static list({
    q = '', method = '', status = '', patientId = null, from = '', to = '',
    page = 1, limit = 10
  } = {}) {
    const where = [];
    const params = {};
    if (q) {
      where.push(`(i.invoice_number LIKE @search OR p.full_name LIKE @search
        OR pay.transaction_id LIKE @search)`);
      params.search = `%${q}%`;
    }
    if (method) {
      where.push('pay.method = @method');
      params.method = method;
    }
    if (status) {
      where.push('pay.status = @status');
      params.status = status;
    }
    if (patientId) {
      where.push('i.patient_id = @patientId');
      params.patientId = patientId;
    }
    if (from) {
      where.push('date(pay.payment_date) >= @from');
      params.from = from;
    }
    if (to) {
      where.push('date(pay.payment_date) <= @to');
      params.to = to;
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Payment.db().prepare(
      `SELECT COUNT(*) AS c FROM Payments pay
       JOIN Invoices i ON i.invoice_id = pay.invoice_id
       JOIN Patients p ON p.patient_id = i.patient_id ${whereSql}`
    ).get(params).c;
    const rows = Payment.db().prepare(
      `${BASE_SELECT} ${whereSql}
       ORDER BY pay.payment_date DESC, pay.payment_id DESC
       LIMIT @limit OFFSET @offset`
    ).all({ ...params, limit, offset: (page - 1) * limit });
    return { rows, total };
  }

  static create(data) {
    const info = Payment.db().prepare(
      `INSERT INTO Payments
       (invoice_id, method, amount, transaction_id, status, processed_by, notes)
       VALUES (@invoice_id, @method, @amount, @transaction_id, @status, @processed_by, @notes)`
    ).run({
      invoice_id: data.invoice_id,
      method: data.method,
      amount: data.amount,
      transaction_id: data.transaction_id,
      status: data.status || 'Completed',
      processed_by: data.processed_by || null,
      notes: data.notes || null
    });
    return Payment.findById(info.lastInsertRowid);
  }

  static sumByInvoice(invoiceId) {
    return Payment.db().prepare(
      `SELECT IFNULL(SUM(amount),0) AS total FROM Payments
       WHERE invoice_id = ? AND status = 'Completed'`
    ).get(invoiceId).total;
  }

  static totalRevenue() {
    return Payment.db().prepare(
      "SELECT IFNULL(SUM(amount),0) AS total FROM Payments WHERE status = 'Completed'"
    ).get().total;
  }

  static todayRevenue() {
    return Payment.db().prepare(
      `SELECT IFNULL(SUM(amount),0) AS total FROM Payments
       WHERE status = 'Completed' AND date(payment_date) = date('now','localtime')`
    ).get().total;
  }

  static revenueThisMonth() {
    return Payment.db().prepare(
      `SELECT IFNULL(SUM(amount),0) AS total FROM Payments
       WHERE status = 'Completed'
         AND strftime('%Y-%m', payment_date) = strftime('%Y-%m','now','localtime')`
    ).get().total;
  }

  static monthlyRevenue(months = 6) {
    const rows = Payment.db().prepare(
      `SELECT strftime('%Y-%m', payment_date) AS month, IFNULL(SUM(amount),0) AS total
       FROM Payments
       WHERE status = 'Completed'
         AND payment_date >= date('now','localtime','start of month','-5 months')
       GROUP BY month ORDER BY month`
    ).all();
    return rows;
  }

  static countAll() {
    return Payment.db().prepare('SELECT COUNT(*) AS c FROM Payments').get().c;
  }

  static countByMethod(method) {
    return Payment.db().prepare(
      "SELECT COUNT(*) AS c FROM Payments WHERE method = ? AND status = 'Completed'"
    ).get(method).c;
  }

  static recent(limit = 6) {
    return Payment.db().prepare(
      `${BASE_SELECT} WHERE pay.status = 'Completed'
       ORDER BY pay.payment_date DESC, pay.payment_id DESC LIMIT ?`
    ).all(limit);
  }
}

module.exports = Payment;
