const express = require('express');
const appointmentController = require('../controllers/appointmentController');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin, requireRole('admin', 'receptionist'));

router.get('/', appointmentController.index);
router.get('/new', appointmentController.showCreate);
router.get('/slots', appointmentController.apiSlots);
router.post('/', appointmentController.create);
router.get('/:id/reschedule', appointmentController.showReschedule);
router.post('/:id/reschedule', appointmentController.reschedule);
router.post('/:id/cancel', appointmentController.cancel);
router.post('/:id/complete', appointmentController.complete);
router.post('/:id/remind', appointmentController.remind);
router.get('/:id', appointmentController.show);

module.exports = router;
