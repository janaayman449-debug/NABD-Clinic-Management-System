const express = require('express');
const dashboardController = require('../controllers/dashboardController');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireLogin, dashboardController.home);
router.get('/receptionist', requireLogin, requireRole('receptionist', 'admin'), dashboardController.receptionist);

module.exports = router;
