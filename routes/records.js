const express = require('express');
const recordController = require('../controllers/recordController');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin, requireRole('admin', 'doctor', 'receptionist'));

router.get('/', recordController.index);
router.get('/new', requireRole('admin', 'doctor'), recordController.showCreate);
router.post('/', requireRole('admin', 'doctor'), recordController.upload, recordController.create);
router.get('/pending', requireRole('admin'), recordController.pending);
router.post('/pending/:id/approve', requireRole('admin'), recordController.approve);
router.post('/pending/:id/reject', requireRole('admin'), recordController.reject);
router.get('/:id/edit', requireRole('admin', 'doctor'), recordController.showEdit);
router.get('/:id/attachment', recordController.downloadAttachment);
router.post('/:id/archive', requireRole('admin', 'doctor'), recordController.archive);
router.post('/:id/restore', requireRole('admin'), recordController.restore);
router.post('/:id/prescriptions', requireRole('admin', 'doctor'), recordController.addPrescription);
router.post('/:id', requireRole('admin', 'doctor'), recordController.upload, recordController.update);
router.get('/:id', recordController.show);

module.exports = router;
