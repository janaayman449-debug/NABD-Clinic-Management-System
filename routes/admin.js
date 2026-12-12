const express = require('express');
const adminController = require('../controllers/adminController');
const branchController = require('../controllers/branchController');
const backupController = require('../controllers/backupController');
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
router.get('/branches', branchController.index);
router.get('/branches/new', branchController.showCreate);
router.post('/branches', branchController.create);
router.get('/branches/:id/edit', branchController.showEdit);
router.post('/branches/:id', branchController.update);

router.get('/backups', backupController.index);
router.post('/backups', backupController.create);
router.get('/backups/:id/download', backupController.download);
router.post('/backups/:id/validate', backupController.validate);
router.post('/backups/:id/restore', backupController.restore);

module.exports = router;
