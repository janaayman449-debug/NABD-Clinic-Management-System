const express = require('express');
const adminController = require('../controllers/adminController');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireLogin, requireRole('admin'));

router.get('/', adminController.dashboard);
router.get('/users', adminController.users);
router.get('/users/new', adminController.showCreateUser);
router.post('/users', adminController.createUser);
router.get('/users/:id/edit', adminController.showEditUser);
router.post('/users/:id/toggle', adminController.toggleUser);
router.post('/users/:id', adminController.updateUser);
router.get('/activity', adminController.activity);

module.exports = router;
