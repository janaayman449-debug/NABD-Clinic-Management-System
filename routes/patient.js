const express = require('express');
const portalController = require('../controllers/portalController');
const recordController = require('../controllers/recordController');
const { requireLogin, requireRole, requirePatientProfile } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin, requireRole('patient'), requirePatientProfile);

router.get('/', portalController.dashboard);
router.get('/appointments', portalController.appointments);
router.get('/appointments/book', portalController.showBook);
router.post('/appointments/book', portalController.book);
router.get('/appointments/:id/reschedule', portalController.showReschedule);
router.post('/appointments/:id/reschedule', portalController.reschedule);
router.post('/appointments/:id/cancel', portalController.cancel);
router.get('/records', portalController.records);
router.get('/records/:id/attachment', recordController.downloadAttachment);
router.get('/records/:id', portalController.showRecord);
router.get('/invoices', portalController.invoices);
router.get('/invoices/:id/receipt', portalController.receipt);
router.get('/invoices/:id', portalController.showInvoice);
router.get('/notifications', portalController.notifications);

module.exports = router;
