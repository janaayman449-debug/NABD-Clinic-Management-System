const express = require('express');
const patientController = require('../controllers/patientController');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin);

router.get('/', requireRole('admin', 'receptionist', 'doctor', 'billing'), patientController.index);
router.get('/new', requireRole('admin', 'receptionist'), patientController.showCreate);
router.post('/', requireRole('admin', 'receptionist'), patientController.create);
router.get('/:id/edit', requireRole('admin', 'receptionist'), patientController.showEdit);
router.post('/:id/toggle', requireRole('admin', 'receptionist'), patientController.toggleActive);
router.post('/:id/insurance', requireRole('admin', 'receptionist'), patientController.addInsurance);
router.post('/:id/insurance/:insuranceId', requireRole('admin', 'receptionist'), patientController.updateInsurance);
router.post('/:id/insurance/:insuranceId/deactivate', requireRole('admin', 'receptionist'), patientController.deactivateInsurance);
router.get('/:id', requireRole('admin', 'receptionist', 'doctor', 'billing'), patientController.show);
router.post('/:id', requireRole('admin', 'receptionist'), patientController.update);

module.exports = router;
