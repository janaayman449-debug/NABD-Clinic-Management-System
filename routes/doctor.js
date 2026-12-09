const express = require('express');
const doctorController = require('../controllers/doctorController');
const { requireLogin, requireRole, requireDoctorProfile } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin, requireRole('doctor'), requireDoctorProfile);

router.get('/', doctorController.dashboard);
router.get('/schedule', doctorController.showSchedule);
router.post('/schedule', doctorController.saveSchedule);
router.get('/appointments', doctorController.appointments);
router.get('/appointments/:id/reschedule', doctorController.showReschedule);
router.post('/appointments/:id/reschedule', doctorController.reschedule);
router.post('/appointments/:id/complete', doctorController.complete);
router.post('/appointments/:id/remind', doctorController.remind);
router.get('/patients', doctorController.patients);
router.get('/patients/:patientId/record', doctorController.startRecord);
router.get('/records', doctorController.records);

module.exports = router;
