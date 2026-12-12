'use strict';

/**
 * Database-backed reporting queries.
 *
 * Every figure comes from SQLite; no report value is hard-coded. Optional
 * branch and doctor filters are applied with bound parameters.
 */
const { getDatabase } = require('../config/db');

function db() {
  return getDatabase();
}

function appointmentScope({ from, to, branchId = null, doctorId = null, status = '' } = {}) {
  const where = ['date(a.appointment_date) >= ?', 'date(a.appointment_date) <= ?'];
  const params = [from, to];
  if (branchId) {
    where.push('a.branch_id = ?');
    params.push(Number(branchId));
  }
  if (doctorId) {
    where.push('a.doctor_id = ?');
    params.push(Number(doctorId));
  }
  if (status) {
    where.push('a.status = ?');
    params.push(status);
  }
  return { where: where.join(' AND '), params };
}

function invoiceScope({ from, to, branchId = null, doctorId = null, status = '' } = {}) {
  const where = ['date(i.issue_date) >= ?', 'date(i.issue_date) <= ?'];
  const params = [from, to];
  if (branchId) {
    where.push('i.branch_id = ?');
    params.push(Number(branchId));
  }
  if (doctorId) {
    where.push('i.doctor_id = ?');
    params.push(Number(doctorId));
  }
  if (status) {
    where.push('i.status = ?');
    params.push(status);
  }
  return { where: where.join(' AND '), params };
}

const STATUSES = ['Scheduled', 'Rescheduled', 'Completed', 'Cancelled'];

class Report {
  static appointmentsSummary(filters) {
    const { where, params } = appointmentScope(filters);
    const rows = db().prepare(
      `SELECT a.status, COUNT(*) AS count
       FROM Appointments a
       WHERE ${where}
       GROUP BY a.status`
    ).all(...params);
    const counts = Object.fromEntries(STATUSES.map(status => [status, 0]));
    for (const row of rows) counts[row.status] = row.count;
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const completed = counts.Completed;
    const cancelled = counts.Cancelled;
    const attendanceRate = total ? Math.round((completed / total) * 1000) / 10 : 0;
    const daily = db().prepare(
      `SELECT a.appointment_date AS date, COUNT(*) AS total,
              SUM(CASE WHEN a.status = 'Completed' THEN 1 ELSE 0 END) AS completed,
              SUM(CASE WHEN a.status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled
       FROM Appointments a
       WHERE ${where}
       GROUP BY a.appointment_date
       ORDER BY a.appointment_date ASC`
    ).all(...params);
    const byDoctor = db().prepare(
      `SELECT d.doctor_id, d.full_name AS doctor_name, COUNT(*) AS total,
              SUM(CASE WHEN a.status = 'Completed' THEN 1 ELSE 0 END) AS completed,
              SUM(CASE WHEN a.status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled
       FROM Appointments a
       JOIN Doctors d ON d.doctor_id = a.doctor_id
       WHERE ${where}
       GROUP BY d.doctor_id, d.full_name
       ORDER BY total DESC, d.full_name COLLATE NOCASE`
    ).all(...params);
    return { counts, total, completed, cancelled, attendanceRate, daily, byDoctor };
  }

  static appointmentRows(filters) {
    const { where, params } = appointmentScope(filters);
    return db().prepare(
      `SELECT a.appointment_id, a.appointment_date, a.appointment_time, a.status,
              a.reason, a.cancellation_reason,
              p.full_name AS patient_name, p.contact_number AS patient_phone,
              d.full_name AS doctor_name, d.specialization,
              b.name AS branch_name
       FROM Appointments a
       JOIN Patients p ON p.patient_id = a.patient_id
       JOIN Doctors d ON d.doctor_id = a.doctor_id
       LEFT JOIN Branches b ON b.branch_id = a.branch_id
       WHERE ${where}
       ORDER BY a.appointment_date DESC, a.appointment_time DESC
       LIMIT 1000`
    ).all(...params);
  }

