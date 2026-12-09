/**
 * Shared dashboards and role landing redirect.
 */
const Appointment = require('../models/Appointment');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Notification = require('../models/Notification');
const MedicalRecord = require('../models/MedicalRecord');
const { ROLE_HOME, APPOINTMENT_STATUSES } = require('../config/constants');
const { todayISO, addDays, toISODate } = require('../utils/helpers');

exports.home = (req, res) => {
  if (!req.user) return res.redirect('/auth/login');
  return res.redirect(ROLE_HOME[req.user.role] || '/');
};

// Receptionist dashboard — front-desk workload and quick actions.
exports.receptionist = (req, res) => {
  const today = todayISO();
  const weekEnd = toISODate(addDays(new Date(), 7));
  const todayAppointments = Appointment.list({ date: today, page: 1, limit: 50, order: 'upcoming' }).rows;
  const upcomingWeek = Appointment.list({
    from: today, to: weekEnd, page: 1, limit: 8, order: 'upcoming'
  }).rows.filter(row => ['Scheduled', 'Rescheduled'].includes(row.status));
  const statusCounts = APPOINTMENT_STATUSES.reduce((acc, status) => {
    acc[status] = todayAppointments.filter(row => row.status === status).length;
    return acc;
  }, {});
  return res.render('receptionist/dashboard', {
    pageTitle: 'Front desk',
    activeNav: 'dashboard',
    today,
    todayAppointments,
    upcomingWeek,
    todayNewPatients: Patient.countRegisteredToday(),
    monthNewPatients: Patient.countRegisteredThisMonth(),
    doctors: Doctor.listActive(),
    stats: {
      today: todayAppointments.length,
      completed: statusCounts.Completed,
      cancelled: statusCounts.Cancelled,
      remaining: statusCounts.Scheduled + statusCounts.Rescheduled,
      newPatients: Patient.countRegisteredToday(),
      followUp: Notification.countFollowUp(),
      failed: Notification.countByStatus('failed'),
      unbilled: Appointment.completedWithoutInvoice().length,
      pendingInvoices: Invoice.countByStatus('Pending') + Invoice.countByStatus('Partially Paid')
    },
    statusCounts,
    recentPatients: Patient.search({ q: '', page: 1, limit: 6 }).rows,
    recentNotifications: Notification.recent(5)
  });
};

exports.notAuthorized = (req, res) => {
  res.status(403).render('errors/403', {
    pageTitle: 'Access denied',
    activeNav: '',
    message: 'Your role does not have access to that area.'
  });
};
