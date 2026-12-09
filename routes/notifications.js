const express = require('express');
const notificationController = require('../controllers/notificationController');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin, requireRole('admin', 'receptionist', 'doctor'));

router.get('/', notificationController.index);
router.post('/:id/retry', notificationController.retry);
router.post('/:id/resolve', notificationController.resolve);
router.get('/:id', notificationController.show);

module.exports = router;