  static revenueSummary(filters) {
    const { where, params } = invoiceScope(filters);
    const totals = db().prepare(
      `SELECT COUNT(*) AS invoice_count,
              IFNULL(SUM(i.subtotal), 0) AS subtotal,
              IFNULL(SUM(i.discount_amount), 0) AS discounts,
              IFNULL(SUM(i.tax_amount), 0) AS taxes,
              IFNULL(SUM(i.insurance_amount), 0) AS insurance,
              IFNULL(SUM(i.total_amount), 0) AS billed,
              IFNULL(SUM(i.payable_amount), 0) AS payable,
              IFNULL(SUM(CASE WHEN i.status = 'Paid' THEN i.payable_amount ELSE 0 END), 0) AS paid_invoices,
              IFNULL(SUM(CASE WHEN i.status IN ('Pending','Partially Paid') THEN i.payable_amount ELSE 0 END), 0) AS open_invoices
       FROM Invoices i
       WHERE ${where}`
    ).get(...params);
    const paid = db().prepare(
      `SELECT IFNULL(SUM(p.amount), 0) AS amount
       FROM Payments p
       JOIN Invoices i ON i.invoice_id = p.invoice_id
       WHERE ${where} AND p.status = 'Completed'`
    ).get(...params).amount;
    const outstanding = Math.max(0, Number(totals.payable || 0) - Number(paid || 0));
    const byMethod = db().prepare(
      `SELECT p.method AS method, COUNT(*) AS count, IFNULL(SUM(p.amount), 0) AS amount
       FROM Payments p
       JOIN Invoices i ON i.invoice_id = p.invoice_id
       WHERE ${where} AND p.status = 'Completed'
       GROUP BY p.method
       ORDER BY amount DESC`
    ).all(...params);
    const daily = db().prepare(
      `SELECT i.issue_date AS date, IFNULL(SUM(i.payable_amount), 0) AS billed,
              IFNULL(SUM(CASE WHEN i.status = 'Paid' THEN i.payable_amount ELSE 0 END), 0) AS paid
       FROM Invoices i
       WHERE ${where}
       GROUP BY i.issue_date
       ORDER BY i.issue_date ASC`
    ).all(...params);
    const byDoctor = db().prepare(
      `SELECT d.doctor_id, d.full_name AS doctor_name,
              COUNT(i.invoice_id) AS invoices,
              IFNULL(SUM(i.payable_amount), 0) AS payable,
              IFNULL(SUM(CASE WHEN i.status = 'Paid' THEN i.payable_amount ELSE 0 END), 0) AS paid
       FROM Invoices i
       JOIN Doctors d ON d.doctor_id = i.doctor_id
       WHERE ${where}
       GROUP BY d.doctor_id, d.full_name
       ORDER BY payable DESC, d.full_name COLLATE NOCASE`
    ).all(...params);
    return {
      invoiceCount: totals.invoice_count,
      subtotal: Number(totals.subtotal),
      discounts: Number(totals.discounts),
      taxes: Number(totals.taxes),
      insurance: Number(totals.insurance),
      billed: Number(totals.billed),
      payable: Number(totals.payable),
      paid: Number(paid),
      outstanding,
      byMethod,
      daily,
      byDoctor
    };
  }

  static revenueRows(filters) {
    const { where, params } = invoiceScope(filters);
    return db().prepare(
      `SELECT i.invoice_id, i.invoice_number, i.issue_date, i.status,
              i.subtotal, i.discount_amount, i.tax_amount, i.insurance_amount,
              i.total_amount, i.payable_amount,
              p.full_name AS patient_name, d.full_name AS doctor_name,
              b.name AS branch_name,
              IFNULL((SELECT SUM(pay.amount) FROM Payments pay
                      WHERE pay.invoice_id = i.invoice_id AND pay.status = 'Completed'), 0) AS paid_amount
       FROM Invoices i
       JOIN Patients p ON p.patient_id = i.patient_id
       JOIN Doctors d ON d.doctor_id = i.doctor_id
       LEFT JOIN Branches b ON b.branch_id = i.branch_id
       WHERE ${where}
       ORDER BY i.issue_date DESC, i.invoice_id DESC
       LIMIT 1000`
    ).all(...params);
  }

  static doctorPerformance(filters) {
    const { where, params } = appointmentScope(filters);
    const rows = db().prepare(
      `SELECT d.doctor_id, d.full_name AS doctor_name, d.specialization,
              COUNT(a.appointment_id) AS appointments,
              SUM(CASE WHEN a.status = 'Completed' THEN 1 ELSE 0 END) AS completed,
              SUM(CASE WHEN a.status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled,
              COUNT(DISTINCT a.patient_id) AS unique_patients,
              IFNULL((SELECT SUM(i.payable_amount) FROM Invoices i
                      WHERE i.doctor_id = d.doctor_id
                        AND date(i.issue_date) BETWEEN ? AND ?), 0) AS payable,
              IFNULL((SELECT SUM(pay.amount) FROM Payments pay
                      JOIN Invoices i2 ON i2.invoice_id = pay.invoice_id
                      WHERE i2.doctor_id = d.doctor_id
                        AND pay.status = 'Completed'
                        AND date(i2.issue_date) BETWEEN ? AND ?), 0) AS collected
       FROM Appointments a
       JOIN Doctors d ON d.doctor_id = a.doctor_id
       WHERE ${where}
       GROUP BY d.doctor_id, d.full_name, d.specialization
       ORDER BY completed DESC, appointments DESC, d.full_name COLLATE NOCASE`
    ).all(filters.from, filters.to, filters.from, filters.to, ...params);
    return rows.map(row => ({
      ...row,
      completionRate: row.appointments ? Math.round((row.completed / row.appointments) * 1000) / 10 : 0,
      averageCollected: row.completed ? Math.round((Number(row.collected) / row.completed) * 100) / 100 : 0
    }));
  }
}

module.exports = Report;
