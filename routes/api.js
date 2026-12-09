const express = require('express');
const patientController = require('../controllers/patientController');
const notificationController = require('../controllers/notificationController');
const appointmentController = require('../controllers/appointmentController');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin);

router.get('/patients/search', requireRole('admin', 'receptionist', 'doctor', 'billing'), patientController.apiSearch);
router.get('/patients/:id/insurance', requireRole('admin', 'billing', 'receptionist'), patientController.apiInsurance);
router.get('/notifications/recent', requireRole('admin', 'receptionist', 'doctor'), notificationController.apiRecent);
router.get('/slots', appointmentController.apiSlots);

module.exports = router;
