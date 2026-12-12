const express = require('express');
const reportController = require('../controllers/reportController');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin, requireRole('admin', 'doctor', 'receptionist', 'billing'));

router.get('/', reportController.index);
router.get('/appointments', reportController.appointments);
router.get('/appointments.csv', reportController.appointmentsCsv);
router.get('/revenue', reportController.revenue);
router.get('/revenue.csv', reportController.revenueCsv);
router.get('/doctors', reportController.doctors);
router.get('/doctors.csv', reportController.doctorsCsv);
router.get('/print', reportController.print);

module.exports = router;
