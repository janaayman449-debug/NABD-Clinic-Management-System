/**
 * Public marketing pages. The landing page only uses real database counts.
 */
const Doctor = require('../models/Doctor');
const Patient = require('../models/Patient');
const Appointment = require('../models/Appointment');
const { formatMoney } = require('../utils/helpers');

exports.landing = (req, res) => {
  if (req.user) {
    const { ROLE_HOME } = require('../config/constants');
    return res.redirect(ROLE_HOME[req.user.role] || '/');
  }
  const doctors = Doctor.listActive().slice(0, 4);
  return res.render('public/landing', {
    pageTitle: 'NABD Clinic — care that stays in step with you',
    activeNav: 'home',
    doctors,
    stats: {
      doctors: Doctor.countActive(),
      patients: Patient.countActive(),
      appointments: Appointment.countAll()
    },
    startingFee: doctors.length ? formatMoney(Math.min(...doctors.map(doctor => Number(doctor.consultation_fee)))) : null
  });
};

exports.doctors = (req, res) => {
  if (req.user) {
    const { ROLE_HOME } = require('../config/constants');
    return res.redirect(ROLE_HOME[req.user.role] || '/');
  }
  return res.render('public/doctors', {
    pageTitle: 'Our doctors',
    activeNav: 'doctors',
    doctors: Doctor.listWithStats({ page: 1, limit: 24 }).rows
  });
};
