'use strict';

const Report = require('../models/Report');
const Doctor = require('../models/Doctor');
const Branch = require('../models/Branch');
const { todayISO, toISODate, formatMoney } = require('../utils/helpers');

function firstOfMonth() {
  const now = new Date();
  return toISODate(new Date(now.getFullYear(), now.getMonth(), 1));
}

function dateFilters(req) {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : firstOfMonth();
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : todayISO();
  return { from, to, status: String(req.query.status || ''), branchId: req.query.branch || null };
}

function access(req, res, section) {
  const role = req.user.role;
  if (role === 'admin') return true;
  if (section === 'appointments' && role === 'receptionist') return true;
  if (section === 'revenue' && role === 'billing') return true;
  if (section === 'doctors' && role === 'doctor') return true;
  res.status(403).render('errors/403', { pageTitle: 'Access denied' });
  return false;
}

function doctorScope(req, filters) {
  if (req.user.role === 'doctor') {
    const doctor = Doctor.findByUserId(req.user.user_id);
    if (!doctor) return { ...filters, doctorId: -1 };
    return { ...filters, doctorId: doctor.doctor_id };
  }
  return { ...filters, doctorId: req.query.doctor || null };
}

function branchScope(req, filters) {
  // Non-admin staff are naturally limited by their assigned branch when one is
  // set; admins can choose any branch from the filter.
  if (req.user.role !== 'admin' && req.user.branch_id) {
    return { ...filters, branchId: req.user.branch_id };
  }
  return filters;
}

exports.index = (req, res) => {
  const role = req.user.role;
  const cards = [];
  if (['admin', 'receptionist'].includes(role)) {
    cards.push({ href: '/reports/appointments', icon: 'bi-calendar2-check', title: req.t('reports.appointments.title'), text: req.t('reports.appointments.text') });
  }
  if (['admin', 'billing'].includes(role)) {
    cards.push({ href: '/reports/revenue', icon: 'bi-cash-stack', title: req.t('reports.revenue.title'), text: req.t('reports.revenue.text') });
  }
  if (['admin', 'doctor', 'receptionist'].includes(role)) {
    cards.push({ href: '/reports/doctors', icon: 'bi-person-badge', title: req.t('reports.doctors.title'), text: req.t('reports.doctors.text') });
  }
  res.render('reports/index', { pageTitle: 'Reports', activeNav: 'reports', cards });
};

exports.appointments = (req, res) => {
  if (!access(req, res, 'appointments')) return;
  let filters = branchScope(req, doctorScope(req, dateFilters(req)));
  if (req.query.doctor && req.user.role === 'admin') filters.doctorId = req.query.doctor;
  const summary = Report.appointmentsSummary(filters);
  const rows = Report.appointmentRows(filters);
  res.render('reports/appointments', {
    pageTitle: 'Appointment report',
    activeNav: 'reports',
    filters,
    summary,
    rows,
    doctors: Doctor.listActive({ branchId: filters.branchId }),
    branches: Branch.listActive(),
    rangeLabel: `${filters.from} → ${filters.to}`
  });
};

exports.revenue = (req, res) => {
  if (!access(req, res, 'revenue')) return;
  const filters = branchScope(req, dateFilters(req));
  const summary = Report.revenueSummary(filters);
  const rows = Report.revenueRows(filters);
  res.render('reports/revenue', {
    pageTitle: 'Revenue report',
    activeNav: 'reports',
    filters,
    summary,
    rows,
    branches: Branch.listActive(),
    rangeLabel: `${filters.from} → ${filters.to}`
  });
};

exports.doctors = (req, res) => {
  if (!access(req, res, 'doctors')) return;
  const filters = branchScope(req, doctorScope(req, dateFilters(req)));
  const rows = Report.doctorPerformance(filters);
  res.render('reports/doctors', {
    pageTitle: 'Doctor performance',
    activeNav: 'reports',
    filters,
    rows,
    doctors: Doctor.listActive({ branchId: filters.branchId }),
    branches: Branch.listActive(),
    rangeLabel: `${filters.from} → ${filters.to}`
  });
};

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function sendCsv(res, filename, headers, rows) {
  const lines = [headers, ...rows].map(row => row.map(csvEscape).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(`\uFEFF${lines}`);
}

exports.appointmentsCsv = (req, res) => {
  if (!access(req, res, 'appointments')) return;
  const filters = branchScope(req, doctorScope(req, dateFilters(req)));
  const rows = Report.appointmentRows(filters);
  sendCsv(res, `appointments-${filters.from}-${filters.to}.csv`, [
    'Appointment ID', 'Date', 'Time', 'Patient', 'Phone', 'Doctor', 'Specialisation', 'Branch', 'Status', 'Reason', 'Cancellation reason'
  ], rows.map(row => [
    row.appointment_id, row.appointment_date, row.appointment_time, row.patient_name,
    row.patient_phone, row.doctor_name, row.specialization, row.branch_name,
    row.status, row.reason, row.cancellation_reason
  ]));
};

exports.revenueCsv = (req, res) => {
  if (!access(req, res, 'revenue')) return;
  const filters = branchScope(req, dateFilters(req));
  const rows = Report.revenueRows(filters);
  sendCsv(res, `revenue-${filters.from}-${filters.to}.csv`, [
    'Invoice', 'Issued', 'Patient', 'Doctor', 'Branch', 'Subtotal', 'Discount', 'Tax', 'Insurance', 'Total', 'Payable', 'Paid', 'Status'
  ], rows.map(row => [
    row.invoice_number, row.issue_date, row.patient_name, row.doctor_name, row.branch_name,
    row.subtotal, row.discount_amount, row.tax_amount, row.insurance_amount,
    row.total_amount, row.payable_amount, row.paid_amount, row.status
  ]));
};

exports.doctorsCsv = (req, res) => {
  if (!access(req, res, 'doctors')) return;
  const filters = branchScope(req, doctorScope(req, dateFilters(req)));
  const rows = Report.doctorPerformance(filters);
  sendCsv(res, `doctor-performance-${filters.from}-${filters.to}.csv`, [
    'Doctor', 'Specialisation', 'Appointments', 'Completed', 'Cancelled', 'Completion rate %', 'Unique patients', 'Collected', 'Average per completed visit'
  ], rows.map(row => [
    row.doctor_name, row.specialization, row.appointments, row.completed, row.cancelled,
    row.completionRate, row.unique_patients, row.collected, row.averageCollected
  ]));
};

exports.print = (req, res) => {
  res.render('reports/print-help', { pageTitle: 'Printable reports', activeNav: 'reports' });
};
